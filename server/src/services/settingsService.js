const prisma = require('../utils/prismaClient')

const PRODUCT_IMAGE_URL_KEY = 'unified_product_image_url'
const PRODUCT_IMAGE_ID_KEY = 'unified_product_image_public_id'
const PRODUCT_IMAGE_CLEANUP_PREFIX = 'unified_product_image_cleanup:'

// Public defaults for keys that haven't been saved yet.
const DEFAULT_SETTINGS = {
  store_name: 'My POS Store',
  store_name_color: '#1e40af',
  store_address: '',
  store_phone: '',
  tax_rate: '0',
  card_payment_fee_percent: '0',
  loyalty_points_rate: '10',
  currency_symbol: 'LKR',
  receipt_footer: 'Thank you for your business!',
  logo_url: '',
  [PRODUCT_IMAGE_URL_KEY]: '',
}

let settingsCache = null
let cacheTimestamp = 0
const CACHE_TTL_MS = process.env.NODE_ENV === 'test' ? 0 : 60 * 1000

function invalidateCache() {
  settingsCache = null
  cacheTimestamp = 0
}

/** All settings as { key: value }, with defaults for keys not saved yet. */
async function getAllSettings() {
  const now = Date.now()
  if (settingsCache && (now - cacheTimestamp < CACHE_TTL_MS)) {
    return { ...settingsCache }
  }

  const rows = await prisma.settings.findMany()
  const settings = { ...DEFAULT_SETTINGS }
  for (const { key, value } of rows) {
    if (key !== PRODUCT_IMAGE_ID_KEY && !key.startsWith(PRODUCT_IMAGE_CLEANUP_PREFIX)) {
      settings[key] = value
    }
  }
  settingsCache = settings
  cacheTimestamp = now
  return { ...settings }
}

/** Get a single setting value, parsed as number if numeric, or defaultValue. */
async function getSettingValue(key, defaultValue) {
  const settings = await getAllSettings()
  if (settings[key] !== undefined) {
    const val = parseFloat(settings[key])
    return isNaN(val) ? settings[key] : val
  }
  return defaultValue !== undefined ? defaultValue : DEFAULT_SETTINGS[key]
}

/** Save the known keys from `values` (as strings) and return all settings. Unknown keys are ignored. */
async function updateSettings(values) {
  const allowed = Object.keys(DEFAULT_SETTINGS)
  const updates = Object.entries(values).filter(([k]) => allowed.includes(k) && k !== PRODUCT_IMAGE_URL_KEY)
  await Promise.all(
    updates.map(([key, value]) =>
      prisma.settings.upsert({
        where: { key },
        update: { value: String(value) },
        create: { key, value: String(value) },
      })
    )
  )
  invalidateCache()
  return getAllSettings()
}

async function saveUnifiedProductImage(url, publicId) {
  await prisma.$transaction(async (tx) => {
    // Serialize replacements across server instances before reading the previous ID.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(168364114, 1)`
    const previous = await tx.settings.findUnique({ where: { key: PRODUCT_IMAGE_ID_KEY } })
    for (const [key, value] of [[PRODUCT_IMAGE_URL_KEY, url], [PRODUCT_IMAGE_ID_KEY, publicId]]) {
      await tx.settings.upsert({ where: { key }, update: { value }, create: { key, value } })
    }
    if (previous?.value && previous.value !== publicId) {
      await tx.settings.create({
        data: { key: PRODUCT_IMAGE_CLEANUP_PREFIX + previous.value, value: previous.value },
      })
    }
  })
  invalidateCache()
}

async function getUnifiedProductImageId() {
  const row = await prisma.settings.findUnique({ where: { key: PRODUCT_IMAGE_ID_KEY } })
  return row?.value
}

module.exports = {
  DEFAULT_SETTINGS,
  getAllSettings,
  getSettingValue,
  updateSettings,
  saveUnifiedProductImage,
  getUnifiedProductImageId,
  PRODUCT_IMAGE_CLEANUP_PREFIX,
  invalidateCache,
}
