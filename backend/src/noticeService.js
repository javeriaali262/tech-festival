import mongoose from 'mongoose'
import { Notice } from './models.js'

function noticeError(status, message) {
  const error = new Error(message)
  error.status = status
  return error
}

function serializeNotice(notice) {
  return {
    id: String(notice._id),
    createdAt: new Date(notice.createdAt).toISOString(),
    eventCode: notice.eventCode,
    action: notice.action,
    reason: notice.reason,
    teamId: notice.team ? String(notice.team._id ?? notice.team) : null,
    entryId: notice.entry ? String(notice.entry._id ?? notice.entry) : null,
    read: notice.read,
  }
}

export async function listNotices(recipientId) {
  const notices = await Notice.find({ recipient: recipientId })
    .sort({ createdAt: -1, _id: -1 })
    .lean()
  return notices.map(serializeNotice)
}

export async function countUnreadNotices(recipientId) {
  return Notice.countDocuments({ recipient: recipientId, read: false })
}

export async function markNoticeRead(noticeId, recipientId) {
  if (!mongoose.isValidObjectId(noticeId)) throw noticeError(400, 'Notice id is invalid.')
  const notice = await Notice.findOneAndUpdate(
    { _id: noticeId, recipient: recipientId },
    { $set: { read: true } },
    { new: true, runValidators: true },
  )
  if (!notice) throw noticeError(404, 'Notice not found.')
  return serializeNotice(notice)
}

export async function markAllNoticesRead(recipientId) {
  const result = await Notice.updateMany(
    { recipient: recipientId, read: false },
    { $set: { read: true } },
  )
  return result.modifiedCount
}
