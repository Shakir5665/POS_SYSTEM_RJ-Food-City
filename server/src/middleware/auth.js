const jwt = require('jsonwebtoken')
const prisma = require('../utils/prismaClient')
const { UnauthorizedError, ForbiddenError } = require('../utils/errors')
const { assertAccessEnabled, GLOBAL_CONTROL_ID } = require('../services/systemControlService')

async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers['authorization']
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedError('No token provided')
    }

    const token = authHeader.split(' ')[1]
    const payload = jwt.verify(token, process.env.JWT_ACCESS_SECRET)

    // Read identity, token revocation state, and global access state in one
    // round trip. This stays uncached so user deactivation, token revocation,
    // and a system access pause take effect on the next request.
    const [authState] = await prisma.$queryRaw`
      SELECT
        u."id",
        u."username",
        u."email",
        u."full_name",
        u."role",
        u."is_active",
        u."token_version",
        sc."id" IS NOT NULL AS "system_control_found",
        sc."access_enabled",
        sc."access_block_message"
      FROM "User" AS u
      LEFT JOIN "SystemControl" AS sc ON sc."id" = ${GLOBAL_CONTROL_ID}
      WHERE u."id" = ${payload.userId}
      LIMIT 1
    `

    const user = authState && {
      id: authState.id,
      username: authState.username,
      email: authState.email,
      full_name: authState.full_name,
      role: authState.role,
      is_active: authState.is_active,
      token_version: authState.token_version,
    }

    if (!user || !user.is_active) {
      throw new UnauthorizedError('User not found or inactive')
    }

    const tokenVersion = Number.isInteger(payload.tokenVersion) ? payload.tokenVersion : 0
    if (user.token_version !== tokenVersion) {
      throw new UnauthorizedError('Session is no longer valid')
    }

    const systemControlState = authState.system_control_found
      ? {
          access_enabled: authState.access_enabled,
          access_block_message: authState.access_block_message,
        }
      : null
    await assertAccessEnabled(user, systemControlState)

    req.user = user
    next()
  } catch (err) {
    next(err)
  }
}

function authorize(roles) {
  const allowed = Array.isArray(roles) ? roles : [roles]
  return (req, res, next) => {
    if (!req.user) {
      return next(new UnauthorizedError('Not authenticated'))
    }
    if (req.user.role !== 'SUPERADMIN' && !allowed.includes(req.user.role)) {
      return next(new ForbiddenError('Insufficient permissions'))
    }
    next()
  }
}

module.exports = { authenticate, authorize }
