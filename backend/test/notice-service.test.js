import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { Notice } from '../src/models.js'
import {
  countUnreadNotices, listNotices, markAllNoticesRead, markNoticeRead,
} from '../src/noticeService.js'

const objectId = () => new mongoose.Types.ObjectId()
const idOf = value => String(value?._id ?? value)

function query(value) {
  return {
    sort() { return this },
    lean() { return this },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject) },
  }
}

test('notice listing, unread counts, and read operations persist per recipient', async () => {
  const recipient = objectId()
  const otherRecipient = objectId()
  const notices = [
    { _id: objectId(), recipient, createdAt: new Date('2027-01-01T00:00:00Z'), eventCode: 'EV1', action: 'Entry confirmed', team: null, entry: objectId(), reason: '', read: false },
    { _id: objectId(), recipient, createdAt: new Date('2027-01-02T00:00:00Z'), eventCode: 'EV2', action: 'Entry withdrawn', team: objectId(), entry: null, reason: 'Schedule conflict', read: false },
    { _id: objectId(), recipient, createdAt: new Date('2027-01-03T00:00:00Z'), eventCode: 'EV3', action: 'Team invitation received', team: objectId(), entry: null, reason: '', read: true },
    { _id: objectId(), recipient: otherRecipient, createdAt: new Date('2027-01-04T00:00:00Z'), eventCode: 'EV4', action: 'Entry confirmed', team: null, entry: objectId(), reason: '', read: false },
  ]
  const originals = {
    find: Notice.find,
    countDocuments: Notice.countDocuments,
    findOneAndUpdate: Notice.findOneAndUpdate,
    updateMany: Notice.updateMany,
  }
  Notice.find = filter => query(notices.filter(notice => idOf(notice.recipient) === idOf(filter.recipient)))
  Notice.countDocuments = filter => query(notices.filter(notice =>
    idOf(notice.recipient) === idOf(filter.recipient) && notice.read === filter.read).length)
  Notice.findOneAndUpdate = async (filter, update) => {
    const notice = notices.find(item =>
      idOf(item._id) === idOf(filter._id) && idOf(item.recipient) === idOf(filter.recipient))
    if (!notice) return null
    Object.assign(notice, update.$set)
    return notice
  }
  Notice.updateMany = async (filter, update) => {
    let modifiedCount = 0
    for (const notice of notices) {
      if (idOf(notice.recipient) === idOf(filter.recipient) && notice.read === filter.read) {
        Object.assign(notice, update.$set)
        modifiedCount += 1
      }
    }
    return { modifiedCount }
  }

  try {
    const listed = await listNotices(recipient)
    assert.equal(listed.length, 3)
    assert.equal(listed[1].reason, 'Schedule conflict')
    assert.equal(listed[0].teamId, null)
    assert.equal(listed[0].entryId, String(notices[0].entry))
    assert.equal(await countUnreadNotices(recipient), 2)

    await markNoticeRead(notices[0]._id, recipient)
    assert.equal(await countUnreadNotices(recipient), 1)
    assert.equal(notices[0].read, true)
    await assert.rejects(markNoticeRead(notices[3]._id, recipient), error => error.status === 404)

    assert.equal(await markAllNoticesRead(recipient), 1)
    assert.equal(await countUnreadNotices(recipient), 0)
    assert.equal(notices[3].read, false)
  } finally {
    Notice.find = originals.find
    Notice.countDocuments = originals.countDocuments
    Notice.findOneAndUpdate = originals.findOneAndUpdate
    Notice.updateMany = originals.updateMany
  }
})
