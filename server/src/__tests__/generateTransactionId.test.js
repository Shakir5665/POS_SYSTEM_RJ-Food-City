jest.mock('../utils/prismaClient', () => ({
  $queryRaw: jest.fn(),
}))

const prisma = require('../utils/prismaClient')
const generateTransactionId = require('../utils/generateTransactionId')

describe('generateTransactionId', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-12-09T19:00:00.000Z'))
    prisma.$queryRaw.mockReset()
  })

  afterEach(() => jest.useRealTimers())

  it('allocates the existing format using the Colombo business date with one atomic query', async () => {
    prisma.$queryRaw.mockResolvedValue([{ last_value: 7 }])

    await expect(generateTransactionId()).resolves.toBe('TXN-20261210-0007')
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1)
    const sql = prisma.$queryRaw.mock.calls[0][0].join(' ')
    expect(sql).toContain('ON CONFLICT ("date_key") DO UPDATE')
    expect(sql).toContain('RETURNING "last_value"')
    expect(sql).toContain('NOT EXISTS')
    expect(sql).toContain('FROM "Sale"')
  })

  it('keeps four-digit minimum padding while allowing larger daily sequences', async () => {
    prisma.$queryRaw.mockResolvedValue([{ last_value: 12345 }])
    await expect(generateTransactionId()).resolves.toBe('TXN-20261210-12345')
  })

  it('issues independent atomic allocations for concurrent callers', async () => {
    let nextValue = 20
    prisma.$queryRaw.mockImplementation(async () => [{ last_value: ++nextValue }])

    const ids = await Promise.all(Array.from({ length: 12 }, () => generateTransactionId()))
    expect(new Set(ids).size).toBe(12)
    expect(ids).toEqual(expect.arrayContaining(['TXN-20261210-0021', 'TXN-20261210-0032']))
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(12)
  })
})
