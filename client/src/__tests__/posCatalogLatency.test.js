// @vitest-environment node
import http from 'node:http'
import { performance } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import { expect, it, vi } from 'vitest'
import { PosCatalog } from '../utils/posCatalog'
import { productsService } from '../services/products'

vi.mock('../services/products', () => ({ productsService: {} }))

it('measures a cashier lookup during a burst of stale cached scans', async () => {
  const rows = Array.from({ length: 97 }, (_, i) => ({
    id: String(i), barcode: String(1000 + i), quantity: 50, price: 10, is_active: true,
  }))
  const counts = []
  const latencies = []
  let calls = 0
  const server = http.createServer(async (req, res) => {
    calls++
    const ids = req.url.slice(1).split(',')
    await delay(10)
    res.end(JSON.stringify(ids.map(id => rows[Number(id)])))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const agent = new http.Agent({ keepAlive: true, maxSockets: 6 })
  function read(ids) {
    return new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: server.address().port, path: '/' + ids.join(','), agent }, res => {
        let body = ''
        res.on('data', chunk => { body += chunk })
        res.on('end', () => resolve(JSON.parse(body)))
      }).on('error', reject)
    })
  }
  productsService.posGet = async id => ({ data: { data: (await read([id]))[0] } })
  productsService.posBulk = async ids => ({ data: { data: await read(ids) } })
  try {
    for (let run = 0; run < 7; run++) {
      calls = 0
      const catalog = new PosCatalog(() => {})
      catalog.merge(rows.slice(0, 96))
      for (const row of rows.slice(0, 96)) {
        catalog.meta.get(row.id).stockExpires = 0
        await catalog.resolveBarcode(row.barcode)
        await catalog.resolveBarcode(row.barcode)
      }
      const start = performance.now()
      await catalog.refreshProduct('96')
      latencies.push(performance.now() - start)
      const deadline = start + 3000
      while (!rows.every(row => catalog.fresh(row.id)) && performance.now() < deadline) await delay(2)
      expect(rows.every(row => catalog.fresh(row.id))).toBe(true)
      counts.push(calls)
    }
    console.info('Requests per burst:', counts, 'cashier lookup ms:', latencies.map(n => n.toFixed(1)))
  } finally {
    agent.destroy()
    await new Promise(resolve => server.close(resolve))
  }
}, 30000)
