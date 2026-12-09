const fs = require('fs/promises')
const path = require('path')
const sharp = require('sharp')

const productUploadDirectory = path.resolve(__dirname, '..', '..', 'uploads', 'products')
const thumbnailDirectory = path.join(productUploadDirectory, 'thumbnails')
const LOCAL_PRODUCT_UPLOAD_PREFIX = '/uploads/products/'

async function createProductImageThumbnail(sourcePath, sourceFilename) {
  const thumbnailFilename = `${path.parse(sourceFilename).name}.webp`
  const outputPath = path.join(thumbnailDirectory, thumbnailFilename)

  try {
    await fs.mkdir(thumbnailDirectory, { recursive: true })
    await sharp(sourcePath)
      .rotate()
      .resize({ width: 320, height: 320, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 78, effort: 3 })
      .toFile(outputPath)

    return `/uploads/products/thumbnails/${thumbnailFilename}`
  } catch {
    await fs.rm(outputPath, { force: true }).catch(() => {})
    return null
  }
}

/**
 * Resolves a stored `/uploads/products/<filename>` URL to a safe local filesystem
 * path inside `uploads/products`. Returns null for remote URLs, thumbnails, or
 * path-traversal attempts.
 */
function resolveLocalProductImagePath(imageUrl) {
  if (typeof imageUrl !== 'string') return null
  const normalizedUrl = imageUrl.trim().split('?')[0].split('#')[0]
  if (!normalizedUrl.startsWith(LOCAL_PRODUCT_UPLOAD_PREFIX)) return null

  const relativeName = normalizedUrl.slice(LOCAL_PRODUCT_UPLOAD_PREFIX.length)
  if (!relativeName || relativeName.includes('/') || relativeName.includes('\\')) return null

  const resolvedPath = path.resolve(productUploadDirectory, relativeName)
  if (!resolvedPath.startsWith(productUploadDirectory + path.sep)) return null

  return {
    sourcePath: resolvedPath,
    filename: relativeName,
  }
}

/**
 * Safely backfills WebP thumbnails for existing products that have a local
 * `image_url` and no `thumbnail_url` (or all local images when `force` is true).
 * Defaults to `dryRun: true` so no files or database rows are mutated unless
 * explicitly executed.
 */
async function backfillProductThumbnails({
  prisma,
  dryRun = true,
  batchSize = 50,
  limit = null,
  force = false,
  logger = console,
} = {}) {
  if (!prisma?.product) {
    throw new Error('Prisma client with product model is required for thumbnail backfill.')
  }

  const safeBatchSize = Math.max(1, Math.min(200, Number.parseInt(batchSize, 10) || 50))
  const maxRecords = limit != null ? Math.max(1, Number.parseInt(limit, 10) || 0) : null

  const summary = {
    dryRun: Boolean(dryRun),
    scanned: 0,
    eligible: 0,
    updated: 0,
    reusedExistingFile: 0,
    skippedRemote: 0,
    skippedMissingSource: 0,
    skippedConcurrentChange: 0,
    failed: 0,
    errors: [],
  }

  let cursorId = null
  while (maxRecords == null || summary.scanned < maxRecords) {
    const remaining = maxRecords == null ? safeBatchSize : Math.min(safeBatchSize, maxRecords - summary.scanned)
    const where = {
      image_url: { not: null },
      ...(force ? {} : { thumbnail_url: null }),
    }
    const batch = await prisma.product.findMany({
      where,
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      take: remaining,
      orderBy: { id: 'asc' },
      select: {
        id: true,
        sku: true,
        image_url: true,
        thumbnail_url: true,
      },
    })

    if (!batch.length) break
    cursorId = batch[batch.length - 1].id

    for (const product of batch) {
      summary.scanned++
      const resolved = resolveLocalProductImagePath(product.image_url)
      if (!resolved) {
        summary.skippedRemote++
        continue
      }

      try {
        await fs.access(resolved.sourcePath)
      } catch {
        summary.skippedMissingSource++
        continue
      }

      summary.eligible++
      const thumbnailFilename = `${path.parse(resolved.filename).name}.webp`
      const expectedThumbPath = path.join(thumbnailDirectory, thumbnailFilename)
      const expectedThumbUrl = `/uploads/products/thumbnails/${thumbnailFilename}`

      if (dryRun) {
        continue
      }

      try {
        let thumbnailUrl = null
        let reused = false
        if (!force) {
          try {
            const stat = await fs.stat(expectedThumbPath)
            if (stat.size > 0) {
              thumbnailUrl = expectedThumbUrl
              reused = true
            }
          } catch {
            // Thumbnail does not exist yet; generate it below.
          }
        }

        if (!thumbnailUrl) {
          thumbnailUrl = await createProductImageThumbnail(resolved.sourcePath, resolved.filename)
        }

        if (!thumbnailUrl) {
          summary.failed++
          summary.errors.push({ id: product.id, sku: product.sku, reason: 'Thumbnail conversion returned null' })
          continue
        }

        // Guard against concurrent image replacement during backfill.
        const updated = await prisma.product.updateMany({
          where: {
            id: product.id,
            image_url: product.image_url,
            ...(force ? {} : { thumbnail_url: null }),
          },
          data: { thumbnail_url: thumbnailUrl },
        })

        if (updated.count === 0) {
          summary.skippedConcurrentChange++
        } else {
          summary.updated++
          if (reused) summary.reusedExistingFile++
        }
      } catch (err) {
        summary.failed++
        summary.errors.push({ id: product.id, sku: product.sku, reason: err.message })
        logger?.warn?.(`Thumbnail backfill failed for product ${product.id}: ${err.message}`)
      }
    }

    if (batch.length < remaining) break
  }

  return summary
}

module.exports = {
  createProductImageThumbnail,
  resolveLocalProductImagePath,
  backfillProductThumbnails,
}
