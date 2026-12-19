import mongoose from 'mongoose'
import { Entry, Event, Festival, Invitation, Team, User } from './models.js'
import { createNotices } from './notices.js'
import { withRegistrationTransaction } from './registrationTransactions.js'
import {
  countConfirmedByParticipant, entryIsEligible, newEntryStatus, planWaitingPromotions,
} from './registrationRules.js'
import { eventState } from './domain.js'
import { applyWithdrawalFinance, ensureInvoice, entryHasScheduleConflict } from './task3Finance.js'

const activeStatuses = ['Confirmed', 'Waiting']
const idOf = value => String(value?._id ?? value)
const divisionOrder = { A: 0, C: 1, B: 2 }

function registrationError(status, message) {
  const error = new Error(message)
  error.status = status
  return error
}

function inSession(query, session) {
  return query.session(session)
}

function serializeEntry(entry, event) {
  return {
    id: String(entry._id),
    eventCode: event.code,
    eventTitle: event.title,
    type: entry.type,
    teamId: entry.team ? String(entry.team._id ?? entry.team) : null,
    entrant: String(entry.entrant),
    rosterSnapshot: entry.rosterSnapshot.map(member => ({
      participant: String(member.participant),
      name: member.name,
      role: member.role,
    })),
    divisionSnapshot: entry.divisionSnapshot,
    submittedAt: new Date(entry.submittedAt).toISOString(),
    submitSeq: entry.submitSeq,
    confirmedAt: entry.confirmedAt ? new Date(entry.confirmedAt).toISOString() : null,
    status: entry.status,
    withdrawalReason: entry.withdrawalReason,
    withdrawnBy: entry.withdrawnBy ? String(entry.withdrawnBy) : null,
    eventClosing: new Date(event.closing).toISOString(),
  }
}

async function findActiveEntry(eventId, participantIds, session) {
  if (!participantIds.length) return null
  return inSession(Entry.findOne({
    event: eventId,
    'rosterSnapshot.participant': { $in: participantIds },
    status: { $in: activeStatuses },
  }), session)
}

async function getTeamRoster(event, actor, teamId, session) {
  if (!teamId || !mongoose.isValidObjectId(teamId)) {
    throw registrationError(400, 'A valid team is required to enter a Competition.')
  }
  const team = await inSession(Team.findOne({
    _id: teamId,
    competitionCode: event.code,
    captain: actor._id,
  }), session)
  if (!team) throw registrationError(404, 'Team not found or you are not its captain.')
  if (team.locked) throw registrationError(409, 'This team is locked by an active entry.')

  const participantIds = [...new Set([team.captain, ...team.acceptedMembers].map(idOf))]
  if (participantIds.length < 3 || participantIds.length > 5) {
    throw registrationError(400, 'A Competition team must contain 3 to 5 accepted members, including its captain.')
  }
  const users = await inSession(User.find({
    _id: { $in: participantIds },
    role: 'Participant',
  }), session)
  const byId = new Map(users.map(user => [idOf(user._id), user]))
  if (byId.size !== participantIds.length) {
    throw registrationError(400, 'Every accepted team member must have a Participant account.')
  }
  const captain = byId.get(idOf(team.captain))
  const rosterSnapshot = participantIds.map(participant => {
    const user = byId.get(participant)
    return {
      participant: user._id,
      name: user.name,
      role: participant === idOf(team.captain) ? 'Captain' : 'Member',
    }
  })
  return { team, captain, rosterSnapshot }
}

async function expirePendingInvitations(teamId, clock, session) {
  if (!teamId) return
  await Invitation.updateMany(
    { team: teamId, outcome: 'Pending' },
    { $set: { outcome: 'Expired', resolvedAt: clock } },
    { session },
  )
}

export async function settleWaitingEntries(clock, session) {
  const events = await inSession(Event.find({
    published: true,
    opening: { $lte: clock },
    closing: { $gt: clock },
  }), session)
  if (!events.length) return

  const eventIds = events.map(event => event._id)
  const activeEntries = await inSession(Entry.find({
    event: { $in: eventIds },
    status: { $in: activeStatuses },
  }), session)
  const allConfirmedEntries = await inSession(Entry.find({ status: 'Confirmed' }), session)
  const counts = countConfirmedByParticipant(allConfirmedEntries)
  const conflictFree = new Set()
  for (const entry of activeEntries.filter(item => item.status === 'Waiting')) {
    const event = events.find(item => idOf(item._id) === idOf(entry.event))
    if (event && !(await entryHasScheduleConflict(entry, event, session))) conflictFree.add(idOf(entry._id))
  }
  const promotions = planWaitingPromotions(events, activeEntries, counts, conflictFree)

  for (const { entry, event } of promotions) {
    entry.status = 'Confirmed'
    entry.confirmedAt = clock
    await entry.save({ session })
    await ensureInvoice(entry, event, session)
    await expirePendingInvitations(entry.team, clock, session)
    await createNotices({
      recipients: entry.rosterSnapshot.map(member => member.participant),
      eventCode: event.code,
      action: 'Promoted from waiting list',
      entry: entry._id,
      createdAt: clock,
      session,
    })
  }
}

export async function registerEntry({ code, actor, teamId }) {
  return withRegistrationTransaction(async ({ session, submitSeq }) => {
    const event = await inSession(Event.findOne({ code }), session)
    if (!event) throw registrationError(404, 'Event not found.')

    const duplicate = await findActiveEntry(event._id, [actor._id], session)
    if (duplicate) return { entry: duplicate, event, duplicate: true }

    const festival = await inSession(Festival.findById('festival'), session)
    if (!festival) throw registrationError(503, 'Festival setup is not complete. Run the seed script.')
    if (event.cancelled) throw registrationError(400, 'This event has been cancelled.')
    if (!event.published || eventState(event, festival.clock) !== 'Open') {
      throw registrationError(400, 'Entries are accepted only while a published event is Open.')
    }

    let team = null
    let rosterSnapshot
    let divisionSnapshot
    if (event.format === 'Workshop') {
      if (teamId) throw registrationError(400, 'Workshop entries must be individual.')
      rosterSnapshot = [{ participant: actor._id, name: actor.name, role: 'Entrant' }]
      divisionSnapshot = actor.division
    } else {
      const roster = await getTeamRoster(event, actor, teamId, session)
      team = roster.team
      rosterSnapshot = roster.rosterSnapshot
      divisionSnapshot = roster.captain.division
    }

    const existing = await findActiveEntry(
      event._id,
      rosterSnapshot.map(member => member.participant),
      session,
    )
    if (existing) return { entry: existing, event, duplicate: true }

    await settleWaitingEntries(festival.clock, session)
    const confirmedAtEvent = await inSession(Entry.countDocuments({
      event: event._id,
      status: 'Confirmed',
    }), session)
    const confirmedEntries = await inSession(Entry.find({ status: 'Confirmed' }), session)
    const eligibility = entryIsEligible({ rosterSnapshot }, countConfirmedByParticipant(confirmedEntries))
    let status = newEntryStatus(event.capacity - confirmedAtEvent, eligibility)
    if (status === 'Rejected') {
      throw registrationError(409, 'A place is available, but at least one entrant has reached the four-entry limit.')
    }
    if (status === 'Confirmed' && await entryHasScheduleConflict({ rosterSnapshot }, event, session)) {
      // A schedule conflict prevents confirmation but not joining the queue.
      status = 'Waiting'
    }

    const entry = new Entry({
      event: event._id,
      type: event.format === 'Workshop' ? 'individual' : 'team',
      team: team?._id ?? null,
      entrant: actor._id,
      rosterSnapshot,
      divisionSnapshot,
      submitSeq,
      confirmedAt: status === 'Confirmed' ? festival.clock : null,
      status,
    })
    await entry.save({ session })
    if (status === 'Confirmed') await ensureInvoice(entry, event, session)
    if (team) {
      team.locked = true
      await team.save({ session })
    }
    await expirePendingInvitations(team?._id, festival.clock, session)
    await createNotices({
      recipients: rosterSnapshot.map(member => member.participant),
      eventCode: event.code,
      action: status === 'Confirmed' ? 'Entry confirmed' : 'Added to waiting list',
      entry: entry._id,
      createdAt: festival.clock,
      session,
    })
    return { entry, event, duplicate: false }
  })
}

export async function withdrawEntry({ id, actor, reason }) {
  if (!mongoose.isValidObjectId(id)) throw registrationError(400, 'Entry id is invalid.')
  return withRegistrationTransaction(async ({ session }) => {
    const entry = await inSession(Entry.findById(id), session)
    if (!entry) throw registrationError(404, 'Entry not found.')
    const event = await inSession(Event.findById(entry.event), session)
    if (!event) throw registrationError(404, 'Event not found.')

    const isOwner = actor.role === 'Organizer' && idOf(event.organizer) === idOf(actor._id)
    const isEntrant = idOf(entry.entrant) === idOf(actor._id)
    if (!isOwner && !isEntrant) throw registrationError(403, 'Only the entrant, team captain, or event owner may withdraw this entry.')
    if (entry.status === 'Withdrawn') return { entry, event, changed: false }
    if (!activeStatuses.includes(entry.status)) {
      throw registrationError(409, 'Only Confirmed or Waiting entries may be withdrawn.')
    }

    const festival = await inSession(Festival.findById('festival'), session)
    if (!festival) throw registrationError(503, 'Festival setup is not complete. Run the seed script.')
    if (festival.clock >= event.closing) {
      throw registrationError(400, 'Entries may be withdrawn only before the event closing time.')
    }
    const withdrawalReason = typeof reason === 'string' ? reason.trim() : ''
    if (isOwner && !withdrawalReason) {
      throw registrationError(400, 'The event owner must provide a withdrawal reason.')
    }

    const wasConfirmed = entry.status === 'Confirmed'
    entry.status = 'Withdrawn'
    entry.withdrawalReason = withdrawalReason
    entry.withdrawnBy = actor._id
    await entry.save({ session })
    if (wasConfirmed) {
      await applyWithdrawalFinance({ entry, event, actor, byOrganizer: isOwner, clock: festival.clock, session })
    }

    if (entry.team) {
      const team = await inSession(Team.findById(entry.team), session)
      if (!team) throw new Error('The entry team could not be found.')
      team.locked = false
      await team.save({ session })
    }
    await createNotices({
      recipients: entry.rosterSnapshot.map(member => member.participant),
      eventCode: event.code,
      action: 'Entry withdrawn',
      reason: withdrawalReason,
      entry: entry._id,
      createdAt: festival.clock,
      session,
    })
    await settleWaitingEntries(festival.clock, session)
    return { entry, event, changed: true }
  })
}

export async function listParticipantEntries(participantId) {
  const entries = await Entry.find({
    'rosterSnapshot.participant': participantId,
  }).populate('event', 'code title closing')
    .sort({ submittedAt: -1, submitSeq: -1 })
  return entries.filter(entry => entry.event).map(entry => ({
    ...serializeEntry(entry, entry.event),
    canWithdraw: idOf(entry.entrant) === idOf(participantId),
  }))
}

export async function getEventParticipation(events, participantId = null) {
  const result = new Map(events.map(event => [String(event._id), {
    occupancy: 0,
    vacancies: event.capacity,
    queueSize: 0,
    myStatus: null,
    myEntryId: null,
    canWithdraw: false,
  }]))
  if (!events.length) return result
  const entries = await Entry.find({
    event: { $in: events.map(event => event._id) },
    status: { $in: activeStatuses },
  })
  for (const entry of entries) {
    const summary = result.get(idOf(entry.event))
    if (entry.status === 'Confirmed') summary.occupancy += 1
    else summary.queueSize += 1
    if (participantId && entry.rosterSnapshot.some(member => idOf(member.participant) === idOf(participantId))) {
      summary.myStatus = entry.status
      summary.myEntryId = idOf(entry._id)
      summary.canWithdraw = idOf(entry.entrant) === idOf(participantId)
    }
  }
  for (const [eventId, summary] of result) {
    const event = events.find(item => idOf(item._id) === eventId)
    summary.vacancies = Math.max(0, event.capacity - summary.occupancy)
  }
  return result
}

export async function getOrganizerEventRegistrations(code, organizerId) {
  const event = await Event.findOne({ code, organizer: organizerId })
  if (!event) throw registrationError(404, 'Event not found.')
  const [entries, confirmedEntries] = await Promise.all([
    Entry.find({ event: event._id }),
    Entry.find({ status: 'Confirmed' }),
  ])
  const confirmedByParticipant = countConfirmedByParticipant(confirmedEntries)
  const activeEntries = entries.filter(entry => activeStatuses.includes(entry.status))
  const occupancy = activeEntries.filter(entry => entry.status === 'Confirmed').length
  const waitingEntries = activeEntries.filter(entry => entry.status === 'Waiting')
    .sort((left, right) =>
      divisionOrder[left.divisionSnapshot] - divisionOrder[right.divisionSnapshot] ||
      left.submitSeq - right.submitSeq)
  const queuePositions = new Map(waitingEntries.map((entry, index) => [idOf(entry._id), index + 1]))
  const sortedEntries = [...entries].sort((left, right) => {
    const group = status => status === 'Confirmed' ? 0 : status === 'Waiting' ? 1 : status === 'Withdrawn' ? 2 : 3
    const groupDifference = group(left.status) - group(right.status)
    if (groupDifference) return groupDifference
    if (left.status === 'Waiting') {
      const divisionDifference = divisionOrder[left.divisionSnapshot] - divisionOrder[right.divisionSnapshot]
      if (divisionDifference) return divisionDifference
    }
    return left.submitSeq - right.submitSeq
  })
  return {
    event: {
      code: event.code,
      title: event.title,
      format: event.format,
      capacity: event.capacity,
      occupancy,
      vacancies: Math.max(0, event.capacity - occupancy),
      queueSize: waitingEntries.length,
    },
    entries: sortedEntries.map(entry => {
      const roster = entry.rosterSnapshot.map(member => ({
        participantId: idOf(member.participant),
        name: member.name,
        role: member.role,
        confirmedEntries: confirmedByParticipant.get(idOf(member.participant)) || 0,
      }))
      return {
        ...serializeEntry(entry, event),
        queuePosition: queuePositions.get(idOf(entry._id)) ?? null,
        blockingMembers: entry.status === 'Waiting'
          ? roster.filter(member => member.confirmedEntries >= 4)
          : [],
      }
    }),
  }
}

export { serializeEntry }
