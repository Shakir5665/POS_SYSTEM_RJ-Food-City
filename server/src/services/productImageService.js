const { randomUUID } = require('crypto')
const prisma = require('../utils/prismaClient')
const { logger } = require('../middleware/logger')
const { cloudinary, uploadToCloudinary, deleteFromCloudinary } = require('../utils/cloudinary')
const { AppError } = require('../utils/errors')
const {
  saveUnifiedProductImage,
  getUnifiedProductImageId,
  PRODUCT_IMAGE_CLEANUP_PREFIX,
} = require('./settingsService')

function isCloudinaryConfigured() {
  const { cloud_name, api_key, api_secret } = cloudinary.config()
  return Boolean(cloud_name && api_key && api_secret)
}

async function replaceUnifiedProductImage(buffer) {
  if (!isCloudinaryConfigured()) {
    throw new AppError('Cloudinary is not configured for image uploads', 503, 'CLOUDINARY_UNAVAILABLE')
  }

  let image
  try {
    image = await uploadToCloudinary(buffer, {
      folder: 'nextill/product-images',
      public_id: `unified_product_${randomUUID()}`,
      allowed_formats: ['jpg', 'png', 'webp'],
      overwrite: false,
    })
  } catch (err) {
    logger.warn(`Unified product image upload failed: ${err.message}`)
    if (err.http_code === 400) {
      throw new AppError('Choose a valid JPEG, PNG, or WebP image.', 400, 'INVALID_IMAGE')
    }
    throw new AppError('Cloudinary could not upload the image. Please try again.', 502, 'IMAGE_UPLOAD_FAILED')
  }

  try {
    await saveUnifiedProductImage(image.secure_url, image.public_id)
  } catch (err) {
    // Confirm the upload is unused in case the transaction committed before losing its response.
    try {
      if (await getUnifiedProductImageId() !== image.public_id) {
        await prisma.settings.upsert({
          where: { key: PRODUCT_IMAGE_CLEANUP_PREFIX + image.public_id },
          update: {},
          create: { key: PRODUCT_IMAGE_CLEANUP_PREFIX + image.public_id, value: image.public_id },
        })
      }
    } catch (cleanupError) {
      logger.warn(`Could not queue unified product image ${image.public_id} for cleanup: ${cleanupError.message}`)
    }
    retryProductImageCleanup()
    throw err
  }

  retryProductImageCleanup()
  return image.secure_url
}

function deletionSucceeded(result) {
  return ['ok', 'not found'].includes(result?.result)
}

let cleanupInProgress

function retryProductImageCleanup() {
  if (!isCloudinaryConfigured()) return
  if (cleanupInProgress) return cleanupInProgress

  cleanupInProgress = (async () => {
    const pending = await prisma.settings.findMany({
      where: { key: { startsWith: PRODUCT_IMAGE_CLEANUP_PREFIX } },
    })
    for (const { key, value } of pending) {
      const result = await deleteFromCloudinary(value)
      if (deletionSucceeded(result)) {
        await prisma.settings.deleteMany({ where: { key } })
      } else {
        logger.warn(`Cloudinary cleanup pending for unified product image ${value}`)
      }
    }
  })().catch((err) => {
    logger.warn(`Could not process unified product image cleanup: ${err.message}`)
  }).finally(() => {
    cleanupInProgress = null
  })
  return cleanupInProgress
}

module.exports = { replaceUnifiedProductImage, retryProductImageCleanup }
