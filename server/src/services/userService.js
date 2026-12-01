const bcrypt = require('bcrypt')
const prisma = require('../utils/prismaClient')
const { NotFoundError, ConflictError, ValidationError, ForbiddenError } = require('../utils/errors')

const BCRYPT_COST = 12

// Never return password hashes
const USER_FIELDS = {
  id: true,
  username: true,
  email: true,
  full_name: true,
  role: true,
  is_active: true,
  archived_at: true,
  created_at: true,
}

async function findUserOrThrow(id) {
  const user = await prisma.user.findUnique({ where: { id } })
  if (!user || user.archived_at) throw new NotFoundError('User not found')
  return user
}

/** List active or archived staff, oldest first, with is_locked derived from locked_until. */
async function listUsers({ archived = false } = {}) {
  const users = await prisma.user.findMany({
    where: {
      role: { not: 'SUPERADMIN' },
      archived_at: archived ? { not: null } : null,
    },
    select: { ...USER_FIELDS, locked_until: true },
    orderBy: { created_at: 'asc' },
  })
  const now = new Date()
  return users.map((u) => ({
    ...u,
    is_locked: u.locked_until ? new Date(u.locked_until) > now : false,
  }))
}

async function createUser({ username, email, password, full_name, role }) {
  if (!['ADMIN', 'MANAGER', 'CASHIER'].includes(role)) {
    throw new ValidationError('Only staff roles can be created here')
  }
  const normalizedUsername = username.trim()
  const normalizedEmail = email.trim().toLowerCase()
  const existing = await prisma.user.findFirst({
    where: {
      OR: [
        { username: { equals: normalizedUsername, mode: 'insensitive' } },
        { email: { equals: normalizedEmail, mode: 'insensitive' } },
      ],
    },
  })
  if (existing) throw new ConflictError('Username or email already exists')
  const password_hash = await bcrypt.hash(password, BCRYPT_COST)
  return prisma.user.create({
    data: {
      username: normalizedUsername,
      email: normalizedEmail,
      password_hash,
      full_name,
      role,
    },
    select: USER_FIELDS,
  })
}

/** Update staff details. Only Superadmins may change login/access details. */
async function updateUser(id, { username, role, is_active, full_name, email }, actorRole) {
  const existing = await findUserOrThrow(id)
  if (existing.role === 'SUPERADMIN') {
    throw new ValidationError('Use the owner account controls to update the Superadmin account')
  }
  if (actorRole === 'ADMIN' && (username !== undefined || role !== undefined || email !== undefined || is_active !== undefined)) {
    throw new ForbiddenError('Only the Superadmin can change a staff member’s username, role, email, or account status')
  }
  const normalizedUsername = username?.trim()
  if (normalizedUsername !== undefined) {
    if (!normalizedUsername) throw new ValidationError('Username is required')
    const duplicate = await prisma.user.findFirst({
      where: {
        id: { not: id },
        username: { equals: normalizedUsername, mode: 'insensitive' },
      },
      select: { id: true },
    })
    if (duplicate) throw new ConflictError('Username already exists')
  }
  if (role !== undefined && !['ADMIN', 'MANAGER', 'CASHIER'].includes(role)) {
    throw new ValidationError('Only staff roles can be assigned here')
  }
  return prisma.user.update({
    where: { id },
    data: {
      ...(normalizedUsername !== undefined && { username: normalizedUsername }),
      ...(role !== undefined && { role }),
      ...(is_active !== undefined && { is_active }),
      ...(full_name && { full_name }),
      ...(email && { email }),
    },
    select: USER_FIELDS,
  })
}

/** Set a new password; also unlocks the account. */
async function resetPassword(id, password) {
  const user = await findUserOrThrow(id)
  if (user.role === 'SUPERADMIN') {
    throw new ValidationError('Use the owner account controls to update the Superadmin password')
  }
  const password_hash = await bcrypt.hash(password, BCRYPT_COST)
  await prisma.user.update({
    where: { id },
    data: { password_hash, token_version: { increment: 1 }, failed_login_attempts: 0, locked_until: null },
  })
}

async function unlockUser(id) {
  const user = await findUserOrThrow(id)
  if (user.role === 'SUPERADMIN') throw new ValidationError('The owner account cannot be unlocked here')
  await prisma.user.update({ where: { id }, data: { failed_login_attempts: 0, locked_until: null } })
}

/** Archive a staff account while keeping its transaction and audit history linked. */
async function archiveUser(id, currentUserId) {
  if (id === currentUserId) {
    throw new ValidationError('Cannot archive your own account')
  }
  const user = await findUserOrThrow(id)
  if (user.role === 'SUPERADMIN') throw new ValidationError('The owner account cannot be archived here')

  if (user.archived_at) throw new ValidationError('This account is already archived')

  return prisma.user.update({
    where: { id },
    data: {
      archived_at: new Date(),
      archived_was_active: user.is_active,
      is_active: false,
      token_version: { increment: 1 },
    },
    select: USER_FIELDS,
  })
}

async function restoreUser(id) {
  const user = await prisma.user.findUnique({ where: { id } })
  if (!user || !user.archived_at) throw new NotFoundError('Archived user not found')
  if (user.role === 'SUPERADMIN') throw new ValidationError('The owner account cannot be restored here')

  return prisma.user.update({
    where: { id },
    data: {
      archived_at: null,
      is_active: user.archived_was_active ?? false,
      archived_was_active: null,
      token_version: { increment: 1 },
    },
    select: USER_FIELDS,
  })
}

module.exports = { listUsers, createUser, updateUser, resetPassword, unlockUser, archiveUser, restoreUser }
