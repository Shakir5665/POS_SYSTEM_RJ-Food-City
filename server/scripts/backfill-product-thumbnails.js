#!/usr/bin/env node
/**
 * NexTill POS — Safe Product Image Thumbnail Backfill CLI
 *
 * Defaults to dry-run mode (no filesystem or database writes).
 *
 * Usage:
 *   node server/scripts/backfill-product-thumbnails.js --dry-run
 *   node server/scripts/backfill-product-thumbnails.js --execute
 *   node server/scripts/backfill-product-thumbnails.js --execute --batch-size=50 --limit=500
 *   node server/scripts/backfill-product-thumbnails.js --execute --force
 */
'use strict'

const path = require('path')
require('dotenv').config({ path: path.join(__dirname, '..', '.env') })

const prisma = require('../src/utils/prismaClient')
const { backfillProductThumbnails } = require('../src/utils/productImageThumbnail')

function parseNumericArg(args, name, fallback) {
  const prefix = `--${name}=`
  const match = args.find((arg) => arg.startsWith(prefix))
  if (!match) return fallback
  const parsed = Number.parseInt(match.slice(prefix.length), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

async function main() {
  const args = process.argv.slice(2)
  const execute = args.includes('--execute')
  const dryRun = !execute || args.includes('--dry-run')
  const force = args.includes('--force')
  const batchSize = parseNumericArg(args, 'batch-size', 50)
  const limit = parseNumericArg(args, 'limit', null)

  console.log('\n=============================================================')
  console.log('     NexTill POS — Product Image Thumbnail Backfill CLI      ')
  console.log('=============================================================')
  console.log(`Mode:       ${dryRun ? 'DRY-RUN (no writes)' : 'EXECUTE (writing WebP thumbnails + DB)'}`)
  console.log(`Batch size: ${batchSize}`)
  console.log(`Limit:      ${limit ?? 'none'}`)
  console.log(`Force:      ${force}\n`)

  const summary = await backfillProductThumbnails({
    prisma,
    dryRun,
    batchSize,
    limit,
    force,
    logger: console,
  })

  console.log('Backfill summary:')
  console.log(JSON.stringify(summary, null, 2))
}

main()
  .catch((err) => {
    console.error('Thumbnail backfill failed:', err)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => {})
  })
