require('dotenv').config()
const { PrismaClient } = require('@prisma/client')

async function main() {
  const prisma = new PrismaClient()
  try {
    const count = await prisma.user.count({ where: { archived_at: null } })
    process.stdout.write(JSON.stringify({ ok: true, activeCount: count }) + '\n')
  } catch (error) {
    process.stdout.write(JSON.stringify({
      ok: false,
      name: error.name,
      code: error.code,
      message: error.message,
    }) + '\n')
    process.exitCode = 1
  } finally {
    await prisma.$disconnect()
  }
}

main()
