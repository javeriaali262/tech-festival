import mongoose from 'mongoose'
import { Entry, Event, Festival, Invitation, Team, User } from './models.js'
import { createNotices } from './notices.js'
import { withRegistrationTransaction } from './registrationTransactions.js'
import { eventState } from './domain.js'

const idOf = value => String(value?._id ?? value)

function teamError(status, message) {
  const error = new Error(message)
  error.status = status
  return error
}

function inSession(query, session) {
  return query.session(session)
}

async function loadFestival(session) {
  const festival = await inSession(Festival.findById('festival'), session)
  if (!festival) throw teamError(503, 'Festival setup is not complete. Run the seed script.')
  return festival
}

async function loadOpenCompetition(code, session) {
  const [event, festival] = await Promise.all([
    inSession(Event.findOne({ code, format: 'Competition' }), session),
    loadFestival(session),
  ])
  if (!event) throw teamError(404, 'Competition not found.')
  if (!event.published || eventState(event, festival.clock) !== 'Open') {
    throw teamError(400, 'Team changes are allowed only while a published Competition is Open.')
  }
  return { event, festival }
}

async function loadTeam(teamId, session) {
  if (!mongoose.isValidObjectId(teamId)) throw teamError(400, 'Team id is invalid.')
  const team = await inSession(Team.findById(teamId), session)
  if (!team) throw teamError(404, 'Team not found.')
  return team
}

function requireCaptain(team, actor) {
  if (idOf(team.captain) !== idOf(actor._id)) {
    throw teamError(403, 'Only the current team captain may perform this action.')
  }
}

function requireUnlocked(team) {
  if (team.locked) throw teamError(409, 'This team roster is locked by an active entry.')
}

async function expireOtherInvitations(competition, recipient, exceptId, clock, session) {
  const pending = await inSession(Invitation.find({
    competition,
    recipient,
    outcome: 'Pending',
    ...(exceptId ? { _id: { $ne: exceptId } } : {}),
  }), session)
  for (const invitation of pending) {
    invitation.outcome = 'Expired'
    invitation.resolvedAt = clock
    await invitation.save({ session })
  }
}

async function viewTeam(team, actorId) {
  const [event, festival, members, invitations, pendingActorInvitation] = await Promise.all([
    Event.findOne({ code: team.competitionCode }),
    Festival.findById('festival'),
    User.find({ _id: { $in: team.acceptedMembers } }),
    Invitation.find({ team: team._id, outcome: 'Pending' }),
    Invitation.findOne({ team: team._id, recipient: actorId, outcome: 'Pending' }),
  ])
  if (!event) throw teamError(404, 'Competition not found.')
  if (!festival) throw teamError(503, 'Festival setup is not complete. Run the seed script.')
  const memberIds = new Set(team.acceptedMembers.map(idOf))
  if (!memberIds.has(idOf(actorId)) && !pendingActorInvitation) {
    throw teamError(403, 'Only team members and invited participants may view this team.')
  }
  const usersById = new Map(members.map(member => [idOf(member._id), member]))
  const captain = usersById.get(idOf(team.captain))
  if (!captain) throw new Error('The team captain could not be found.')
  const recipients = await User.find({
    _id: { $in: invitations.map(invitation => invitation.recipient) },
  })
  const recipientsById = new Map(recipients.map(recipient => [idOf(recipient._id), recipient]))
  return {
    id: String(team._id),
    name: team.name,
    competitionCode: team.competitionCode,
    registrationStatus: eventState(event, festival.clock),
    locked: team.locked,
    captain: { id: idOf(captain._id), name: captain.name, email: captain.email },
    acceptedMembers: team.acceptedMembers.map(memberId => {
      const member = usersById.get(idOf(memberId))
      if (!member) throw new Error('An accepted team member could not be found.')
      return { id: idOf(member._id), name: member.name, email: member.email }
    }),
    invitations: invitations.map(invitation => {
      const recipient = recipientsById.get(idOf(invitation.recipient))
      if (!recipient) throw new Error('An invitation recipient could not be found.')
      return {
        id: idOf(invitation._id),
        recipient: { id: idOf(recipient._id), name: recipient.name, email: recipient.email },
        sender: idOf(invitation.sender),
        createdAt: invitation.createdAt.toISOString(),
      }
    }),
  }
}

export async function createTeam({ code, actor, name }) {
  const teamName = typeof name === 'string' ? name.trim() : ''
  if (!teamName) throw teamError(400, 'Team name is required.')
  if (teamName.length > 120) throw teamError(400, 'Team name must be 120 characters or fewer.')

  return withRegistrationTransaction(async ({ session }) => {
    const { event, festival } = await loadOpenCompetition(code, session)
    const existing = await inSession(Team.findOne({
      competitionCode: event.code,
      acceptedMembers: actor._id,
    }), session)
    if (existing) throw teamError(409, 'You already belong to a team in this Competition.')

    const team = new Team({
      name: teamName,
      competitionCode: event.code,
      captain: actor._id,
      acceptedMembers: [actor._id],
      locked: false,
    })
    await team.save({ session })
    await expireOtherInvitations(event.code, actor._id, null, festival.clock, session)
    return { team, event }
  })
}

export async function inviteToTeam({ teamId, actor, email }) {
  const recipientEmail = typeof email === 'string' ? email.trim().toLowerCase() : ''
  if (!recipientEmail) throw teamError(400, 'Participant email is required.')

  return withRegistrationTransaction(async ({ session }) => {
    const team = await loadTeam(teamId, session)
    requireCaptain(team, actor)
    requireUnlocked(team)
    const { event, festival } = await loadOpenCompetition(team.competitionCode, session)
    const recipient = await inSession(User.findOne({
      email: recipientEmail,
      role: 'Participant',
    }), session)
    if (!recipient) throw teamError(404, 'A registered Participant with that email was not found.')
    if (team.acceptedMembers.some(member => idOf(member) === idOf(recipient._id))) {
      throw teamError(409, 'That Participant is already on this team.')
    }

    const existing = await inSession(Invitation.findOne({
      team: team._id,
      recipient: recipient._id,
      outcome: 'Pending',
    }), session)
    if (existing) return { invitation: existing, duplicate: true, team, event }

    const invitation = new Invitation({
      competition: event.code,
      team: team._id,
      sender: actor._id,
      recipient: recipient._id,
      createdAt: festival.clock,
      outcome: 'Pending',
    })
    await invitation.save({ session })
    await createNotices({
      recipients: [recipient._id],
      eventCode: event.code,
      action: 'Team invitation received',
      team: team._id,
      createdAt: festival.clock,
      session,
    })
    return { invitation, duplicate: false, team, event }
  })
}

export async function revokeInvitation({ invitationId, actor }) {
  return withRegistrationTransaction(async ({ session }) => {
    const invitation = await loadInvitation(invitationId, session)
    const team = await loadTeam(invitation.team, session)
    requireCaptain(team, actor)
    if (invitation.outcome !== 'Pending') return { invitation, team, changed: false }

    const festival = await loadFestival(session)
    invitation.outcome = 'Revoked'
    invitation.resolvedAt = festival.clock
    await invitation.save({ session })
    await createNotices({
      recipients: [invitation.recipient],
      eventCode: invitation.competition,
      action: 'Team invitation revoked',
      team: team._id,
      createdAt: festival.clock,
      session,
    })
    return { invitation, team, changed: true }
  })
}

async function loadInvitation(invitationId, session) {
  if (!mongoose.isValidObjectId(invitationId)) throw teamError(400, 'Invitation id is invalid.')
  const invitation = await inSession(Invitation.findById(invitationId), session)
  if (!invitation) throw teamError(404, 'Invitation not found.')
  return invitation
}

export async function respondToInvitation({ invitationId, actor, outcome }) {
  if (!['Accepted', 'Declined'].includes(outcome)) {
    throw teamError(400, 'Invitation response must be Accepted or Declined.')
  }
  return withRegistrationTransaction(async ({ session }) => {
    const invitation = await loadInvitation(invitationId, session)
    if (idOf(invitation.recipient) !== idOf(actor._id)) {
      throw teamError(403, 'Only the invitation recipient may respond.')
    }
    const team = await loadTeam(invitation.team, session)
    if (invitation.outcome === outcome) return { invitation, team, changed: false }
    if (invitation.outcome !== 'Pending') {
      throw teamError(409, 'This invitation is no longer pending.')
    }
    const festival = await loadFestival(session)

    if (outcome === 'Declined') {
      invitation.outcome = 'Declined'
      invitation.resolvedAt = festival.clock
      await invitation.save({ session })
      await createNotices({
        recipients: [team.captain],
        eventCode: invitation.competition,
        action: 'Team invitation declined',
        team: team._id,
        createdAt: festival.clock,
        session,
      })
      return { invitation, team, changed: true }
    }

    const { event } = await loadOpenCompetition(invitation.competition, session)
    if (team.competitionCode !== event.code) {
      throw new Error('The invitation competition does not match its team.')
    }
    requireUnlocked(team)
    if (team.acceptedMembers.length >= 5) {
      throw teamError(409, 'This team already has five accepted members.')
    }
    const existingTeam = await inSession(Team.findOne({
      competitionCode: event.code,
      acceptedMembers: actor._id,
    }), session)
    if (existingTeam) throw teamError(409, 'You already belong to a team in this Competition.')

    team.acceptedMembers.push(actor._id)
    await team.save({ session })
    invitation.outcome = 'Accepted'
    invitation.resolvedAt = festival.clock
    await invitation.save({ session })
    await expireOtherInvitations(event.code, actor._id, invitation._id, festival.clock, session)
    await createNotices({
      recipients: [team.captain],
      eventCode: event.code,
      action: 'Team invitation accepted',
      team: team._id,
      createdAt: festival.clock,
      session,
    })
    return { invitation, team, event, changed: true }
  })
}

export async function leaveTeam({ teamId, actor }) {
  return withRegistrationTransaction(async ({ session }) => {
    const team = await loadTeam(teamId, session)
    const { event } = await loadOpenCompetition(team.competitionCode, session)
    requireUnlocked(team)
    const memberIndex = team.acceptedMembers.findIndex(member => idOf(member) === idOf(actor._id))
    if (memberIndex === -1) throw teamError(403, 'You are not an accepted member of this team.')
    if (idOf(team.captain) === idOf(actor._id)) {
      throw teamError(400, 'Transfer captaincy to another accepted member before leaving the team.')
    }
    team.acceptedMembers.splice(memberIndex, 1)
    await team.save({ session })
    return { team, event }
  })
}

export async function transferCaptaincy({ teamId, actor, captainId }) {
  if (!mongoose.isValidObjectId(captainId)) throw teamError(400, 'New captain id is invalid.')
  return withRegistrationTransaction(async ({ session }) => {
    const team = await loadTeam(teamId, session)
    requireCaptain(team, actor)
    const { event } = await loadOpenCompetition(team.competitionCode, session)
    requireUnlocked(team)
    if (!team.acceptedMembers.some(member => idOf(member) === String(captainId)) ||
        idOf(team.captain) === String(captainId)) {
      throw teamError(400, 'The new captain must be another accepted team member.')
    }
    team.captain = captainId
    await team.save({ session })
    return { team, event }
  })
}

export async function getTeamView(teamId, actorId) {
  const team = await loadTeam(teamId)
  return viewTeam(team, actorId)
}

export async function listParticipantTeams(participantId) {
  const [festival, teams, pendingInvitations] = await Promise.all([
    Festival.findById('festival'),
    Team.find({ acceptedMembers: participantId }).sort({ competitionCode: 1, name: 1 }),
    Invitation.find({ recipient: participantId, outcome: 'Pending' }),
  ])
  if (!festival) throw teamError(503, 'Festival setup is not complete. Run the seed script.')
  const codes = [...new Set([
    ...teams.map(team => team.competitionCode),
    ...pendingInvitations.map(invitation => invitation.competition),
  ])]
  const events = await Event.find({ code: { $in: codes } })
  const eventsByCode = new Map(events.map(event => [event.code, event]))
  const allTeamIds = [...new Set([
    ...teams.map(team => idOf(team._id)),
    ...pendingInvitations.map(invitation => idOf(invitation.team)),
  ])]
  const visibleTeams = allTeamIds.length ? await Team.find({ _id: { $in: allTeamIds } }) : []
  const teamsById = new Map(visibleTeams.map(team => [idOf(team._id), team]))
  const senders = await User.find({
    _id: { $in: pendingInvitations.map(invitation => invitation.sender) },
  })
  const sendersById = new Map(senders.map(sender => [idOf(sender._id), sender]))
  const registrationStatus = code => {
    const event = eventsByCode.get(code)
    if (!event) throw new Error('A team Competition could not be found.')
    return eventState(event, festival.clock)
  }

  return {
    teams: teams.map(team => ({
      id: idOf(team._id),
      name: team.name,
      competitionCode: team.competitionCode,
      registrationStatus: registrationStatus(team.competitionCode),
      captain: idOf(team.captain),
      isCaptain: idOf(team.captain) === idOf(participantId),
      memberCount: team.acceptedMembers.length,
      locked: team.locked,
    })),
    invitations: pendingInvitations.map(invitation => {
      const team = teamsById.get(idOf(invitation.team))
      const event = eventsByCode.get(invitation.competition)
      const sender = sendersById.get(idOf(invitation.sender))
      if (!team || !event || !sender) throw new Error('The pending invitation could not be populated.')
      return {
        id: idOf(invitation._id),
        teamId: idOf(team._id),
        teamName: team.name,
        competitionCode: invitation.competition,
        senderName: sender.name,
        registrationStatus: registrationStatus(invitation.competition),
      }
    }),
  }
}

export async function listParticipantInvitations(participantId) {
  const invitations = await Invitation.find({
    $or: [{ sender: participantId }, { recipient: participantId }],
  }).sort({ createdAt: -1, _id: -1 })
  if (!invitations.length) return { received: [], sent: [] }

  const [teams, events, users] = await Promise.all([
    Team.find({ _id: { $in: invitations.map(invitation => invitation.team) } }),
    Event.find({ code: { $in: [...new Set(invitations.map(invitation => invitation.competition))] } }),
    User.find({
      _id: { $in: [...new Set(invitations.flatMap(invitation => [
        idOf(invitation.sender), idOf(invitation.recipient),
      ]))] },
    }),
  ])
  const teamsById = new Map(teams.map(team => [idOf(team._id), team]))
  const eventsByCode = new Map(events.map(event => [event.code, event]))
  const usersById = new Map(users.map(user => [idOf(user._id), user]))
  const serialize = invitation => {
    const team = teamsById.get(idOf(invitation.team))
    const event = eventsByCode.get(invitation.competition)
    const sender = usersById.get(idOf(invitation.sender))
    const recipient = usersById.get(idOf(invitation.recipient))
    if (!team || !event || !sender || !recipient) {
      throw new Error('An invitation reference could not be populated.')
    }
    return {
      id: idOf(invitation._id),
      competitionCode: invitation.competition,
      competitionTitle: event.title,
      teamId: idOf(team._id),
      teamName: team.name,
      canRevoke: idOf(team.captain) === idOf(participantId),
      canViewTeam: (team.acceptedMembers || []).some(member => idOf(member) === idOf(participantId)) ||
        (idOf(invitation.recipient) === idOf(participantId) && invitation.outcome === 'Pending'),
      sender: { id: idOf(sender._id), name: sender.name, email: sender.email },
      recipient: { id: idOf(recipient._id), name: recipient.name, email: recipient.email },
      createdAt: invitation.createdAt.toISOString(),
      resolvedAt: invitation.resolvedAt?.toISOString() ?? null,
      outcome: invitation.outcome,
    }
  }
  return {
    received: invitations.filter(invitation => idOf(invitation.recipient) === idOf(participantId)).map(serialize),
    sent: invitations.filter(invitation => idOf(invitation.sender) === idOf(participantId)).map(serialize),
  }
}

export { viewTeam }
