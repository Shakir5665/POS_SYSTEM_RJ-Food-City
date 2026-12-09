import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PosCatalog } from '../utils/posCatalog'
import { productsService } from '../services/products'

vi.mock('../services/products', () => ({ productsService: {
  posBulk: vi.fn(), posGet: vi.fn(), posSync: vi.fn(),
} }))

const product = id => ({ id: String(id), sku: 'sku' + id, price: 20, quantity: 30, is_active: true })
const response = data => ({ data: { data } })
const tick = () => vi.advanceTimersByTimeAsync(16)
let catalog
beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  catalog = new PosCatalog(() => {})
})
afterEach(() => { catalog.invalidate(); vi.useRealTimers() })

function queue(rows) {
  catalog.merge(rows)
  for (const { id } of rows) {
    catalog.meta.get(id).stockExpires = 0
    catalog.revalidateInBackground(id)
    catalog.revalidateInBackground(id)
  }
}

it('deduplicates repeated scans and runs one bounded bulk request at a time', async () => {
  const rows = Array.from({ length: 430 }, (_, i) => product(i))
  let finish
  productsService.posBulk.mockImplementation(ids => new Promise(resolve => {
    finish = () => resolve(response(ids.map(product)))
  }))
  queue(rows)
  for (const size of [200, 200, 30]) {
    await tick()
    const count = productsService.posBulk.mock.calls.length
    const ids = productsService.posBulk.mock.lastCall[0]
    expect(ids).toHaveLength(size)
    ids.forEach(id => catalog.revalidateInBackground(id))
    await tick()
    expect(productsService.posBulk).toHaveBeenCalledTimes(count)
    finish()
    await vi.advanceTimersByTimeAsync(0)
  }
  expect(new Set(productsService.posBulk.mock.calls.flatMap(([ids]) => ids)).size).toBe(430)
  expect(rows.every(row => catalog.fresh(row.id))).toBe(true)
  expect(productsService.posGet).not.toHaveBeenCalled()
})

it('starts cashier lookup immediately and skips queued work satisfied by that lookup', async () => {
  queue([product(1), product(2)])
  let finish
  productsService.posGet.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const cashier = catalog.refreshProduct('1')
  await tick()
  expect(productsService.posBulk).not.toHaveBeenCalled()
  finish(response(product(1)))
  await cashier
  productsService.posBulk.mockResolvedValue(response([]))
  await tick()
  expect(productsService.posBulk.mock.lastCall[0]).toEqual(['2'])
  expect(catalog.byId.has('2')).toBe(false)
})

it('retains a newer delta when a background response arrives late', async () => {
  queue([product(1), product(2), product(3)])
  let finish
  productsService.posBulk.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  await tick()
  const updated = { ...product(1), price: 11, quantity: 4, updated_at: '2026-12-11T00:01:00Z' }
  catalog.syncCursor = { updatedAt: '2026-12-11T00:00:00Z', id: '0' }
  productsService.posSync.mockResolvedValue(response([updated, { ...product(2), is_active: false }]))
  await catalog.syncDelta()
  finish(response([product(2), product(3)]))
  await tick()
  expect(catalog.byId.get('1')).toEqual(updated)
  expect(catalog.byId.has('2')).toBe(false)
})

it('does not refresh freshness on failure and permits immediate checkout validation', async () => {
  queue([product(1)])
  productsService.posBulk.mockRejectedValueOnce(new Error('offline'))
  await tick()
  expect(catalog.isStockFresh('1')).toBe(false)
  catalog.markStale(new Set(['1']), { metadata: true })
  expect(catalog.canAddFromCache('1')).toBe(false)
  productsService.posBulk.mockResolvedValue(response([{ ...product(1), price: 14, quantity: 1 }]))
  const [verified] = await catalog.refreshProductsBulk(['1'])
  expect(verified).toMatchObject({ price: 14, quantity: 1 })
  catalog.markStale(['1'])
  productsService.posBulk.mockResolvedValue(response([]))
  expect(await catalog.refreshProductsBulk(['1'])).toEqual([])
  expect(catalog.sku.has('sku1')).toBe(false)
})

it('can validate a cashier lookup during a batch and honors omissions after stock-only updates', async () => {
  queue([product(1), product(2)])
  let finish
  productsService.posBulk.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  await tick()
  productsService.posGet.mockResolvedValue(response({ ...product(1), price: 19 }))
  await catalog.refreshProduct('1')
  catalog.applyStockChanges([{ product_id: '2', quantity: 25, updated_at: '2026-12-10T10:00:00Z' }])
  finish(response([]))
  await tick()
  expect(catalog.byId.get('1').price).toBe(19)
  expect(catalog.byId.has('2')).toBe(false)
})

it('keeps repeat sellers and cart pins under cache pressure and preserves their expiry', () => {
  catalog.merge(Array.from({ length: 1000 }, (_, i) => product(i)))
  catalog.recordSale(['0', '1'])
  catalog.recordSale(['0'])
  catalog.pinned.add('2')
  catalog.merge([product(1000), product(1001)])
  expect(catalog.byId.size).toBe(1001)
  expect(catalog.byId.has('1')).toBe(false)
  expect(catalog.byId.has('0') && catalog.byId.has('2')).toBe(true)
  vi.advanceTimersByTime(300001)
  expect(catalog.canAddFromCache('0')).toBe(false)
})

it('drops queued background work when the catalog session is invalidated', async () => {
  queue([product(1)])
  catalog.invalidate()
  await tick()
  expect(productsService.posBulk).not.toHaveBeenCalled()
})
