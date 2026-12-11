import { productsService } from '../services/products'

const LIMIT = 1000
const METADATA_TTL = 300000 // 5 minutes for prices, names, SKU/barcode, UOM, active state
const STOCK_TTL = 30000 // 30 seconds for stock quantity freshness
const QUERY_LIMIT = 50
const POS_PAGE_SIZE = 100
const BULK_LIMIT = 200
const HOT_LIMIT = Math.floor(LIMIT / 4)
const INVALIDATED_SEQ_LIMIT = LIMIT * 2

function sameRecord(left, right) {
  if (!left || !right) return false
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  return keys.every((key) => left[key] === right[key])
}

function createLookupError(message, code, extra = {}) {
  const error = new Error(message)
  error.code = code
  Object.assign(error, extra)
  return error
}

// One session-owned catalog; all indexes change together, before React renders.
export class PosCatalog {
  constructor(publish) {
    this.publish = publish
    this.byId = new Map()
    this.pinned = new Set()
    this.hot = new Set()
    this.refreshQueue = new Set()
    this.backgroundBatch = null
    this.batchTimer = null
    this.meta = new Map()
    this.barcode = new Map()
    this.sku = new Map()
    this.normalizedBarcode = new Map()
    this.prefixes = new Map()
    this.barcodePrefixes = new Map()
    this.queries = new Map()
    this.pending = new Map()
    this.invalidatedSequence = new Map()
    this.expireAllSequence = 0
    this.generation = 0
    this.searchRevision = 0
    this.sequence = 0
    this.maxUpdatedAtMs = 0
    this.syncCursor = null
    this.latestManualSearchKey = null
    this.disposed = false
  }

  ticket() { return { generation: this.generation, sequence: ++this.sequence } }

  recordSale(ids) {
    for (const id of new Set(ids)) {
      const meta = this.meta.get(id)
      if (!meta) continue
      // Protect repeat purchases. Recent sales break ties within the protected set.
      if (meta.soldBefore) {
        this.hot.delete(id)
        this.hot.add(id)
        if (this.hot.size > HOT_LIMIT) this.hot.delete(this.hot.values().next().value)
      }
      meta.soldBefore = true
    }
  }

  isMetadataFresh(id) {
    const meta = this.meta.get(id)
    return Boolean(meta && !meta.metadataInvalidated && meta.metadataExpires > Date.now())
  }

  isStockFresh(id) {
    const meta = this.meta.get(id)
    return Boolean(meta && !meta.stockInvalidated && meta.stockExpires > Date.now())
  }

  fresh(id) {
    return this.isMetadataFresh(id) && this.isStockFresh(id)
  }

  /**
   * Determines whether a cached product can be added to the cart synchronously
   * without blocking on a network call. Requires fresh metadata/prices and no
   * explicit stock invalidation; allows routine additions past the 30s stock TTL
   * when cached stock is comfortably above low-stock/requested thresholds.
   */
  canAddFromCache(id, requestedQty = 1) {
    const product = this.byId.get(id)
    const meta = this.meta.get(id)
    if (!product || !meta || product.is_active === false) return false
    if (!this.isMetadataFresh(id)) return false
    if (meta.stockInvalidated) return false
    if (this.isStockFresh(id)) return true

    const available = Number(product.quantity)
    const threshold = Number(product.low_stock_threshold ?? 0)
    if (!Number.isFinite(available) || available <= 0) return false
    if (available <= threshold) return false
    if (requestedQty > available) return false
    return true
  }

  isLookupInvalidated(error) {
    return error?.code === 'TARGET_INVALIDATED' || error?.code === 'CATALOG_GENERATION_CHANGED'
  }

  isCancelledOrSupersededError(error) {
    if (!error) return false
    return Boolean(
      error.cancelled ||
      error.superseded ||
      error.code === 'LOOKUP_CANCELLED' ||
      error.code === 'SEARCH_SUPERSEDED' ||
      error.code === 'ERR_CANCELED' ||
      error.name === 'CanceledError' ||
      error.name === 'AbortError'
    )
  }

  prefix(map, code, delta) {
    for (let n = 1; n < code.length; n++) {
      const key = code.slice(0, n)
      const count = (map.get(key) || 0) + delta
      if (count) map.set(key, count)
      else map.delete(key)
    }
  }

  remove(id, keepPosition = false) {
    const meta = this.meta.get(id)
    if (!meta) return
    if (this.barcode.get(meta.rawBarcode)?.id === id) this.barcode.delete(meta.rawBarcode)
    if (this.normalizedBarcode.get(meta.barcode)?.id === id) this.normalizedBarcode.delete(meta.barcode)
    if (this.sku.get(meta.sku)?.id === id) this.sku.delete(meta.sku)
    this.prefix(this.prefixes, meta.sku, -1)
    this.prefix(this.prefixes, meta.barcode, -1)
    this.prefix(this.barcodePrefixes, meta.rawBarcode, -1)
    if (!keepPosition) {
      this.byId.delete(id)
      this.hot.delete(id)
      this.refreshQueue.delete(id)
    }
    this.meta.delete(id)
  }

  _recordInvalidatedSequence(id, seq) {
    if ((this.invalidatedSequence.get(id) || 0) >= seq) return
    this.invalidatedSequence.delete(id)
    this.invalidatedSequence.set(id, seq)
    while (this.invalidatedSequence.size > INVALIDATED_SEQ_LIMIT) {
      const oldestKey = this.invalidatedSequence.keys().next().value
      if (oldestKey === undefined) break
      this.invalidatedSequence.delete(oldestKey)
    }
  }

  _merge(rows, ticket = this.ticket()) {
    if (ticket.generation !== this.generation) return { ok: false, rejectedIds: [] }
    let changed = false
    let searchChanged = false
    const rejectedIds = []
    const now = Date.now()

    for (const product of rows) {
      if (!product || !product.id) continue
      const old = this.byId.get(product.id)
      const previous = this.meta.get(product.id)
      const minValidSeq = Math.max(
        this.expireAllSequence,
        this.invalidatedSequence.get(product.id) || 0,
        previous?.invalidatedSequence || 0
      )
      if (ticket.sequence <= minValidSeq) {
        rejectedIds.push(product.id)
        continue
      }

      const version = Date.parse(product.updated_at) || 0
      const oldVersion = Date.parse(old?.updated_at) || 0
      if (previous && (version < oldVersion || (version === oldVersion && ticket.sequence < previous.sequence))) {
        continue
      }
      if (version > this.maxUpdatedAtMs) this.maxUpdatedAtMs = version

      if (product.is_active !== false && sameRecord(old, product)) {
        previous.metadataExpires = now + METADATA_TTL
        previous.stockExpires = now + STOCK_TTL
        previous.metadataInvalidated = false
        previous.stockInvalidated = false
        previous.sequence = ticket.sequence
        previous.metadataSequence = ticket.sequence
        continue
      }

      const rawSku = String(product.sku || '').trim()
      const nextSku = rawSku.toLowerCase()
      const rawBarcode = String(product.barcode || '').trim()
      const nextBarcode = rawBarcode.toLowerCase()
      const nextName = String(product.name || '').toLowerCase()
      if (!old || old.name !== product.name || old.sku !== product.sku || old.barcode !== product.barcode ||
        old.category_id !== product.category_id || old.is_active !== product.is_active) {
        searchChanged = true
      }

      if (product.is_active === false) {
        this._recordInvalidatedSequence(product.id, ticket.sequence)
        if (old || previous) {
          this.remove(product.id, false)
          changed = true
        }
        continue
      }

      // Fast path when code indexes did not change (avoids tearing down prefix maps).
      if (previous && previous.sku === nextSku && previous.rawBarcode === rawBarcode) {
        this.byId.set(product.id, product)
        if (rawBarcode) {
          this.barcode.set(rawBarcode, product)
          this.normalizedBarcode.set(nextBarcode, product)
        }
        if (nextSku) this.sku.set(nextSku, product)
        previous.rawSku = rawSku
        previous.name = nextName
        previous.metadataExpires = now + METADATA_TTL
        previous.stockExpires = now + STOCK_TTL
        previous.metadataInvalidated = false
        previous.stockInvalidated = false
        previous.sequence = ticket.sequence
        previous.metadataSequence = ticket.sequence
        changed = true
        continue
      }

      this.remove(product.id, true)
      changed = true

      const meta = {
        soldBefore: previous?.soldBefore || false,
        sku: nextSku,
        rawSku,
        barcode: nextBarcode,
        rawBarcode,
        name: nextName,
        metadataExpires: now + METADATA_TTL,
        stockExpires: now + STOCK_TTL,
        metadataInvalidated: false,
        stockInvalidated: false,
        invalidatedSequence: previous?.invalidatedSequence || 0,
        sequence: ticket.sequence,
        metadataSequence: ticket.sequence,
      }
      this.byId.set(product.id, product)
      this.meta.set(product.id, meta)
      if (rawBarcode) {
        this.barcode.set(rawBarcode, product)
        this.normalizedBarcode.set(meta.barcode, product)
      }
      if (meta.sku) this.sku.set(meta.sku, product)
      this.prefix(this.prefixes, meta.sku, 1)
      this.prefix(this.prefixes, meta.barcode, 1)
      this.prefix(this.barcodePrefixes, rawBarcode, 1)
    }

    // Single-pass eviction of oldest unpinned entries without allocating a key array.
    let excess = this.byId.size - (LIMIT + this.pinned.size)
    if (excess > 0) {
      for (const id of this.byId.keys()) {
        if (excess <= 0) break
        if (this.pinned.has(id) || this.hot.has(id)) continue
        this.remove(id)
        excess--
        changed = true
        searchChanged = true
      }
    }

    if (searchChanged) this.searchRevision++
    if (changed) this.publish([...this.byId.values()])
    return { ok: true, rejectedIds }
  }

  merge(rows, ticket = this.ticket()) {
    return this._merge(rows, ticket).ok
  }

  invalidate() {
    this.generation++
    clearTimeout(this.batchTimer)
    this.batchTimer = null
    this.refreshQueue.clear()
    this.queries.clear()
    this.syncCursor = null
    for (const request of this.pending.values()) request.cancel?.('cancelled')
    this.pending.clear()
    for (const meta of this.meta.values()) {
      meta.metadataExpires = 0
      meta.stockExpires = 0
      meta.metadataInvalidated = true
      meta.stockInvalidated = true
    }
  }

  expireAll({ metadata = true, stock = true } = {}) {
    const seq = ++this.sequence
    this.expireAllSequence = seq
    this.queries.clear()
    for (const meta of this.meta.values()) {
      if (stock) {
        meta.stockExpires = 0
        meta.stockInvalidated = true
      }
      if (metadata) {
        meta.metadataExpires = 0
        meta.metadataInvalidated = true
      }
      meta.invalidatedSequence = seq
    }
    for (const request of this.pending.values()) {
      request.invalidated = true
    }
  }

  markStale(ids, { metadata = false, stock = true } = {}) {
    const stale = new Set(Array.from(ids || []).filter(Boolean))
    if (!stale.size) return
    const seq = ++this.sequence

    for (const id of stale) {
      this._recordInvalidatedSequence(id, seq)
      const meta = this.meta.get(id)
      if (meta) {
        if (stock) {
          meta.stockExpires = 0
          meta.stockInvalidated = true
        }
        if (metadata) {
          meta.metadataExpires = 0
          meta.metadataInvalidated = true
        }
        meta.invalidatedSequence = seq
      }
    }

    for (const [key, cached] of this.queries) {
      if (cached.ids.some(id => stale.has(id))) this.queries.delete(key)
    }

    for (const [pendingKey, request] of this.pending) {
      if (pendingKey.startsWith('id:')) {
        if (stale.has(pendingKey.slice(3))) request.invalidated = true
      } else if (pendingKey.startsWith('barcode:')) {
        const code = pendingKey.slice(8)
        const mapped = this.barcode.get(code) || this.normalizedBarcode.get(code.toLowerCase())
        if (mapped && stale.has(mapped.id)) request.invalidated = true
      } else if (pendingKey.startsWith('exact:')) {
        const code = pendingKey.slice(pendingKey.indexOf(':', 6) + 1).toLowerCase()
        const mapped = this.sku.get(code) || this.normalizedBarcode.get(code)
        if (mapped && stale.has(mapped.id)) request.invalidated = true
      } else if (pendingKey.startsWith('bulk:') && request.targetIds?.some(id => stale.has(id))) {
        request.invalidated = true
      }
    }
  }

  /**
   * Applies stock-only deltas (quantity + updated_at) without extending
   * product metadata or price freshness TTLs.
   */
  applyStockChanges(changes = []) {
    if (!Array.isArray(changes) || !changes.length) return false
    let changed = false
    const now = Date.now()

    for (const change of changes) {
      const productId = change?.product_id
      if (!productId) continue
      const product = this.byId.get(productId)
      const meta = this.meta.get(productId)
      if (!product || !meta) continue

      const version = Date.parse(change.updated_at) || 0
      const oldVersion = Date.parse(product.updated_at) || 0
      if (version && oldVersion && version < oldVersion) continue
      if (version > this.maxUpdatedAtMs) this.maxUpdatedAtMs = version

      const nextUpdatedAt = change.updated_at || product.updated_at
      const nextQuantity = change.quantity
      if (product.quantity !== nextQuantity || product.updated_at !== nextUpdatedAt) {
        const updated = { ...product, quantity: nextQuantity, updated_at: nextUpdatedAt }
        this.byId.set(productId, updated)
        if (meta.rawBarcode && this.barcode.get(meta.rawBarcode)?.id === productId) {
          this.barcode.set(meta.rawBarcode, updated)
        }
        if (meta.barcode && this.normalizedBarcode.get(meta.barcode)?.id === productId) {
          this.normalizedBarcode.set(meta.barcode, updated)
        }
        if (meta.sku && this.sku.get(meta.sku)?.id === productId) {
          this.sku.set(meta.sku, updated)
        }
        changed = true
      }

      meta.stockExpires = now + STOCK_TTL
      meta.stockInvalidated = false
      meta.sequence = ++this.sequence
      // Intentionally preserve meta.metadataExpires and meta.metadataInvalidated.
    }

    if (changed) this.publish([...this.byId.values()])
    return changed
  }

  revalidateInBackground(id) {
    if (this.disposed || !id || typeof productsService.posBulk !== 'function') return
    const meta = this.meta.get(id)
    if (!meta || (this.isMetadataFresh(id) && this.isStockFresh(id))) return
    if (this.pending.has(`id:${id}`) || this.backgroundBatch?.has(id)) return
    const now = Date.now()
    if (meta.lastRevalidateAttempt && now - meta.lastRevalidateAttempt < 5000) return
    this.refreshQueue.add(id)
    this.scheduleBackgroundBatch()
  }

  scheduleBackgroundBatch() {
    if (this.disposed || !this.refreshQueue.size || this.backgroundBatch || this.batchTimer || this.pending.size) return
    this.batchTimer = setTimeout(async () => {
      this.batchTimer = null
      if (this.disposed || this.pending.size) return
      const ids = new Set()
      for (const id of this.refreshQueue) {
        this.refreshQueue.delete(id)
        const meta = this.meta.get(id)
        if (!meta || this.fresh(id)) continue
        meta.lastRevalidateAttempt = Date.now()
        ids.add(id)
        if (ids.size === BULK_LIMIT) break
      }
      if (!ids.size) return
      this.backgroundBatch = ids
      try {
        await this.refreshProductsBulk([...ids])
      } catch {
        // Leave freshness unchanged on failure. Cashier validation can retry immediately.
      } finally {
        this.backgroundBatch = null
        this.scheduleBackgroundBatch()
      }
    }, 16)
  }

  request(key, load, { kind = 'lookup', attempt = 0, targetIds = null } = {}) {
    const existing = this.pending.get(key)
    if (existing && !existing.invalidated) {
      if (kind === 'manual-search') existing.kind = 'manual-search'
      return existing
    }
    // A checkout bulk lookup also verifies IDs omitted by the active-products endpoint.
    const bulk = key.startsWith('bulk:')
    const barcodeCode = key.startsWith('barcode:') ? key.slice(8) : null
    const cached = !bulk && this.queries.get(key)
    const barcodeMapping = barcodeCode && this.barcode.get(barcodeCode)
    // Positive barcode hits use the exact index. A cached miss predating a
    // newly verified mapping must never mask that mapping.
    const usableQuery = !barcodeCode || (cached?.ids.length === 0 &&
      (!barcodeMapping || this.meta.get(barcodeMapping.id)?.metadataSequence <= cached.sequence))
    if (usableQuery && cached && cached.expires > Date.now() && cached.ids.every(id => this.fresh(id))) {
      return Promise.resolve(cached.ids.map(id => this.byId.get(id)).filter(Boolean))
    }

    const ticket = this.ticket()
    const controller = new AbortController()
    let rejectDeadline
    const deadline = new Promise((_, reject) => { rejectDeadline = reject })
    let request
    const cancel = (reason = 'cancelled') => {
      if (request?.cancelled) return
      if (request) request.cancelled = true
      controller.abort()
      if (reason === 'timeout') {
        rejectDeadline(createLookupError('Product lookup timed out.', 'LOOKUP_TIMEOUT', { timedOut: true }))
      } else {
        rejectDeadline(createLookupError('Product lookup cancelled.', 'LOOKUP_CANCELLED', { cancelled: true }))
      }
      if (request && this.pending.get(key) === request) this.pending.delete(key)
    }
    const timer = setTimeout(() => cancel('timeout'), 5000)
    const isTargetedLookup = kind === 'targeted-lookup' || key.startsWith('id:') || key.startsWith('barcode:') || key.startsWith('exact:') || key.startsWith('bulk:')

    request = Promise.race([load(controller.signal), deadline]).then(rows => {
      if (request.kind === 'manual-search' && this.latestManualSearchKey !== key) {
        throw createLookupError('Search superseded by a newer query.', 'SEARCH_SUPERSEDED', { superseded: true })
      }
      // A newer catalog read may have reassigned the code to a different ID.
      // Per-product merge ordering alone cannot protect that index entry.
      if (barcodeCode && !request.invalidated && ticket.generation === this.generation) {
        const owner = this.barcode.get(barcodeCode)
        if (owner && this.meta.get(owner.id).metadataSequence > ticket.sequence) {
          if (this.canAddFromCache(owner.id)) return [owner]
          throw createLookupError('Barcode changed during lookup.', 'TARGET_INVALIDATED')
        }
      }
      const { ok, rejectedIds } = this._merge(rows, ticket)
      if (!ok) {
        throw createLookupError('Catalog changed during lookup; repeat the lookup.', 'CATALOG_GENERATION_CHANGED')
      }
      if (request.invalidated || (isTargetedLookup && rejectedIds.length > 0)) {
        this.queries.delete(key)
        throw createLookupError('Product changed during lookup; repeat the lookup.', 'TARGET_INVALIDATED', { staleInvalidated: true })
      }

      const rejectedSet = rejectedIds.length ? new Set(rejectedIds) : null
      const acceptedRows = rejectedSet ? rows.filter(row => row && !rejectedSet.has(row.id)) : rows

      if (barcodeCode) {
        const mapped = this.barcode.get(barcodeCode)
        const meta = mapped && this.meta.get(mapped.id)
        if (rows.length) {
          if (mapped && this.canAddFromCache(mapped.id)) return [mapped]
          throw createLookupError('Barcode changed during lookup.', 'TARGET_INVALIDATED')
        }
        // The exact endpoint confirmed absence. It cannot tell us whether the
        // product was deleted or simply assigned another barcode.
        if (meta) {
          meta.metadataInvalidated = true
          meta.invalidatedSequence = ticket.sequence
          this._recordInvalidatedSequence(mapped.id, ticket.sequence)
        }
      }
      if (bulk) {
        const returnedIds = new Set(rows.map(row => row.id))
        let removed = false
        for (const id of targetIds) {
          if (returnedIds.has(id)) continue
          const meta = this.meta.get(id)
          // A newer active product row supersedes an omission. Stock-only
          // events cannot confirm that the product is still active.
          if (meta && meta.metadataSequence > ticket.sequence) continue
          this._recordInvalidatedSequence(id, ticket.sequence)
          if (!meta) continue
          this.remove(id)
          removed = true
        }
        if (removed) {
          this.searchRevision++
          this.publish([...this.byId.values()])
        }
      } else if (!rejectedSet) {
        this.queries.delete(key)
        this.queries.set(key, {
          ids: acceptedRows.filter(row => this.byId.has(row.id)).map(row => row.id),
          sequence: ticket.sequence,
          expires: Date.now() + 5000,
        })
        while (this.queries.size > QUERY_LIMIT) this.queries.delete(this.queries.keys().next().value)
      }
      return acceptedRows.map(row => this.byId.get(row.id)).filter(Boolean)
    }).catch(error => {
      if (!request.cancelled && !request.invalidated && !this.disposed && ticket.generation !== this.generation && attempt < 1) {
        if (this.pending.get(key) === request) this.pending.delete(key)
        return this.request(key, load, { kind, attempt: attempt + 1, targetIds })
      }
      throw error
    }).finally(() => {
      clearTimeout(timer)
      if (this.pending.get(key) === request) this.pending.delete(key)
      this.scheduleBackgroundBatch()
    })
    request.cancel = cancel
    request.kind = kind
    request.targetIds = targetIds
    request.invalidated = false
    this.pending.set(key, request)
    return request
  }

  hasFreshQuery(query = '', categoryId = null) {
    const normalized = String(query || '').trim().toLowerCase()
    if (!normalized) return false
    const key = `search:${categoryId || 'all'}:${normalized}`
    const cached = this.queries.get(key)
    return Boolean(cached && cached.expires > Date.now() && cached.ids.every(id => this.fresh(id)))
  }

  cancelObsoleteManualSearch(query, categoryId = null) {
    const normalized = String(query || '').trim().toLowerCase()
    const key = normalized ? `search:${categoryId || 'all'}:${normalized}` : null
    this.latestManualSearchKey = key
    for (const [pendingKey, request] of this.pending) {
      if ((request.kind === 'manual-search' || request.kind === 'search') && pendingKey !== key) {
        request.cancel?.('cancelled')
      }
    }
  }

  search(query = '', { category_id = null, priority = 'normal' } = {}) {
    const trimmed = String(query || '').trim()
    const normalized = trimmed.toLowerCase()
    const categoryId = category_id || null
    const key = `search:${categoryId || 'all'}:${normalized}`
    const kind = priority === 'manual' ? 'manual-search' : 'search'
    if (kind === 'manual-search') this.cancelObsoleteManualSearch(trimmed, categoryId)
    return this.request(key, signal => productsService.posSearch(trimmed, signal, {
      ...(categoryId ? { category_id: categoryId } : {}),
      limit: POS_PAGE_SIZE,
    }).then(res => res.data?.data || []), { kind })
  }

  browse(categoryId = null, page = 0, limit = POS_PAGE_SIZE) {
    const safePage = Math.max(0, Number.parseInt(page, 10) || 0)
    const safeLimit = Math.max(1, Math.min(POS_PAGE_SIZE, Number.parseInt(limit, 10) || POS_PAGE_SIZE))
    const key = `browse:${categoryId || 'all'}:${safePage}:${safeLimit}`
    return this.request(key, signal => productsService.posSearch('', signal, {
      ...(categoryId ? { category_id: categoryId } : {}),
      offset: safePage * safeLimit,
      limit: safeLimit,
    }).then(res => res.data?.data || []), { kind: 'browse' })
  }

  refreshProduct(id) {
    return this.request(`id:${id}`, signal => productsService.posGet(id, signal).then(res => [res.data.data]), { kind: 'targeted-lookup' })
      .then(rows => {
        if (!rows[0] || !this.fresh(id)) throw new Error('Product unavailable; search again.')
        return rows[0]
      })
  }

  async refreshProductsBulk(ids = []) {
    const uniqueIds = [...new Set((ids || []).filter(Boolean))]
    if (!uniqueIds.length) return []

    if (typeof productsService.posBulk !== 'function') {
      if (typeof productsService.posGet === 'function') {
        return Promise.all(uniqueIds.map(id => this.refreshProduct(id)))
      }
      return uniqueIds.map(id => this.byId.get(id)).filter(Boolean)
    }

    const chunks = []
    for (let i = 0; i < uniqueIds.length; i += BULK_LIMIT) {
      chunks.push(uniqueIds.slice(i, i + BULK_LIMIT))
    }

    for (const chunk of chunks) {
      const sortedKey = `bulk:${chunk.slice().sort().join(',')}`
      await this.request(
        sortedKey,
        signal => productsService.posBulk(chunk, signal).then(res => {
          if (!Array.isArray(res.data?.data)) throw new Error('Invalid bulk product response.')
          return res.data.data
        }),
        { kind: 'targeted-lookup', targetIds: chunk }
      )
    }

    return uniqueIds.map(id => this.byId.get(id)).filter(Boolean)
  }

  resolveExactCode(code, { category_id = null } = {}) {
    const trimmed = String(code || '').trim()
    if (!trimmed) return Promise.resolve(null)
    const normalized = trimmed.toLowerCase()
    const local = this.sku.get(normalized) || this.normalizedBarcode.get(normalized)
    if (local && (!category_id || local.category_id === category_id) && this.canAddFromCache(local.id)) {
      if (!this.isStockFresh(local.id)) this.revalidateInBackground(local.id)
      return Promise.resolve(local)
    }
    if (typeof productsService.posExact !== 'function') {
      return this.search(trimmed, { category_id, priority: 'manual' }).then(rows => {
        return rows.find(row =>
          String(row.sku || '').trim().toLowerCase() === normalized ||
          String(row.barcode || '').trim().toLowerCase() === normalized
        ) || null
      })
    }
    const key = `exact:${category_id || 'all'}:${trimmed}`
    return this.request(key, signal => productsService.posExact(trimmed, signal, {
      ...(category_id ? { category_id } : {}),
    }).then(res => {
      const row = res.data?.data
      return row && row.is_active !== false ? [row] : []
    }).catch(error => { if (error.response?.status === 404) return []; throw error }), { kind: 'targeted-lookup' }).then(rows => rows[0] || null)
  }

  resolveBarcode(code) {
    const trimmed = String(code || '').trim()
    if (!trimmed) return Promise.resolve(null)
    const local = this.barcode.get(trimmed)
    if (local && this.canAddFromCache(local.id)) {
      if (!this.isStockFresh(local.id)) this.revalidateInBackground(local.id)
      return Promise.resolve(local)
    }
    // pos-exact accepts up to 200 characters. The existing barcode route
    // provides the same exact lookup for longer product codes.
    const fetcher = trimmed.length <= 200 && typeof productsService.posExact === 'function'
      ? (signal) => productsService.posExact(trimmed, signal, { field: 'barcode' })
      : (signal) => productsService.byBarcode(trimmed, signal)

    return this.request(`barcode:${trimmed}`, signal => fetcher(signal).then(res => {
      const row = res.data?.data
      if (!row?.id || row.is_active === false || String(row.barcode || '').trim() !== trimmed) {
        throw createLookupError('Invalid exact barcode response.', 'INVALID_BARCODE_RESPONSE')
      }
      return [row]
    }).catch(error => {
      const detail = error.response?.data?.error
      if (error.response?.status === 404 && detail?.code === 'NOT_FOUND' && detail.message === 'Product not found') return []
      throw error
    }), { kind: 'targeted-lookup' }).then(rows => rows[0] || null)
  }

  async syncDelta(signal) {
    if (this.disposed || typeof productsService.posSync !== 'function') {
      return []
    }

    let since = this.syncCursor?.updatedAt
    let afterId = this.syncCursor?.id || null
    if (!since) {
      if (!this.maxUpdatedAtMs) return []
      since = new Date(Math.max(0, this.maxUpdatedAtMs - 1000)).toISOString()
    }

    const allRows = []
    while (!this.disposed && !signal?.aborted) {
      const ticket = this.ticket()
      const res = await productsService.posSync({
        since,
        ...(afterId ? { after_id: afterId } : {}),
      }, signal)

      if (this.disposed || ticket.generation !== this.generation || signal?.aborted) {
        break
      }

      const rows = res.data?.data || []
      const meta = res.data?.meta || {}
      if (rows.length) {
        this._merge(rows, ticket)
        allRows.push(...rows)
      }

      const fallbackLast = rows[rows.length - 1]
      const nextCursor = meta.next_cursor || (fallbackLast && fallbackLast.updated_at && fallbackLast.id
        ? { updated_at: new Date(fallbackLast.updated_at).toISOString(), id: fallbackLast.id }
        : null)

      if (nextCursor?.updated_at && nextCursor?.id) {
        const sameCursor = this.syncCursor?.updatedAt === nextCursor.updated_at && this.syncCursor?.id === nextCursor.id
        this.syncCursor = { updatedAt: nextCursor.updated_at, id: nextCursor.id }
        since = nextCursor.updated_at
        afterId = nextCursor.id
        if (sameCursor) break
      }

      if (!meta.has_more || rows.length === 0) {
        break
      }
    }

    return allRows
  }
}
