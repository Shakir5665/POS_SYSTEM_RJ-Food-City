import { productsService } from '../services/products'

const LIMIT = 1000
const TTL = 30000
const QUERY_LIMIT = 50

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
    const old = this.byId.get(id)
    const meta = this.meta.get(id)
    if (!old || !meta) return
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
    for (const product of rows) {
      const old = this.byId.get(product.id)
      const previous = this.meta.get(product.id)
      const version = Date.parse(product.updated_at) || 0
      const oldVersion = Date.parse(old?.updated_at) || 0
      if (previous && (version < oldVersion || (version === oldVersion && ticket.sequence < previous.sequence))) continue
      this.remove(product.id, product.is_active !== false)
      if (product.is_active === false) continue
      const rawBarcode = String(product.barcode || '').trim()
      const meta = { sku: String(product.sku || '').trim().toLowerCase(),
        barcode: rawBarcode.toLowerCase(), rawBarcode, name: String(product.name || '').toLowerCase(),
        expires: Date.now() + TTL, sequence: ticket.sequence }
      this.byId.set(product.id, product)
      this.meta.set(product.id, meta)
      if (rawBarcode) { this.barcode.set(rawBarcode, product); this.normalizedBarcode.set(meta.barcode, product) }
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
    }
    this.publish([...this.byId.values()])
    return true
  }
  invalidate() {
    this.generation++
    this.queries.clear()
    for (const request of this.pending.values()) request.cancel?.()
    this.pending.clear()
    for (const meta of this.meta.values()) meta.expires = 0
    this.publish([...this.byId.values()])
  }
  markStale(ids) {
    for (const id of ids) {
      const meta = this.meta.get(id)
      if (meta) meta.expires = 0
    }
    this.queries.clear()
  }
  request(key, load, attempt = 0) {
    const existing = this.pending.get(key)
    if (existing) return existing
    const cached = this.queries.get(key)
    if (cached && cached.expires > Date.now() && cached.ids.every(id => this.fresh(id))) {
      return Promise.resolve(cached.ids.map(id => this.byId.get(id)))
    }
    if (key.startsWith('search:') && [...this.pending.keys()].filter(k => k.startsWith('search:')).length >= 4) return Promise.reject(new Error('Search busy; retry shortly.'))
    const ticket = this.ticket()
    const controller = new AbortController()
    let rejectDeadline
    const deadline = new Promise((_, reject) => { rejectDeadline = reject })
    const cancel = () => { controller.abort(); rejectDeadline(new Error('Product lookup cancelled or timed out.')) }
    const timer = setTimeout(cancel, 5000)
    const request = Promise.race([load(controller.signal), deadline]).then(rows => {
      if (!this.merge(rows, ticket)) throw new Error('Catalog changed during lookup; repeat the lookup.')
      this.queries.delete(key)
      this.queries.set(key, { ids: rows.filter(row => this.byId.has(row.id)).map(row => row.id), expires: Date.now() + 5000 })
      while (this.queries.size > QUERY_LIMIT) this.queries.delete(this.queries.keys().next().value)
      return rows.map(row => this.byId.get(row.id)).filter(Boolean)
    }).catch(error => {
      if (!this.disposed && ticket.generation !== this.generation && attempt < 1) {
        if (this.pending.get(key) === request) this.pending.delete(key)
        return this.request(key, load, attempt + 1)
      }
      throw error
    }).finally(() => { clearTimeout(timer); if (this.pending.get(key) === request) this.pending.delete(key) })
    request.cancel = cancel
    this.pending.set(key, request)
    return request
  }
  search(query = '') {
    const normalized = query.trim().toLowerCase()
    return this.request(`search:${normalized}`, signal => productsService.posSearch(query.trim(), signal).then(res => res.data?.data || []))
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
      if (!rows.length && local && this.barcode.get(code) === local) { this.remove(local.id); this.publish([...this.byId.values()]) }
      return rows[0] || null
    })
  }
}
