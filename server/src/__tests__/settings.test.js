require('dotenv').config({ path: require('path').join(__dirname, '../../.env') })
const request = require('supertest')
const app = require('../app')
const prisma = require('../utils/prismaClient')
const bcrypt = require('bcrypt')
const jwt = require('jsonwebtoken')
const { uploadToCloudinary, deleteFromCloudinary } = require('../utils/cloudinary')
const { retryProductImageCleanup } = require('../services/productImageService')

jest.mock('../utils/cloudinary', () => ({
  cloudinary: { config: () => ({ cloud_name: 'test', api_key: 'test', api_secret: 'test' }) },
  uploadToCloudinary: jest.fn(),
  deleteFromCloudinary: jest.fn(),
}))

let adminUser, cashierUser, adminToken, cashierToken
let originalRows

async function login(username) {
  const res = await request(app).post('/api/auth/login').send({ username, password: 'testpass123' })
  return res.body.data.accessToken
}

beforeAll(async () => {
  const staleUsers = await prisma.user.findMany({
    where: { username: { in: ['settings_test_admin', 'settings_test_cashier'] } }
  })
  if (staleUsers.length > 0) {
    const staleIds = staleUsers.map(u => u.id)
    await prisma.authLog.deleteMany({ where: { user_id: { in: staleIds } } })
    await prisma.user.deleteMany({ where: { id: { in: staleIds } } })
  }

  originalRows = await prisma.settings.findMany()
  const password_hash = await bcrypt.hash('testpass123', 4)
  adminUser = await prisma.user.create({
    data: { username: 'settings_test_admin', email: 'settings_admin@test.com', password_hash, full_name: 'Settings Admin', role: 'ADMIN' },
  })
  cashierUser = await prisma.user.create({
    data: { username: 'settings_test_cashier', email: 'settings_cashier@test.com', password_hash, full_name: 'Settings Cashier', role: 'CASHIER' },
  })
  adminToken = await login('settings_test_admin')
  cashierToken = await login('settings_test_cashier')
})

afterAll(async () => {
  // Put receipt_footer back as it was (the only setting this file changes)
  if (Array.isArray(originalRows)) {
    const footer = originalRows.find((r) => r.key === 'receipt_footer')
    if (footer) await prisma.settings.update({ where: { key: 'receipt_footer' }, data: { value: footer.value } })
    else await prisma.settings.deleteMany({ where: { key: 'receipt_footer' } })
  }
  const ids = [adminUser?.id, cashierUser?.id].filter(Boolean)
  if (ids.length > 0) {
    await prisma.authLog.deleteMany({ where: { user_id: { in: ids } } })
    await prisma.user.deleteMany({ where: { id: { in: ids } } })
  }
  await prisma.$disconnect()
})

describe('GET /api/settings', () => {
  it('returns every setting, with defaults for missing keys, to any logged-in user', async () => {
    const res = await request(app).get('/api/settings').set('Authorization', `Bearer ${cashierToken}`)

    expect(res.status).toBe(200)
    for (const key of ['store_name', 'store_address', 'store_phone', 'tax_rate', 'loyalty_points_rate', 'currency_symbol', 'receipt_footer']) {
      expect(res.body.data).toHaveProperty(key)
    }
    // Compare only keys no other test file changes while this one runs
    for (const row of originalRows.filter((r) => !['tax_rate', 'loyalty_points_rate'].includes(r.key))) {
      expect(res.body.data[row.key]).toBe(row.value)
    }
  })

  it('requires login', async () => {
    expect((await request(app).get('/api/settings')).status).toBe(401)
  })
})

describe('PUT /api/settings', () => {
  it('saves known keys as strings and ignores unknown ones (admin)', async () => {
    const res = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ receipt_footer: 12345, not_a_setting: 'x' })

    expect(res.status).toBe(200)
    expect(res.body.message).toBe('Settings saved successfully')
    expect(res.body.data.receipt_footer).toBe('12345') // stored as a string
    expect(res.body.data).not.toHaveProperty('not_a_setting')
    expect(await prisma.settings.findUnique({ where: { key: 'not_a_setting' } })).toBeNull()
    expect((await prisma.settings.findUnique({ where: { key: 'receipt_footer' } })).value).toBe('12345')
  })

  it('is admin only', async () => {
    const res = await request(app).put('/api/settings').set('Authorization', `Bearer ${cashierToken}`).send({ receipt_footer: 'x' })
    expect(res.status).toBe(403)
  })
})

describe('POST /api/settings/unified-product-image', () => {
  const route = '/api/settings/unified-product-image'
  const imageSetting = 'unified_product_image_url'

  function upload(token, name = 'product.png') {
    return request(app).post(route)
      .set('Authorization', `Bearer ${token}`)
      .attach('image', Buffer.from('mock image'), name)
  }

  it('rejects unauthorized uploads and invalid file types before calling Cloudinary', async () => {
    expect((await request(app).post(route)).status).toBe(401)
    expect((await upload(cashierToken)).status).toBe(403)
    expect((await upload(adminToken, 'product.txt')).status).toBe(400)
    expect(uploadToCloudinary).not.toHaveBeenCalled()
  })

  it('publishes one image, preserves it on upload failure, and retries deletion after a replacement', async () => {
    const owner = await prisma.user.create({
      data: {
        username: 'settings_test_owner',
        email: 'settings_owner@test.com',
        password_hash: adminUser.password_hash,
        full_name: 'Settings Owner',
        role: 'SUPERADMIN',
      },
    })
    const ownerToken = jwt.sign({ userId: owner.id }, process.env.JWT_ACCESS_SECRET)
    const imageRows = { key: { startsWith: 'unified_product_image_' } }
    const saved = await prisma.settings.findMany({ where: imageRows })
    const first = { secure_url: 'https://res.cloudinary.com/test/image/upload/first.png', public_id: 'first' }
    const second = { secure_url: 'https://res.cloudinary.com/test/image/upload/second.png', public_id: 'second' }

    try {
      await prisma.settings.deleteMany({ where: imageRows })
      uploadToCloudinary.mockResolvedValueOnce(first)
        .mockRejectedValueOnce(new Error('Cloudinary unavailable'))
        .mockResolvedValueOnce(second)
      deleteFromCloudinary.mockResolvedValue({ result: 'error' })

      expect((await upload(adminToken)).body.data[imageSetting]).toBe(first.secure_url)
      await retryProductImageCleanup()

      expect((await upload(ownerToken)).status).toBe(502)
      expect(deleteFromCloudinary).not.toHaveBeenCalled()
      const read = () => request(app).get('/api/settings').set('Authorization', `Bearer ${cashierToken}`)
      expect((await read()).body.data[imageSetting]).toBe(first.secure_url)

      expect((await upload(ownerToken)).body.data[imageSetting]).toBe(second.secure_url)
      await retryProductImageCleanup()
      const updated = await read()
      expect(updated.body.data[imageSetting]).toBe(second.secure_url)
      expect(updated.body.data).not.toHaveProperty('unified_product_image_public_id')
      expect(deleteFromCloudinary).toHaveBeenCalledWith('first')
      const cleanupKey = { key: 'unified_product_image_cleanup:first' }
      expect(await prisma.settings.findUnique({ where: cleanupKey })).not.toBeNull()

      deleteFromCloudinary.mockClear().mockResolvedValue({ result: 'ok' })
      await retryProductImageCleanup()
      expect(deleteFromCloudinary.mock.calls).toEqual([['first']])
      expect(await prisma.settings.findUnique({ where: cleanupKey })).toBeNull()
    } finally {
      await prisma.settings.deleteMany({ where: imageRows })
      if (saved.length) await prisma.settings.createMany({ data: saved })
      await prisma.user.delete({ where: { id: owner.id } })
    }
  })
})
