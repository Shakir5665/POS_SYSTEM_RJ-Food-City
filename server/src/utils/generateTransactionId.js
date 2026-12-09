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
 * Allocate a daily transaction sequence with one atomic database statement.
 * The historical scan runs only when this business date has no counter row.
 */
async function generateTransactionId() {
  const dateKey = localDateKey()
  const prefix = `TXN-${dateKey}-`
  const lastDigitPosition = prefix.length + 1
  const [counter] = await prisma.$queryRaw`
    INSERT INTO "DailyTransactionCounter" ("date_key", "last_value", "updated_at")
    VALUES (
      ${dateKey},
      COALESCE((
        SELECT MAX(CASE
          WHEN substring(s.transaction_id FROM CAST(${lastDigitPosition} AS INTEGER)) ~ '^[0-9]+$'
          THEN substring(s.transaction_id FROM CAST(${lastDigitPosition} AS INTEGER))::integer
        END)
        FROM "Sale" AS s
        WHERE s.transaction_id LIKE ${`${prefix}%`}
          AND NOT EXISTS (
            SELECT 1 FROM "DailyTransactionCounter" AS c WHERE c."date_key" = ${dateKey}
          )
      ), 0) + 1,
      CURRENT_TIMESTAMP
    )
    ON CONFLICT ("date_key") DO UPDATE
      SET "last_value" = "DailyTransactionCounter"."last_value" + 1,
          "updated_at" = CURRENT_TIMESTAMP
    RETURNING "last_value"
  `

  return `${prefix}${String(counter.last_value).padStart(4, '0')}`
}

module.exports = generateTransactionId
