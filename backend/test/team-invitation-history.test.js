import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { Event, Invitation, Team, User } from '../src/models.js'
import { listParticipantInvitations } from '../src/teamService.js'

const objectId = () => new mongoose.Types.ObjectId()
const idOf = value => String(value?._id ?? value)

function query(value) {
  return {
    sort() { return this },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject) },
  }
}

test('invitation history separates received and sent records with complete participants and outcomes', async () => {
  const participant = { _id: objectId(), name: 'Participant', email: 'participant@example.test' }
  const sender = { _id: objectId(), name: 'Captain', email: 'captain@example.test' }
  const recipient = { _id: objectId(), name: 'Invitee', email: 'invitee@example.test' }
  const teams = [
    { _id: objectId(), name: 'Alpha', competitionCode: 'COMP1', captain: sender._id, acceptedMembers: [sender._id, participant._id] },
    { _id: objectId(), name: 'Beta', competitionCode: 'COMP2', captain: sender._id, acceptedMembers: [sender._id] },
    { _id: objectId(), name: 'Gamma', competitionCode: 'COMP1', captain: participant._id, acceptedMembers: [participant._id] },
    { _id: objectId(), name: 'Delta', competitionCode: 'COMP2', captain: sender._id, acceptedMembers: [sender._id] },
    { _id: objectId(), name: 'Epsilon', competitionCode: 'COMP1', captain: participant._id, acceptedMembers: [participant._id] },
  ]
  const invitations = [
    { _id: objectId(), competition: 'COMP1', team: teams[0]._id, sender: sender._id, recipient: participant._id, createdAt: new Date('2027-01-01T00:00:00Z'), resolvedAt: new Date('2027-01-02T00:00:00Z'), outcome: 'Accepted' },
    { _id: objectId(), competition: 'COMP2', team: teams[1]._id, sender: sender._id, recipient: participant._id, createdAt: new Date('2027-01-03T00:00:00Z'), resolvedAt: null, outcome: 'Pending' },
    { _id: objectId(), competition: 'COMP1', team: teams[2]._id, sender: participant._id, recipient: recipient._id, createdAt: new Date('2027-01-04T00:00:00Z'), resolvedAt: new Date('2027-01-05T00:00:00Z'), outcome: 'Revoked' },
    { _id: objectId(), competition: 'COMP2', team: teams[3]._id, sender: sender._id, recipient: participant._id, createdAt: new Date('2027-01-06T00:00:00Z'), resolvedAt: new Date('2027-01-07T00:00:00Z'), outcome: 'Declined' },
    { _id: objectId(), competition: 'COMP1', team: teams[4]._id, sender: participant._id, recipient: recipient._id, createdAt: new Date('2027-01-08T00:00:00Z'), resolvedAt: new Date('2027-01-09T00:00:00Z'), outcome: 'Expired' },
  ]
  const events = [
    { code: 'COMP1', title: 'Competition One' },
    { code: 'COMP2', title: 'Competition Two' },
  ]
  const users = [participant, sender, recipient]
  const originals = {
    invitationFind: Invitation.find,
    teamFind: Team.find,
    eventFind: Event.find,
    userFind: User.find,
  }
  const inValues = (values, id) => values.some(value => idOf(value) === idOf(id))
  Invitation.find = () => query(invitations)
  Team.find = filter => query(teams.filter(team => filter._id.$in.some(id => idOf(id) === idOf(team._id))))
  Event.find = filter => query(events.filter(event => filter.code.$in.includes(event.code)))
  User.find = filter => query(users.filter(user => inValues(filter._id.$in, user._id)))
  try {
    const result = await listParticipantInvitations(participant._id)
    assert.deepEqual(result.received.map(invitation => invitation.outcome), ['Accepted', 'Pending', 'Declined'])
    assert.deepEqual(result.sent.map(invitation => invitation.outcome), ['Revoked', 'Expired'])
    assert.equal(result.sent[0].outcome, 'Revoked')
    assert.equal(result.received[1].teamName, 'Beta')
    assert.equal(result.received[0].competitionTitle, 'Competition One')
    assert.equal(result.received[0].sender.email, sender.email)
    assert.equal(result.sent[0].recipient.email, recipient.email)
    assert.equal(result.sent[0].canRevoke, true)
    assert.equal(result.received[0].canViewTeam, true)
    assert.equal(result.sent[0].createdAt, invitations[2].createdAt.toISOString())
    assert.equal(result.sent[0].resolvedAt, invitations[2].resolvedAt.toISOString())
  } finally {
    Invitation.find = originals.invitationFind
    Team.find = originals.teamFind
    Event.find = originals.eventFind
    User.find = originals.userFind
  }
})
