#!/usr/bin/env node
/**
 * Phase 2 — Migration User Initialization Script
 *
 * Idempotently creates the dedicated inactive migration user.
 *
 * Usage:
 *   node server/scripts/migration/seed-phase2.js
 */
'use strict'

const path = require('path')
const bcrypt = require('bcrypt')

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') })
const prisma = require('../../src/utils/prismaClient')

const BCRYPT_COST = 12

async function main() {
  console.log('\n=== NexTill Phase 2 — Migration User Initialization ===\n')

  // Seed or find System Migration User (DEC-011 Option A)
  console.log('\nChecking System Migration User...')
  let migrationUser = await prisma.user.findUnique({
    where: { username: 'migration_import' },
  })

  if (!migrationUser) {
    // Generate an unguessable locked password hash
    const lockedPasswordHash = await bcrypt.hash(`locked-${Date.now()}-${Math.random()}`, BCRYPT_COST)
    migrationUser = await prisma.user.create({
      data: {
        username: 'migration_import',
        email: 'migration_import@system.internal',
        password_hash: lockedPasswordHash,
        full_name: 'Legacy Migration System',
        role: 'ADMIN',
        is_active: false, // Inactive so it cannot be used for interactive login
      },
    })
    console.log(`   ✓ Created migration system user: "${migrationUser.username}" (${migrationUser.id})`)
  } else {
    console.log(`   ✓ Found existing migration system user: "${migrationUser.username}" (${migrationUser.id})`)
  }

  console.log('\n✓ Phase 2 migration user initialization completed successfully.\n')
}

main()
  .catch((err) => {
    console.error('Error during Phase 2 initialization:', err)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
