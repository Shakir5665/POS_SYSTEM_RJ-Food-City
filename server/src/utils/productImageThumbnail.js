const fs = require('fs/promises')
const path = require('path')
const sharp = require('sharp')

const thumbnailDirectory = path.join(__dirname, '..', '..', 'uploads', 'products', 'thumbnails')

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

module.exports = { createProductImageThumbnail }
