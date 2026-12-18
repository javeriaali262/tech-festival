import { Notice } from './models.js'

export async function createNotices({
  recipients, eventCode, action, team = null, entry = null, reason = '', createdAt, session,
}) {
  if (!Array.isArray(recipients)) throw new TypeError('Notice recipients must be an array.')
  if (!session || typeof session.inTransaction !== 'function' || !session.inTransaction()) {
    throw new TypeError('Notices must be created inside a transaction.')
  }
  if (Boolean(team) === Boolean(entry)) {
    throw new TypeError('A notice batch must reference exactly one team or entry.')
  }

  const uniqueRecipients = new Map()
  for (const recipient of recipients) {
    const id = recipient?._id ?? recipient
    if (!id) throw new TypeError('Each notice recipient must have an id.')
    uniqueRecipients.set(String(id), id)
  }
  if (!uniqueRecipients.size) return []

  const notices = [...uniqueRecipients.values()].map(recipient => ({
    recipient,
    createdAt,
    eventCode,
    action,
    reason,
    team,
    entry,
  }))
  return Notice.insertMany(notices, { session })
}
