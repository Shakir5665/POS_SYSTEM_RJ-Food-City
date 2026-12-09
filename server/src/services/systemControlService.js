const prisma = require('../utils/prismaClient')
const { SystemAccessPausedError, NotFoundError } = require('../utils/errors')

const GLOBAL_CONTROL_ID = 'global'

async function getStatus() {
  const control = await prisma.systemControl.findUnique({
    where: { id: GLOBAL_CONTROL_ID },
    select: {
      access_enabled: true,
      access_block_message: true,
      owner_user_id: true,
      updated_by_user_id: true,
      updated_at: true,
      updated_by: { select: { username: true, full_name: true } },
    },
  })

  if (!control) throw new NotFoundError('System control settings are not initialized')

  return {
    access_enabled: control.access_enabled,
    access_block_message: control.access_block_message,
    owner_user_id: control.owner_user_id,
    updated_by_user_id: control.updated_by_user_id,
    updated_by: control.updated_by,
    updated_at: control.updated_at,
  }
}

async function assertAccessEnabled(user, preloadedState) {
  if (user?.role === 'SUPERADMIN') return

  const state = preloadedState === undefined
    ? await prisma.systemControl.findUnique({
        where: { id: GLOBAL_CONTROL_ID },
        select: { access_enabled: true, access_block_message: true },
      })
    : preloadedState

  if (!state) throw new NotFoundError('System control settings are not initialized')
  if (!state.access_enabled) throw new SystemAccessPausedError(state.access_block_message)
}

async function setAccessEnabled(accessEnabled, actor, ipAddress, userAgent, blockedMessage) {
  await prisma.$transaction(async (tx) => {
    const current = await tx.systemControl.findUnique({ where: { id: GLOBAL_CONTROL_ID } })
    if (!current) throw new NotFoundError('System control settings are not initialized')

    const accessChanged = current.access_enabled !== accessEnabled
    const nextMessage = blockedMessage === undefined
      ? current.access_block_message
      : String(blockedMessage || '').trim()
    const messageChanged = current.access_block_message !== nextMessage
    if (!accessChanged && !messageChanged) return current

    await tx.systemControl.update({
      where: { id: GLOBAL_CONTROL_ID },
      data: {
        access_enabled: accessEnabled,
        access_block_message: nextMessage,
        updated_by_user_id: actor.id,
      },
    })

    await tx.authLog.create({
      data: {
        user_id: actor.id,
        event_type: accessChanged
          ? (accessEnabled ? 'SYSTEM_ACCESS_RESTORED' : 'SYSTEM_ACCESS_PAUSED')
          : 'SYSTEM_ACCESS_MESSAGE_UPDATED',
        ip_address: ipAddress || null,
        user_agent: userAgent || null,
        details: accessChanged
          ? (accessEnabled ? 'System access restored' : 'System access paused')
          : 'System access block message updated',
      },
    })
  })

  return getStatus()
}

async function assignOwner(tx, ownerId) {
  const result = await tx.systemControl.updateMany({
    where: { id: GLOBAL_CONTROL_ID, owner_user_id: null },
    data: { owner_user_id: ownerId },
  })
  return result.count === 1
}

module.exports = {
  GLOBAL_CONTROL_ID,
  getStatus,
  assertAccessEnabled,
  setAccessEnabled,
  assignOwner,
}
