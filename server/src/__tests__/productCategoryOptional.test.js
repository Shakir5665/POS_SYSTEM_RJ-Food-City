jest.mock('../utils/prismaClient', () => ({
  category: { findUnique: jest.fn() },
  product: { findUnique: jest.fn(), create: jest.fn() },
}))

const prisma = require('../utils/prismaClient')
const { createProduct } = require('../services/productService')

const item = { name: 'Rice', sku: 'RICE-1', price: 100 }

beforeEach(() => jest.resetAllMocks())

test.each([null, undefined])('creates a product with category_id %p', async category_id => {
  await createProduct({ ...item, category_id })
  expect(prisma.category.findUnique).not.toHaveBeenCalled()
  expect(prisma.product.create).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({ category_id: null }),
  }))
})

test('retains a selected category', async () => {
  prisma.category.findUnique.mockResolvedValue({ id: 'food' })
  await createProduct({ ...item, category_id: 'food' })
  expect(prisma.category.findUnique).toHaveBeenCalledWith({ where: { id: 'food' } })
  expect(prisma.product.create.mock.calls[0][0].data.category_id).toBe('food')
})

test('rejects a selected category that no longer exists', async () => {
  prisma.category.findUnique.mockResolvedValue(null)
  await expect(createProduct({ ...item, category_id: 'missing' })).rejects.toThrow('Category not found')
  expect(prisma.product.create).not.toHaveBeenCalled()
})
