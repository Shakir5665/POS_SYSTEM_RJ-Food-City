const prisma = require('./prismaClient')

function localDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Colombo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  const { year, month, day } = values
  return `${year}${month}${day}`
}

/**
 * Allocate a daily transaction sequence atomically. The daily counter is
 * initialized from existing IDs once per date, preserving the current format
 * and continuing safely after deleted sales.
 */
async function generateTransactionId() {
  const dateKey = localDateKey()
  const prefix = `TXN-${dateKey}-`
  const lastDigitPosition = prefix.length + 1

  const counter = await prisma.$transaction(async (tx) => {
    const current = await tx.dailyTransactionCounter.findUnique({ where: { date_key: dateKey } })
    if (!current) {
      const [existing] = await tx.$queryRaw`
        SELECT COALESCE(MAX(
          CASE WHEN substring(transaction_id FROM CAST(${lastDigitPosition} AS INTEGER)) ~ '^[0-9]+$'
               THEN substring(transaction_id FROM CAST(${lastDigitPosition} AS INTEGER))::integer END
        ), 0)::integer AS sequence
        FROM "Sale"
        WHERE transaction_id LIKE ${`${prefix}%`}
      `
      await tx.dailyTransactionCounter.upsert({
        where: { date_key: dateKey },
        create: { date_key: dateKey, last_value: existing.sequence },
        update: {},
      })
    }
    return tx.dailyTransactionCounter.update({
      where: { date_key: dateKey },
      data: { last_value: { increment: 1 } },
      select: { last_value: true },
    })
  })

  return `${prefix}${String(counter.last_value).padStart(4, '0')}`
}

module.exports = generateTransactionId
