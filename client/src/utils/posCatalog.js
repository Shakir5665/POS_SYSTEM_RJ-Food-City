import { productsService } from '../services/products'

const LIMIT = 1000
const TTL = 30000
const QUERY_LIMIT = 50
const POS_PAGE_SIZE = 100

function sameRecord(left, right) {
  if (!left || !right) return false
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  return keys.every((key) => left[key] === right[key])
}

// One session-owned catalog; all indexes change together, before React renders.
export class PosCatalog {
  constructor(publish) {
    this.publish = publish
    this.byId = new Map()
    this.pinned = new Set()
    this.meta = new Map()
    this.barcode = new Map()
    this.sku = new Map()
    this.normalizedBarcode = new Map()
    this.prefixes = new Map()
    this.barcodePrefixes = new Map()
    this.queries = new Map()
    this.pending = new Map()
    this.generation = 0
    this.sequence = 0
    this.latestManualSearchKey = null
    this.disposed = false
  }

  ticket() { return { generation: this.generation, sequence: ++this.sequence } }
  fresh(id) { return (this.meta.get(id)?.expires || 0) > Date.now() }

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
    if (!keepPosition) this.byId.delete(id)
    this.meta.delete(id)
  }

  merge(rows, ticket = this.ticket()) {
    if (ticket.generation !== this.generation) return false
    let changed = false
    for (const product of rows) {
      const old = this.byId.get(product.id)
      const previous = this.meta.get(product.id)
      const version = Date.parse(product.updated_at) || 0
      const oldVersion = Date.parse(old?.updated_at) || 0
      if (previous && (version < oldVersion || (version === oldVersion && ticket.sequence < previous.sequence))) continue

      if (product.is_active !== false && sameRecord(old, product)) {
        previous.expires = Date.now() + TTL
        previous.sequence = ticket.sequence
        continue
      }

      this.remove(product.id, product.is_active !== false)
      changed = true
      if (product.is_active === false) continue

      const rawBarcode = String(product.barcode || '').trim()
      const meta = {
        sku: String(product.sku || '').trim().toLowerCase(),
        barcode: rawBarcode.toLowerCase(),
        rawBarcode,
        name: String(product.name || '').toLowerCase(),
        expires: Date.now() + TTL,
        sequence: ticket.sequence,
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

    // Retain live cart records separately from the bounded discovery allowance.
    while (this.byId.size > LIMIT + this.pinned.size) {
      const evict = [...this.byId.keys()].find(id => !this.pinned.has(id))
      if (evict === undefined) break
      this.remove(evict)
      changed = true
    }
    if (changed) this.publish([...this.byId.values()])
    return true
  }

  invalidate() {
    this.generation++
    this.queries.clear()
    for (const request of this.pending.values()) request.cancel?.()
    this.pending.clear()
    for (const meta of this.meta.values()) meta.expires = 0
  }

  expireAll() {
    this.queries.clear()
    for (const meta of this.meta.values()) meta.expires = 0
  }

  markStale(ids) {
    const stale = new Set(ids)
    for (const id of stale) {
      const meta = this.meta.get(id)
      if (meta) meta.expires = 0
    }
    for (const [key, cached] of this.queries) {
      if (cached.ids.some(id => stale.has(id))) this.queries.delete(key)
    }
  }

  applyStockChanges(changes = []) {
    const rows = []
    for (const change of changes) {
      const product = this.byId.get(change.product_id)
      if (!product) continue
      rows.push({ ...product, quantity: change.quantity, updated_at: change.updated_at })
    }
    if (rows.length) this.merge(rows)
  }

  request(key, load, { kind = 'lookup', attempt = 0 } = {}) {
    const existing = this.pending.get(key)
    if (existing) {
      if (kind === 'manual-search') existing.kind = 'manual-search'
      return existing
    }
    const cached = this.queries.get(key)
    if (cached && cached.expires > Date.now() && cached.ids.every(id => this.fresh(id))) {
      return Promise.resolve(cached.ids.map(id => this.byId.get(id)).filter(Boolean))
    }

    const ticket = this.ticket()
    const controller = new AbortController()
    let rejectDeadline
    const deadline = new Promise((_, reject) => { rejectDeadline = reject })
    let request
    const cancel = () => {
      if (request?.cancelled) return
      if (request) request.cancelled = true
      controller.abort()
      rejectDeadline(new Error('Product lookup cancelled or timed out.'))
      if (request && this.pending.get(key) === request) this.pending.delete(key)
    }
    const timer = setTimeout(cancel, 5000)
    request = Promise.race([load(controller.signal), deadline]).then(rows => {
      if (request.kind === 'manual-search' && this.latestManualSearchKey !== key) {
        throw new Error('Search superseded by a newer query.')
      }
      if (!this.merge(rows, ticket)) throw new Error('Catalog changed during lookup; repeat the lookup.')
      this.queries.delete(key)
      this.queries.set(key, {
        ids: rows.filter(row => this.byId.has(row.id)).map(row => row.id),
        expires: Date.now() + 5000,
      })
      while (this.queries.size > QUERY_LIMIT) this.queries.delete(this.queries.keys().next().value)
      return rows.map(row => this.byId.get(row.id)).filter(Boolean)
    }).catch(error => {
      if (!request.cancelled && !this.disposed && ticket.generation !== this.generation && attempt < 1) {
        if (this.pending.get(key) === request) this.pending.delete(key)
        return this.request(key, load, { kind, attempt: attempt + 1 })
      }
      throw error
    }).finally(() => {
      clearTimeout(timer)
      if (this.pending.get(key) === request) this.pending.delete(key)
    })
    request.cancel = cancel
    request.kind = kind
    this.pending.set(key, request)
    return request
  }

  cancelObsoleteManualSearch(query, categoryId = null) {
    const normalized = String(query || '').trim().toLowerCase()
    const key = normalized ? `search:${categoryId || 'all'}:${normalized}` : null
    this.latestManualSearchKey = key
    for (const [pendingKey, request] of this.pending) {
      if ((request.kind === 'manual-search' || request.kind === 'search') && pendingKey !== key) request.cancel?.()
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
    return this.request(`id:${id}`, signal => productsService.posGet(id, signal).then(res => [res.data.data]))
      .then(rows => {
        if (!rows[0] || !this.fresh(id)) throw new Error('Product unavailable; search again.')
        return rows[0]
      })
  }

  resolveBarcode(code) {
    const local = this.barcode.get(code)
    if (local && this.fresh(local.id)) return Promise.resolve(local)
    return this.request(`barcode:${code}`, signal => productsService.byBarcode(code, signal).then(res => {
      const row = res.data?.data
      return row && row.is_active !== false && String(row.barcode || '').trim() === code ? [row] : []
    }).catch(error => { if (error.response?.status === 404) return []; throw error })).then(rows => {
      if (!rows.length && local && this.barcode.get(code) === local) {
        this.remove(local.id)
        this.publish([...this.byId.values()])
      }
      return rows[0] || null
    })
  }
}
