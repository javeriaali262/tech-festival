import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import {
  Event, Festival, Invitation, Notice, RegistrationSerialization, Team, User,
} from '../src/models.js'
import {
  createTeam, getTeamView, inviteToTeam, leaveTeam, respondToInvitation,
  revokeInvitation, transferCaptaincy,
} from '../src/teamService.js'

const clock = new Date('2027-01-07T05:00:00.000Z')
const objectId = () => new mongoose.Types.ObjectId()
const idOf = value => String(value?._id ?? value)

function query(value) {
  return {
    session() { return this },
    sort() { return this },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject) },
  }
}

function matches(document, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = document[key]
    if (expected && typeof expected === 'object' && !mongoose.isValidObjectId(expected)) {
      if (expected.$in) {
        const values = Array.isArray(actual) ? actual : [actual]
        return values.some(value => expected.$in.some(candidate => idOf(value) === idOf(candidate)))
      }
      if (expected.$ne !== undefined) return idOf(actual) !== idOf(expected.$ne)
    }
    if (Array.isArray(actual)) return actual.some(value => idOf(value) === idOf(expected))
    return idOf(actual) === idOf(expected)
  })
}

function makeEvent({ code = 'COMP1', open = true } = {}) {
  return {
    _id: objectId(),
    code,
    title: `Competition ${code}`,
    format: 'Competition',
    published: open,
    opening: new Date(clock.getTime() - 60_000),
    closing: new Date(clock.getTime() + 60_000),
    capacity: 10,
    fee: 100,
  }
}

function makeTeam({ competitionCode = 'COMP1', captain, members = [captain], locked = false } = {}) {
  return new Team({
    _id: objectId(),
    name: 'Team One',
    competitionCode,
    captain,
    acceptedMembers: members,
    locked,
  })
}

function makeInvitation({ team, sender, recipient, outcome = 'Pending', competition = 'COMP1' }) {
  return new Invitation({
    _id: objectId(),
    competition,
    team: team._id,
    sender,
    recipient,
    outcome,
  })
}

async function withTeamMocks({ actor, events, teams = [], invitations = [], users = [] }, action) {
  const originals = {
    eventFindOne: Event.findOne,
    eventFind: Event.find,
    festivalFindById: Festival.findById,
    teamFindOne: Team.findOne,
    teamFindById: Team.findById,
    teamFind: Team.find,
    teamSave: Team.prototype.save,
    userFindOne: User.findOne,
    userFind: User.find,
    invitationFindOne: Invitation.findOne,
    invitationFindById: Invitation.findById,
    invitationFind: Invitation.find,
    invitationSave: Invitation.prototype.save,
    noticeInsertMany: Notice.insertMany,
    serializationUpdateOne: RegistrationSerialization.updateOne,
    serializationFindOneAndUpdate: RegistrationSerialization.findOneAndUpdate,
    startSession: mongoose.startSession,
  }
  const state = { teams: [...teams], invitations: [...invitations] }
  const notices = []
  let sequence = 0
  const session = {
    inTransaction: () => true,
    withTransaction: async callback => callback(),
    endSession: async () => {},
  }

  Event.findOne = filter => query(events.find(event => matches(event, filter)) || null)
  Event.find = filter => query(events.filter(event => matches(event, filter)))
  Festival.findById = () => query({ clock })
  Team.findOne = filter => query(state.teams.find(team => matches(team, filter)) || null)
  Team.findById = teamId => query(state.teams.find(team => idOf(team._id) === idOf(teamId)) || null)
  Team.find = filter => query(state.teams.filter(team => matches(team, filter)))
  Team.prototype.save = async function () {
    await this.validate()
    const index = state.teams.findIndex(team => idOf(team._id) === idOf(this._id))
    if (index === -1) state.teams.push(this)
    else state.teams[index] = this
    return this
  }
  User.findOne = filter => query(users.find(user => matches(user, filter)) || null)
  User.find = filter => query(users.filter(user => matches(user, filter)))
  Invitation.findOne = filter => query(state.invitations.find(invitation => matches(invitation, filter)) || null)
  Invitation.findById = invitationId => query(
    state.invitations.find(invitation => idOf(invitation._id) === idOf(invitationId)) || null,
  )
  Invitation.find = filter => query(state.invitations.filter(invitation => matches(invitation, filter)))
  Invitation.prototype.save = async function () {
    await this.validate()
    const index = state.invitations.findIndex(invitation => idOf(invitation._id) === idOf(this._id))
    if (index === -1) state.invitations.push(this)
    else state.invitations[index] = this
    return this
  }
  Notice.insertMany = async (documents, options) => {
    notices.push({ documents, options })
    return documents
  }
  RegistrationSerialization.updateOne = async () => ({ acknowledged: true })
  RegistrationSerialization.findOneAndUpdate = async () => ({ sequence: ++sequence })
  mongoose.startSession = async () => session

  try {
    return await action({ state, notices, session })
  } finally {
    Event.findOne = originals.eventFindOne
    Event.find = originals.eventFind
    Festival.findById = originals.festivalFindById
    Team.findOne = originals.teamFindOne
    Team.findById = originals.teamFindById
    Team.find = originals.teamFind
    Team.prototype.save = originals.teamSave
    User.findOne = originals.userFindOne
    User.find = originals.userFind
    Invitation.findOne = originals.invitationFindOne
    Invitation.findById = originals.invitationFindById
    Invitation.find = originals.invitationFind
    Invitation.prototype.save = originals.invitationSave
    Notice.insertMany = originals.noticeInsertMany
    RegistrationSerialization.updateOne = originals.serializationUpdateOne
    RegistrationSerialization.findOneAndUpdate = originals.serializationFindOneAndUpdate
    mongoose.startSession = originals.startSession
  }
}

test('participants form one team per competition and may form teams in another competition', async () => {
  const actor = { _id: objectId(), role: 'Participant', name: 'Captain' }
  const sameCompetitionTeam = makeTeam({ captain: actor._id })
  const otherCaptain = objectId()
  const otherCompetitionTeam = makeTeam({ competitionCode: 'COMP2', captain: otherCaptain })
  const pendingInvitation = makeInvitation({
    team: otherCompetitionTeam,
    sender: otherCaptain,
    recipient: actor._id,
    competition: 'COMP2',
  })
  await withTeamMocks({
    actor,
    events: [makeEvent()],
    teams: [sameCompetitionTeam],
  }, async () => {
    await assert.rejects(createTeam({ code: 'COMP1', actor, name: 'Duplicate team' }), error =>
      error.status === 409 && /already belong/.test(error.message))
  })

  await withTeamMocks({
    actor,
    events: [makeEvent({ code: 'COMP2' })],
    teams: [sameCompetitionTeam, otherCompetitionTeam],
    invitations: [pendingInvitation],
  }, async ({ state, notices }) => {
    const result = await createTeam({ code: 'COMP2', actor, name: 'Another team' })
    assert.equal(result.team.competitionCode, 'COMP2')
    assert.equal(result.team.captain.toString(), actor._id.toString())
    assert.equal(result.team.acceptedMembers.length, 1)
    assert.equal(state.teams.length, 3)
    assert.equal(state.invitations[0].outcome, 'Expired')
    assert.equal(notices.length, 0)
  })
})

test('team formation requires a published open Competition', async () => {
  const actor = { _id: objectId(), role: 'Participant' }
  await withTeamMocks({ actor, events: [makeEvent({ open: false })] }, async () => {
    await assert.rejects(createTeam({ code: 'COMP1', actor, name: 'Team' }), error =>
      error.status === 400 && /published Competition is Open/.test(error.message))
  })
})

test('only the captain can invite a registered Participant and invitations reserve no roster place', async () => {
  const captain = { _id: objectId(), role: 'Participant' }
  const other = { _id: objectId(), role: 'Participant' }
  const recipients = Array.from({ length: 4 }, () => objectId())
  const team = makeTeam({ captain: captain._id, members: [captain._id, ...recipients] })
  const invitee = { _id: objectId(), role: 'Participant', email: 'new@example.test', name: 'New Member' }
  const event = makeEvent()

  await withTeamMocks({ actor: other, events: [event], teams: [team], users: [invitee] }, async () => {
    await assert.rejects(inviteToTeam({
      teamId: team._id, actor: other, email: invitee.email,
    }), error => error.status === 403)
  })

  await withTeamMocks({ actor: captain, events: [event], teams: [team], users: [invitee] }, async ({ state, notices }) => {
    const result = await inviteToTeam({
      teamId: team._id, actor: captain, email: ' NEW@example.test ',
    })
    assert.equal(result.invitation.outcome, 'Pending')
    assert.equal(result.invitation.createdAt.getTime(), clock.getTime())
    assert.equal(team.acceptedMembers.length, 5)
    assert.equal(state.invitations.length, 1)
    assert.equal(notices.length, 1)
    assert.equal(notices[0].documents[0].recipient.toString(), invitee._id.toString())
  })
})

test('only a registered Participant may be invited and repeated pending invitations are idempotent', async () => {
  const captain = { _id: objectId(), role: 'Participant' }
  const recipient = { _id: objectId(), role: 'Participant', email: 'member@example.test' }
  const team = makeTeam({ captain: captain._id })
  const invitation = makeInvitation({ team, sender: captain._id, recipient: recipient._id })

  await withTeamMocks({ actor: captain, events: [makeEvent()], teams: [team], users: [] }, async () => {
    await assert.rejects(inviteToTeam({
      teamId: team._id, actor: captain, email: recipient.email,
    }), error => error.status === 404 && /registered Participant/.test(error.message))
  })

  await withTeamMocks({
    actor: captain,
    events: [makeEvent()],
    teams: [team],
    users: [recipient],
    invitations: [invitation],
  }, async ({ state, notices }) => {
    const result = await inviteToTeam({ teamId: team._id, actor: captain, email: recipient.email })
    assert.equal(result.duplicate, true)
    assert.equal(state.invitations.length, 1)
    assert.equal(notices.length, 0)
  })
})

test('only the captain can revoke a pending invitation; revocation notifies the recipient once', async () => {
  const captain = { _id: objectId(), role: 'Participant' }
  const other = { _id: objectId(), role: 'Participant' }
  const recipient = objectId()
  const team = makeTeam({ captain: captain._id })
  const invitation = makeInvitation({ team, sender: captain._id, recipient })

  await withTeamMocks({
    actor: other, events: [makeEvent()], teams: [team], invitations: [invitation],
  }, async () => {
    await assert.rejects(revokeInvitation({ invitationId: invitation._id, actor: other }), error =>
      error.status === 403)
  })

  await withTeamMocks({
    actor: captain, events: [makeEvent()], teams: [team], invitations: [invitation],
  }, async ({ notices }) => {
    const result = await revokeInvitation({ invitationId: invitation._id, actor: captain })
    assert.equal(result.invitation.outcome, 'Revoked')
    assert.equal(notices.length, 1)
    assert.equal(notices[0].documents[0].recipient.toString(), recipient.toString())
  })
})

test('only the recipient can accept or decline an invitation', async () => {
  const captain = { _id: objectId(), role: 'Participant' }
  const recipient = { _id: objectId(), role: 'Participant' }
  const other = { _id: objectId(), role: 'Participant' }
  const team = makeTeam({ captain: captain._id })
  const invitation = makeInvitation({ team, sender: captain._id, recipient: recipient._id })

  await withTeamMocks({
    actor: other, events: [makeEvent()], teams: [team], invitations: [invitation],
  }, async () => {
    await assert.rejects(respondToInvitation({
      invitationId: invitation._id, actor: other, outcome: 'Accepted',
    }), error => error.status === 403)
  })

  await withTeamMocks({
    actor: recipient, events: [makeEvent({ open: false })], teams: [team], invitations: [invitation],
  }, async ({ notices }) => {
    const result = await respondToInvitation({
      invitationId: invitation._id, actor: recipient, outcome: 'Declined',
    })
    assert.equal(result.invitation.outcome, 'Declined')
    assert.equal(notices.length, 1)
  })
})

test('acceptance fails without changing the invitation if the team is full, locked, closed, or the recipient already has a team', async () => {
  const captain = { _id: objectId(), role: 'Participant' }
  const recipient = { _id: objectId(), role: 'Participant' }
  const otherCaptain = objectId()
  const fullMembers = [captain._id, ...Array.from({ length: 4 }, objectId)]
  const cases = [
    { team: makeTeam({ captain: captain._id, members: fullMembers }), events: [makeEvent()], extraTeams: [], status: 409 },
    { team: makeTeam({ captain: captain._id, locked: true }), events: [makeEvent()], extraTeams: [], status: 409 },
    { team: makeTeam({ captain: captain._id }), events: [makeEvent({ open: false })], extraTeams: [], status: 400 },
    {
      team: makeTeam({ captain: captain._id }),
      events: [makeEvent()],
      extraTeams: [makeTeam({ captain: otherCaptain, members: [otherCaptain, recipient._id] })],
      status: 409,
    },
  ]

  for (const { team, events, extraTeams, status } of cases) {
    const invitation = makeInvitation({ team, sender: captain._id, recipient: recipient._id })
    await withTeamMocks({
      actor: recipient,
      events,
      teams: [team, ...extraTeams],
      invitations: [invitation],
    }, async ({ state, notices }) => {
      await assert.rejects(respondToInvitation({
        invitationId: invitation._id, actor: recipient, outcome: 'Accepted',
      }), error => error.status === status)
      assert.equal(state.invitations[0].outcome, 'Pending')
      assert.equal(notices.length, 0)
    })
  }
})

test('accepting an invitation joins the team and expires the recipient’s other invitations', async () => {
  const captain = { _id: objectId(), role: 'Participant' }
  const recipient = { _id: objectId(), role: 'Participant' }
  const otherSender = objectId()
  const team = makeTeam({ captain: captain._id })
  const acceptedInvitation = makeInvitation({ team, sender: captain._id, recipient: recipient._id })
  const otherTeam = makeTeam({ captain: otherSender })
  const otherInvitation = makeInvitation({
    team: otherTeam,
    sender: otherSender,
    recipient: recipient._id,
  })

  await withTeamMocks({
    actor: recipient,
    events: [makeEvent()],
    teams: [team, otherTeam],
    invitations: [acceptedInvitation, otherInvitation],
  }, async ({ state, notices }) => {
    const result = await respondToInvitation({
      invitationId: acceptedInvitation._id,
      actor: recipient,
      outcome: 'Accepted',
    })
    assert.equal(result.invitation.outcome, 'Accepted')
    assert.ok(team.acceptedMembers.some(member => idOf(member) === idOf(recipient._id)))
    assert.equal(state.invitations.find(invitation => idOf(invitation._id) === idOf(otherInvitation._id)).outcome, 'Expired')
    assert.equal(notices.length, 1)
    assert.equal(notices[0].documents[0].recipient.toString(), captain._id.toString())
  })
})

test('members may leave only while the team is unlocked and registration is open', async () => {
  const captain = { _id: objectId(), role: 'Participant' }
  const member = { _id: objectId(), role: 'Participant' }
  const team = makeTeam({ captain: captain._id, members: [captain._id, member._id] })
  await withTeamMocks({
    actor: member, events: [makeEvent()], teams: [team],
  }, async ({ notices }) => {
    await leaveTeam({ teamId: team._id, actor: member })
    assert.equal(team.acceptedMembers.some(item => idOf(item) === idOf(member._id)), false)
    assert.equal(notices.length, 0)
  })

  const locked = makeTeam({ captain: captain._id, members: [captain._id, member._id], locked: true })
  await withTeamMocks({
    actor: member, events: [makeEvent()], teams: [locked],
  }, async () => {
    await assert.rejects(leaveTeam({ teamId: locked._id, actor: member }), error =>
      error.status === 409 && /roster is locked/.test(error.message))
  })

  const closedEvent = makeEvent()
  closedEvent.closing = new Date(clock.getTime() - 1)
  const closedTeam = makeTeam({ captain: captain._id, members: [captain._id, member._id] })
  await withTeamMocks({
    actor: member, events: [closedEvent], teams: [closedTeam],
  }, async () => {
    await assert.rejects(leaveTeam({ teamId: closedTeam._id, actor: member }), error =>
      error.status === 400 && /Competition is Open/.test(error.message))
  })

  await withTeamMocks({
    actor: captain, events: [makeEvent()], teams: [team],
  }, async () => {
    await assert.rejects(leaveTeam({ teamId: team._id, actor: captain }), error =>
      error.status === 400 && /Transfer captaincy/.test(error.message))
  })
})

test('captains transfer leadership only to accepted members before they can leave', async () => {
  const captain = { _id: objectId(), role: 'Participant' }
  const member = { _id: objectId(), role: 'Participant' }
  const team = makeTeam({ captain: captain._id, members: [captain._id, member._id] })

  await withTeamMocks({
    actor: captain, events: [makeEvent()], teams: [team],
  }, async ({ notices }) => {
    await assert.rejects(transferCaptaincy({
      teamId: team._id, actor: captain, captainId: objectId(),
    }), error => error.status === 400)
    await transferCaptaincy({ teamId: team._id, actor: captain, captainId: member._id })
    assert.equal(idOf(team.captain), idOf(member._id))
    assert.equal(team.acceptedMembers.length, 2)
    assert.equal(notices.length, 0)
    await leaveTeam({ teamId: team._id, actor: captain })
    assert.equal(team.acceptedMembers.some(item => idOf(item) === idOf(captain._id)), false)
  })
})

test('team view shows competition, captain, accepted roster, pending invitations, and registration state', async () => {
  const captain = { _id: objectId(), name: 'Captain', email: 'captain@example.test' }
  const member = { _id: objectId(), name: 'Member', email: 'member@example.test' }
  const invitee = { _id: objectId(), name: 'Invitee', email: 'invitee@example.test' }
  const team = makeTeam({ captain: captain._id, members: [captain._id, member._id] })
  const invitation = makeInvitation({ team, sender: captain._id, recipient: invitee._id })
  const event = makeEvent()

  await withTeamMocks({
    actor: member,
    events: [event],
    teams: [team],
    invitations: [invitation],
    users: [captain, member, invitee],
  }, async () => {
    const view = await getTeamView(team._id, member._id)
    assert.equal(view.competitionCode, 'COMP1')
    assert.equal(view.registrationStatus, 'Open')
    assert.equal(view.captain.name, 'Captain')
    assert.deepEqual(view.acceptedMembers.map(person => person.name), ['Captain', 'Member'])
    assert.equal(view.invitations[0].recipient.email, 'invitee@example.test')
  })

  const outsider = { _id: objectId(), role: 'Participant' }
  await withTeamMocks({
    actor: outsider, events: [event], teams: [team], invitations: [invitation], users: [captain, member, invitee],
  }, async () => {
    await assert.rejects(getTeamView(team._id, outsider._id), error => error.status === 403)
  })
})
