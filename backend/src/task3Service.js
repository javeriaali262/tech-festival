import mongoose from 'mongoose'
import {
  Allocation, Appeal, Attendance, AuditLog, Entry, Evaluation, Event, Festival,
  Invitation, Invoice, Payment, Publication, RefundInstallment, Team, User, Venue,
} from './models.js'
import { createNotices } from './notices.js'
import { withRegistrationTransaction } from './registrationTransactions.js'
import { settleWaitingEntries } from './registrationService.js'
import { audit, backfillInvoices, ensureInvoice, invoiceStatement } from './task3Finance.js'
import {
  appealWindowOpen, displayScore, rankTeams, seatsNeeded, sessionsOverlap,
  teamQualifies, validateSession, weightedTotal,
} from './task3Rules.js'
import { eventState, pakistanDateString } from './domain.js'

const idOf = value => String(value?._id ?? value)
const inSession = (query, session) => (session ? query.session(session) : query)
export function task3Error(status, message, extra = {}) {
  const error = new Error(message); error.status = status; Object.assign(error, extra); return error
}

export function festivalDays(festival) {
  const first = new Date(festival.firstDate)
  return [0, 1, 2].map(offset => pakistanDateString(new Date(first.getTime() + offset * 86400000)))
}

async function getFestival(session) {
  const festival = await inSession(Festival.findById('festival'), session)
  if (!festival) throw task3Error(503, 'Festival setup is not complete. Run the seed script.')
  return festival
}

function serializeAllocation(allocation, venue) {
  if (!allocation) return null
  return {
    venueCode: venue?.code ?? null, venueName: venue?.name ?? null,
    day: allocation.day, startMinutes: allocation.startMinutes, endMinutes: allocation.endMinutes,
    version: allocation.version, judges: (allocation.judges || []).map(idOf),
    judgesFixed: allocation.judgesFixed,
    attendanceOpenedAt: allocation.attendanceOpenedAt, attendanceFinalAt: allocation.attendanceFinalAt,
  }
}

async function programEvent(event, clock, session) {
  const [allocation, confirmed, waiting] = await Promise.all([
    inSession(Allocation.findOne({ event: event._id }), session),
    inSession(Entry.countDocuments({ event: event._id, status: 'Confirmed' }), session),
    inSession(Entry.countDocuments({ event: event._id, status: 'Waiting' }), session),
  ])
  const venue = allocation ? await inSession(Venue.findById(allocation.venue), session) : null
  return {
    code: event.code, title: event.title, description: event.description, format: event.format,
    capacity: event.capacity, fee: event.fee, state: eventState(event, clock),
    opening: event.opening, closing: event.closing,
    cancelled: Boolean(event.cancelled), cancellationReason: event.cancellationReason || '',
    scheduled: Boolean(allocation) && !event.cancelled,
    allocation: event.cancelled ? null : serializeAllocation(allocation, venue),
    occupancy: confirmed, remainingPlaces: Math.max(0, event.capacity - confirmed), queueSize: waiting,
    organizerId: idOf(event.organizer),
  }
}

export async function getProgram({ day = '', venueCode = '' } = {}) {
  const festival = await getFestival()
  const venues = await Venue.find({}).sort({ code: 1 })
  const events = await Event.find({ published: true }).sort({ code: 1 })
  let rows = []
  for (const event of events) rows.push(await programEvent(event, festival.clock))
  if (day) rows = rows.filter(row => row.allocation?.day === day)
  if (venueCode) rows = rows.filter(row => row.allocation?.venueCode === venueCode.toUpperCase())
  rows.sort((a, b) => {
    if (a.scheduled !== b.scheduled) return a.scheduled ? -1 : 1
    if (a.scheduled) return a.allocation.day.localeCompare(b.allocation.day) ||
      a.allocation.startMinutes - b.allocation.startMinutes || a.code.localeCompare(b.code)
    return a.code.localeCompare(b.code)
  })
  return {
    festival: { title: festival.title, days: festivalDays(festival), clock: festival.clock },
    venues: venues.map(v => ({ code: v.code, name: v.name, seats: v.seats })),
    events: rows,
  }
}

export async function mySessions(participantId) {
  const festival = await getFestival()
  const entries = await Entry.find({ 'rosterSnapshot.participant': participantId, status: { $in: ['Confirmed', 'Waiting'] } })
  const rows = []
  for (const entry of entries) {
    const event = await Event.findById(entry.event)
    if (!event) continue
    const program = await programEvent(event, festival.clock)
    rows.push({ entryId: idOf(entry._id), status: entry.status, ...program })
  }
  const scheduled = rows.filter(r => r.status === 'Confirmed' && r.scheduled)
    .sort((a, b) => a.allocation.day.localeCompare(b.allocation.day) || a.allocation.startMinutes - b.allocation.startMinutes)
  return {
    scheduled,
    unscheduled: rows.filter(r => r.status === 'Confirmed' && !r.scheduled),
    waiting: rows.filter(r => r.status === 'Waiting'),
  }
}

// ---- Venues ----
export async function listVenues() {
  const venues = await Venue.find({}).sort({ code: 1 })
  return venues.map(v => ({ id: idOf(v._id), code: v.code, name: v.name, seats: v.seats }))
}

export async function upsertVenue({ actor, code, name, seats }) {
  return withRegistrationTransaction(async ({ session }) => {
    const festival = await getFestival(session)
    const cleanCode = String(code ?? '').trim().toUpperCase()
    if (!/^[A-Z0-9]+$/.test(cleanCode)) throw task3Error(400, 'Venue code must contain only uppercase letters and digits.')
    const cleanName = String(name ?? '').trim()
    if (!cleanName) throw task3Error(400, 'Venue name is required.')
    if (!Number.isInteger(seats) || seats < 1) throw task3Error(400, 'Venue seats must be a positive whole number.')
    let venue = await inSession(Venue.findOne({ code: cleanCode }), session)
    const before = venue ? { name: venue.name, seats: venue.seats } : null
    if (venue && seats < venue.seats) {
      const allocations = await inSession(Allocation.find({ venue: venue._id }), session)
      for (const allocation of allocations) {
        const event = await inSession(Event.findById(allocation.event), session)
        if (event && !event.cancelled && seatsNeeded(event) > seats) {
          throw task3Error(409, `Seat reduction would break the existing allocation for ${event.code} (needs ${seatsNeeded(event)} seats).`)
        }
      }
    }
    if (!venue) venue = new Venue({ code: cleanCode })
    venue.name = cleanName; venue.seats = seats
    await venue.save({ session })
    await audit({ action: before ? 'Venue updated' : 'Venue created', actor, at: festival.clock, before, after: { code: cleanCode, name: cleanName, seats }, session })
    return { id: idOf(venue._id), code: venue.code, name: venue.name, seats: venue.seats }
  })
}

// ---- Scheduling ----
async function allocationConflicts({ event, candidate, session }) {
  const conflicts = []
  const others = await inSession(Allocation.find({ event: { $ne: event._id } }), session)
  const overlapping = others.filter(other => sessionsOverlap(candidate, other))
  for (const other of overlapping) {
    const otherEvent = await inSession(Event.findById(other.event), session)
    if (!otherEvent || otherEvent.cancelled) continue
    if (idOf(other.venue) === idOf(candidate.venue)) {
      conflicts.push({ type: 'venue', eventCode: otherEvent.code, day: other.day, startMinutes: other.startMinutes, endMinutes: other.endMinutes })
    }
    const [mine, theirs] = await Promise.all([
      inSession(Entry.find({ event: event._id, status: 'Confirmed' }), session),
      inSession(Entry.find({ event: otherEvent._id, status: 'Confirmed' }), session),
    ])
    const myMembers = new Set(mine.flatMap(e => e.rosterSnapshot.map(m => idOf(m.participant))))
    const shared = theirs.flatMap(e => e.rosterSnapshot).filter(m => myMembers.has(idOf(m.participant)))
    for (const member of shared) {
      conflicts.push({ type: 'participant', eventCode: otherEvent.code, participantId: idOf(member.participant), day: other.day, startMinutes: other.startMinutes, endMinutes: other.endMinutes })
    }
    const myAllocation = await inSession(Allocation.findOne({ event: event._id }), session)
    const myJudges = new Set((myAllocation?.judges || []).map(idOf))
    for (const judge of (other.judges || [])) {
      if (myJudges.has(idOf(judge))) {
        conflicts.push({ type: 'judge', eventCode: otherEvent.code, judgeId: idOf(judge), day: other.day, startMinutes: other.startMinutes, endMinutes: other.endMinutes })
      }
    }
  }
  return conflicts
}

export async function allocateEvent({ actor, code, venueCode, day, startMinutes, endMinutes, expectedVersion }) {
  return withRegistrationTransaction(async ({ session }) => {
    const festival = await getFestival(session)
    const event = await inSession(Event.findOne({ code, organizer: actor._id }), session)
    if (!event) throw task3Error(404, 'Event not found.')
    if (!event.published) throw task3Error(400, 'Only a published event can be scheduled.')
    if (event.cancelled) throw task3Error(400, 'A cancelled event cannot be scheduled.')
    const venue = await inSession(Venue.findOne({ code: String(venueCode ?? '').trim().toUpperCase() }), session)
    if (!venue) throw task3Error(404, 'Venue not found.')
    if (venue.seats < seatsNeeded(event)) {
      throw task3Error(409, `${venue.code} has ${venue.seats} seats; ${event.code} needs ${seatsNeeded(event)}.`)
    }
    try { validateSession({ day, startMinutes, endMinutes }, festivalDays(festival)) }
    catch (error) { throw task3Error(400, error.message) }
    let allocation = await inSession(Allocation.findOne({ event: event._id }), session)
    if (allocation?.attendanceOpenedAt) throw task3Error(409, 'Attendance has opened; the session is fixed.')
    const currentVersion = allocation?.version ?? 0
    if (expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== currentVersion) {
      throw task3Error(409, 'This session changed since you loaded it. Retrieve the current allocation.', {
        current: serializeAllocation(allocation, allocation ? await inSession(Venue.findById(allocation.venue), session) : null),
      })
    }
    const candidate = { venue: venue._id, day, startMinutes, endMinutes }
    const conflicts = await allocationConflicts({ event, candidate, session })
    if (conflicts.length) throw task3Error(409, 'The requested session conflicts with existing commitments.', { conflicts })
    const before = allocation ? serializeAllocation(allocation, await inSession(Venue.findById(allocation.venue), session)) : null
    const first = !allocation
    if (!allocation) allocation = new Allocation({ event: event._id, ...candidate, version: 1 })
    else { Object.assign(allocation, candidate); allocation.version += 1 }
    await allocation.save({ session })
    const confirmed = await inSession(Entry.find({ event: event._id, status: 'Confirmed' }), session)
    for (const entry of confirmed) {
      await createNotices({
        recipients: entry.rosterSnapshot.map(m => m.participant), eventCode: event.code,
        action: first ? 'Session scheduled' : 'Session moved', entry: entry._id,
        createdAt: festival.clock, session,
      })
    }
    await audit({ event, eventCode: event.code, action: first ? 'Allocation created' : 'Allocation moved', actor, at: festival.clock, before, after: serializeAllocation(allocation, venue), session })
    await settleWaitingEntries(festival.clock, session)
    return { allocation: serializeAllocation(allocation, venue) }
  })
}

export async function getAllocation({ actor, code }) {
  const event = await Event.findOne({ code, organizer: actor._id })
  if (!event) throw task3Error(404, 'Event not found.')
  const allocation = await Allocation.findOne({ event: event._id })
  const venue = allocation ? await Venue.findById(allocation.venue) : null
  return { code: event.code, allocation: serializeAllocation(allocation, venue) }
}

// ---- Payments ----
export async function submitPayment({ actor, entryId, reference }) {
  return withRegistrationTransaction(async ({ session }) => {
    const festival = await getFestival(session)
    if (!mongoose.isValidObjectId(entryId)) throw task3Error(400, 'Entry id is invalid.')
    const entry = await inSession(Entry.findById(entryId), session)
    if (!entry) throw task3Error(404, 'Entry not found.')
    if (idOf(entry.entrant) !== idOf(actor._id)) {
      throw task3Error(403, 'Only the workshop entrant or recorded captain may pay.')
    }
    const event = await inSession(Event.findById(entry.event), session)
    const invoice = await ensureInvoice(entry, event, session)
    if (!invoice) throw task3Error(400, 'This entry has no invoice yet.')
    const statement = await invoiceStatement(invoice, session)
    if (invoice.voided) throw task3Error(409, 'This invoice is void.')
    if (statement.balance === 0) return { statement, duplicate: true }
    const cleanReference = String(reference ?? '').trim()
    if (!cleanReference) throw task3Error(400, 'A payment reference is required.')
    const referenceKey = cleanReference.toLowerCase()
    const existing = await inSession(Payment.findOne({ referenceKey }), session)
    if (existing) {
      if (idOf(existing.entry) === idOf(entry._id) && existing.status === 'Pending') {
        return { statement: await invoiceStatement(invoice, session), duplicate: true }
      }
      throw task3Error(409, 'That payment reference has already been used.')
    }
    const pending = await inSession(Payment.findOne({ entry: entry._id, status: 'Pending' }), session)
    if (pending) throw task3Error(409, 'A payment submission is already pending for this entry.')
    await Payment.create([{
      invoice: invoice._id, entry: entry._id, event: event._id, payer: actor._id,
      amount: statement.balance, reference: cleanReference, referenceKey,
      status: 'Pending', submittedAt: festival.clock,
    }], { session })
    await audit({ event, eventCode: event.code, action: 'Payment submitted', actor, at: festival.clock, after: { reference: cleanReference, amount: statement.balance }, session })
    return { statement: await invoiceStatement(invoice, session), duplicate: false }
  })
}

export async function decidePayment({ actor, paymentId, decision, reason }) {
  return withRegistrationTransaction(async ({ session }) => {
    const festival = await getFestival(session)
    if (!mongoose.isValidObjectId(paymentId)) throw task3Error(400, 'Payment id is invalid.')
    const payment = await inSession(Payment.findById(paymentId), session)
    if (!payment) throw task3Error(404, 'Payment not found.')
    if (payment.status !== 'Pending') return { payment: serializePayment(payment), duplicate: true }
    if (!['Verified', 'Rejected'].includes(decision)) throw task3Error(400, 'Decision must be Verified or Rejected.')
    const cleanReason = String(reason ?? '').trim()
    if (decision === 'Rejected' && !cleanReason) throw task3Error(400, 'A rejection reason is required.')
    const event = await inSession(Event.findById(payment.event), session)
    payment.status = decision
    payment.decidedAt = festival.clock
    payment.decidedBy = actor._id
    payment.rejectionReason = decision === 'Rejected' ? cleanReason : ''
    await payment.save({ session })
    await audit({ event, eventCode: event?.code ?? '', action: `Payment ${decision.toLowerCase()}`, actor, at: festival.clock, after: { reference: payment.reference, amount: payment.amount, reason: cleanReason }, session })
    return { payment: serializePayment(payment), duplicate: false }
  })
}

function serializePayment(p) {
  return {
    id: idOf(p._id), entryId: idOf(p.entry), amount: p.amount, reference: p.reference,
    status: p.status, submittedAt: p.submittedAt, decidedAt: p.decidedAt,
    rejectionReason: p.rejectionReason, verifiedBeforeCancellation: p.verifiedBeforeCancellation,
  }
}

export async function listPendingPayments() {
  const payments = await Payment.find({ status: 'Pending' }).sort({ submittedAt: 1 })
  const rows = []
  for (const payment of payments) {
    const event = await Event.findById(payment.event)
    rows.push({ ...serializePayment(payment), eventCode: event?.code ?? '' })
  }
  return rows
}

export async function myStatements(participantId) {
  await backfillInvoices()
  const entries = await Entry.find({ 'rosterSnapshot.participant': participantId, confirmedAt: { $ne: null } })
  const rows = []
  for (const entry of entries) {
    const invoice = await Invoice.findOne({ entry: entry._id })
    if (!invoice) continue
    const event = await Event.findById(entry.event)
    rows.push({
      eventCode: event?.code ?? '', eventTitle: event?.title ?? '', entryStatus: entry.status,
      canPay: idOf(entry.entrant) === idOf(participantId),
      ...(await invoiceStatement(invoice)),
    })
  }
  return rows
}

export async function adminStatementLookup({ entryId, reference }) {
  await backfillInvoices()
  let invoice = null
  if (reference) {
    const payment = await Payment.findOne({ referenceKey: String(reference).trim().toLowerCase() })
    if (payment) invoice = await Invoice.findById(payment.invoice)
  } else if (entryId && mongoose.isValidObjectId(entryId)) {
    invoice = await Invoice.findOne({ entry: entryId })
  }
  if (!invoice) throw task3Error(404, 'No statement found for that entry ID or payment reference.')
  const event = await Event.findById(invoice.event)
  return { eventCode: event?.code ?? '', ...(await invoiceStatement(invoice)) }
}

export async function payRefundInstallment({ actor, entryId, amount, transactionId }) {
  return withRegistrationTransaction(async ({ session }) => {
    const festival = await getFestival(session)
    if (!mongoose.isValidObjectId(entryId)) throw task3Error(400, 'Entry id is invalid.')
    const invoice = await inSession(Invoice.findOne({ entry: entryId }), session)
    if (!invoice) throw task3Error(404, 'Invoice not found.')
    const cleanTxn = String(transactionId ?? '').trim()
    if (!cleanTxn) throw task3Error(400, 'A transaction ID is required.')
    const transactionKey = cleanTxn.toLowerCase()
    const existing = await inSession(RefundInstallment.findOne({ transactionKey }), session)
    if (existing) {
      if (idOf(existing.entry) === idOf(entryId) && existing.amount === amount) {
        return { statement: await invoiceStatement(invoice, session), duplicate: true }
      }
      throw task3Error(409, 'That transaction ID has already been used for a different operation.')
    }
    if (!Number.isInteger(amount) || amount < 1) throw task3Error(400, 'Installment amount must be a positive whole number of rupees.')
    const statement = await invoiceStatement(invoice, session)
    if (amount > statement.refundDue) throw task3Error(409, `Installment exceeds the unpaid refund entitlement of PKR ${statement.refundDue}.`)
    const event = await inSession(Event.findById(invoice.event), session)
    await RefundInstallment.create([{
      invoice: invoice._id, entry: invoice.entry, event: invoice.event, amount,
      transactionId: cleanTxn, transactionKey, paidAt: festival.clock, paidBy: actor._id,
    }], { session })
    await audit({ event, eventCode: event?.code ?? '', action: 'Refund installment paid', actor, at: festival.clock, after: { amount, transactionId: cleanTxn }, session })
    return { statement: await invoiceStatement(invoice, session), duplicate: false }
  })
}

// ---- Cancellation ----
export async function cancelEvent({ actor, code, reason }) {
  return withRegistrationTransaction(async ({ session }) => {
    const festival = await getFestival(session)
    const event = await inSession(Event.findOne({ code }), session)
    if (!event) throw task3Error(404, 'Event not found.')
    if (event.cancelled) return { code: event.code, cancelled: true, duplicate: true }
    if (!event.published) throw task3Error(400, 'Only a published event can be cancelled.')
    const allocation = await inSession(Allocation.findOne({ event: event._id }), session)
    if (allocation?.attendanceOpenedAt) throw task3Error(409, 'Attendance has opened; this event can no longer be cancelled.')
    const cleanReason = String(reason ?? '').trim()
    event.cancelled = true
    event.cancelledAt = festival.clock
    event.cancellationReason = cleanReason
    await event.save({ session })
    if (allocation) await Allocation.deleteOne({ _id: allocation._id }, { session })
    await Invitation.updateMany(
      { competition: event.code, outcome: 'Pending' },
      { $set: { outcome: 'Expired', resolvedAt: festival.clock } }, { session },
    )
    const entries = await inSession(Entry.find({ event: event._id }), session)
    for (const entry of entries) {
      const wasActive = ['Confirmed', 'Waiting'].includes(entry.status)
      const invoice = entry.confirmedAt ? await ensureInvoice(entry, event, session) : null
      let refundChanged = false
      if (invoice) {
        const payments = await inSession(Payment.find({ invoice: invoice._id }), session)
        for (const payment of payments) {
          if (payment.status === 'Verified' && payment.verifiedBeforeCancellation === null) {
            payment.verifiedBeforeCancellation = true
            await payment.save({ session })
          } else if (payment.status === 'Pending') {
            payment.verifiedBeforeCancellation = false
            payment.status = 'Voided'
            payment.decidedAt = festival.clock
            await payment.save({ session })
          }
        }
        const verified = payments.filter(p => p.status === 'Verified').reduce((sum, p) => sum + p.amount, 0)
        if (invoice.refundEntitlement !== verified || !invoice.voided) refundChanged = true
        invoice.voided = true
        invoice.refundEntitlement = verified
        invoice.refundReason = 'Event cancelled: full verified amount refundable'
        await invoice.save({ session })
      }
      if (wasActive) {
        entry.status = 'Withdrawn'
        entry.withdrawalReason = cleanReason || 'Event cancelled'
        entry.withdrawnBy = actor._id
        await entry.save({ session })
        if (entry.team) {
          const team = await inSession(Team.findById(entry.team), session)
          if (team?.locked) { team.locked = false; await team.save({ session }) }
        }
      }
      if (wasActive || refundChanged) {
        await createNotices({
          recipients: entry.rosterSnapshot.map(m => m.participant), eventCode: event.code,
          action: 'Event cancelled', reason: cleanReason, entry: entry._id,
          createdAt: festival.clock, session,
        })
      }
    }
    await audit({ event, eventCode: event.code, action: 'Event cancelled', actor, at: festival.clock, after: { reason: cleanReason }, session })
    await settleWaitingEntries(festival.clock, session)
    return { code: event.code, cancelled: true, duplicate: false }
  })
}

// ---- Attendance ----
export async function openAttendance({ actor, code }) {
  return withRegistrationTransaction(async ({ session }) => {
    const festival = await getFestival(session)
    const event = await inSession(Event.findOne({ code, organizer: actor._id }), session)
    if (!event) throw task3Error(404, 'Event not found.')
    if (event.cancelled) throw task3Error(400, 'A cancelled event has no attendance.')
    if (festival.clock < event.closing) throw task3Error(400, 'Attendance opens after registration closes.')
    const allocation = await inSession(Allocation.findOne({ event: event._id }), session)
    if (!allocation) throw task3Error(400, 'Schedule this event before opening attendance.')
    if (allocation.attendanceOpenedAt) return { code, opened: true, duplicate: true }
    allocation.attendanceOpenedAt = festival.clock
    await allocation.save({ session })
    const confirmed = await inSession(Entry.find({ event: event._id, status: 'Confirmed' }), session)
    for (const entry of confirmed) {
      await ensureInvoice(entry, event, session)
      for (const member of entry.rosterSnapshot) {
        await Attendance.updateOne(
          { event: event._id, entry: entry._id, participant: member.participant },
          { $setOnInsert: { present: null } }, { upsert: true, session },
        )
      }
    }
    await audit({ event, eventCode: code, action: 'Attendance opened', actor, at: festival.clock, session })
    return { code, opened: true, duplicate: false }
  })
}

export async function getAttendance({ actor, code }) {
  const event = await Event.findOne({ code, organizer: actor._id })
  if (!event) throw task3Error(404, 'Event not found.')
  const allocation = await Allocation.findOne({ event: event._id })
  const entries = await Entry.find({ event: event._id, status: 'Confirmed' })
  const rows = []
  for (const entry of entries) {
    const invoice = await Invoice.findOne({ entry: entry._id })
    const statement = invoice ? await invoiceStatement(invoice) : null
    const marks = await Attendance.find({ entry: entry._id })
    rows.push({
      entryId: idOf(entry._id), settled: statement ? statement.settled : false,
      roster: entry.rosterSnapshot.map(member => ({
        participantId: idOf(member.participant), name: member.name, role: member.role,
        present: marks.find(m => idOf(m.participant) === idOf(member.participant))?.present ?? null,
      })),
    })
  }
  return {
    code, attendanceOpenedAt: allocation?.attendanceOpenedAt ?? null,
    attendanceFinalAt: allocation?.attendanceFinalAt ?? null, entries: rows,
  }
}

export async function markAttendance({ actor, code, entryId, participantId, present }) {
  return withRegistrationTransaction(async ({ session }) => {
    const festival = await getFestival(session)
    const event = await inSession(Event.findOne({ code, organizer: actor._id }), session)
    if (!event) throw task3Error(404, 'Event not found.')
    const allocation = await inSession(Allocation.findOne({ event: event._id }), session)
    if (!allocation?.attendanceOpenedAt) throw task3Error(400, 'Attendance is not open.')
    if (allocation.attendanceFinalAt) throw task3Error(409, 'Final attendance cannot be revised.')
    const entry = await inSession(Entry.findOne({ _id: entryId, event: event._id, status: 'Confirmed' }), session)
    if (!entry) throw task3Error(404, 'Confirmed entry not found.')
    if (!entry.rosterSnapshot.some(m => idOf(m.participant) === String(participantId))) {
      throw task3Error(400, 'That participant is not on this entry roster.')
    }
    if (present === true) {
      const invoice = await ensureInvoice(entry, event, session)
      const statement = await invoiceStatement(invoice, session)
      if (!statement.settled) throw task3Error(409, 'Only members of fully settled entries may be marked present.')
    }
    await Attendance.updateOne(
      { event: event._id, entry: entry._id, participant: participantId },
      { $set: { present: Boolean(present) } }, { upsert: true, session },
    )
    await audit({ event, eventCode: code, action: 'Attendance marked', actor, at: festival.clock, after: { entryId, participantId, present: Boolean(present) }, session })
    return { marked: true }
  })
}

export async function finalizeAttendance({ actor, code }) {
  return withRegistrationTransaction(async ({ session }) => {
    const festival = await getFestival(session)
    const event = await inSession(Event.findOne({ code, organizer: actor._id }), session)
    if (!event) throw task3Error(404, 'Event not found.')
    const allocation = await inSession(Allocation.findOne({ event: event._id }), session)
    if (!allocation?.attendanceOpenedAt) throw task3Error(400, 'Attendance is not open.')
    if (allocation.attendanceFinalAt) return { code, final: true, duplicate: true }
    const entries = await inSession(Entry.find({ event: event._id, status: 'Confirmed' }), session)
    for (const entry of entries) {
      for (const member of entry.rosterSnapshot) {
        const mark = await inSession(Attendance.findOne({ entry: entry._id, participant: member.participant }), session)
        if (!mark || mark.present === null) {
          throw task3Error(409, `Every confirmed member needs a present/absent decision (missing: ${member.name}).`)
        }
      }
    }
    allocation.attendanceFinalAt = festival.clock
    await allocation.save({ session })
    await audit({ event, eventCode: code, action: 'Attendance finalized', actor, at: festival.clock, session })
    return { code, final: true, duplicate: false }
  })
}

// ---- Judges, evaluation, ranking ----
export async function assignJudges({ actor, code, judgeIds }) {
  return withRegistrationTransaction(async ({ session }) => {
    const festival = await getFestival(session)
    const event = await inSession(Event.findOne({ code, organizer: actor._id }), session)
    if (!event) throw task3Error(404, 'Event not found.')
    if (event.format !== 'Competition') throw task3Error(400, 'Workshops have no judges or scores.')
    const allocation = await inSession(Allocation.findOne({ event: event._id }), session)
    if (!allocation) throw task3Error(400, 'Schedule this competition before assigning judges.')
    if (allocation.judgesFixed) throw task3Error(409, 'Judge assignments are fixed once the first evaluation is submitted.')
    const ids = [...new Set((judgeIds || []).map(String))]
    if (ids.length !== 3) throw task3Error(400, 'Exactly three distinct judges are required.')
    const judges = await inSession(User.find({ _id: { $in: ids }, role: 'Judge' }), session)
    if (judges.length !== 3) throw task3Error(400, 'Every selected judge must have a Judge account.')
    const others = await inSession(Allocation.find({ event: { $ne: event._id }, judges: { $in: ids } }), session)
    for (const other of others) {
      if (sessionsOverlap(allocation, other)) {
        const otherEvent = await inSession(Event.findById(other.event), session)
        if (otherEvent && !otherEvent.cancelled) {
          throw task3Error(409, `A selected judge is already booked for overlapping session ${otherEvent.code}.`, {
            conflicts: [{ type: 'judge', eventCode: otherEvent.code }],
          })
        }
      }
    }
    const before = (allocation.judges || []).map(idOf)
    allocation.judges = ids
    await allocation.save({ session })
    await audit({ event, eventCode: code, action: 'Judges assigned', actor, at: festival.clock, before, after: ids, session })
    return { code, judges: judges.map(j => ({ id: idOf(j._id), name: j.name, email: j.email })) }
  })
}

export async function listJudges() {
  const judges = await User.find({ role: 'Judge' }).sort({ name: 1 })
  return judges.map(j => ({ id: idOf(j._id), name: j.name, email: j.email }))
}

async function eligibleTeams(event, session) {
  const entries = await inSession(Entry.find({ event: event._id, status: 'Confirmed' }), session)
  const rows = []
  for (const entry of entries) {
    const marks = await inSession(Attendance.find({ entry: entry._id, present: true }), session)
    const captain = entry.rosterSnapshot.find(m => m.role === 'Captain')
    const qualifies = teamQualifies({
      rosterSize: entry.rosterSnapshot.length,
      presentIds: marks.map(m => m.participant),
      captainId: captain?.participant,
    })
    const team = entry.team ? await inSession(Team.findById(entry.team), session) : null
    rows.push({
      entry, teamName: team?.name ?? '', qualifies,
      reason: qualifies ? '' : 'Captain and at least 75% of the submitted roster must be present.',
    })
  }
  return rows
}

export async function judgeAssignments(judgeId) {
  const festival = await getFestival()
  const allocations = await Allocation.find({ judges: judgeId })
  const rows = []
  for (const allocation of allocations) {
    const event = await Event.findById(allocation.event)
    if (!event || event.cancelled) continue
    const venue = await Venue.findById(allocation.venue)
    const teams = allocation.attendanceFinalAt ? await eligibleTeams(event) : []
    const evaluations = await Evaluation.find({ event: event._id, judge: judgeId })
    rows.push({
      code: event.code, title: event.title,
      allocation: serializeAllocation(allocation, venue),
      attendanceFinal: Boolean(allocation.attendanceFinalAt),
      teams: teams.map(({ entry, teamName, qualifies, reason }) => {
        const evaluation = evaluations.find(e => idOf(e.entry) === idOf(entry._id))
        return {
          entryId: idOf(entry._id), teamName, qualifies, reason,
          roster: entry.rosterSnapshot.map(m => ({ name: m.name, role: m.role })),
          myEvaluation: evaluation ? {
            status: evaluation.status, design: evaluation.design,
            execution: evaluation.execution, impact: evaluation.impact,
          } : null,
        }
      }),
      progress: {
        submitted: evaluations.filter(e => e.status === 'Submitted').length,
        eligible: teams.filter(t => t.qualifies).length,
      },
      clock: festival.clock,
    })
  }
  return rows
}

export async function saveEvaluation({ actor, code, entryId, design, execution, impact, submit }) {
  return withRegistrationTransaction(async ({ session }) => {
    const festival = await getFestival(session)
    const event = await inSession(Event.findOne({ code }), session)
    if (!event) throw task3Error(404, 'Event not found.')
    const allocation = await inSession(Allocation.findOne({ event: event._id, judges: actor._id }), session)
    if (!allocation) throw task3Error(403, 'You are not assigned to this competition.')
    if (!allocation.attendanceFinalAt) throw task3Error(409, 'Scores open after attendance is final.')
    const published = await inSession(Publication.findOne({ event: event._id }), session)
    if (published) throw task3Error(409, 'Results are published; ordinary edits are locked.')
    const teams = await eligibleTeams(event, session)
    const team = teams.find(t => idOf(t.entry._id) === String(entryId))
    if (!team) throw task3Error(404, 'Team entry not found.')
    if (!team.qualifies) throw task3Error(409, `This team is excluded: ${team.reason}`)
    const scores = { design, execution, impact }
    for (const [label, value] of Object.entries(scores)) {
      if (value !== null && value !== undefined && (!Number.isInteger(value) || value < 0 || value > 100)) {
        throw task3Error(400, `${label} score must be a whole number from 0 to 100.`)
      }
    }
    if (submit && Object.values(scores).some(v => v === null || v === undefined)) {
      throw task3Error(400, 'A submission requires Design, Execution and Impact scores.')
    }
    let evaluation = await inSession(Evaluation.findOne({ event: event._id, entry: entryId, judge: actor._id }), session)
    if (!evaluation) evaluation = new Evaluation({ event: event._id, entry: entryId, judge: actor._id })
    if (submit) {
      evaluation.design = design; evaluation.execution = execution; evaluation.impact = impact
      evaluation.status = 'Submitted'
      evaluation.submittedAt = festival.clock
      evaluation.versions.push({ design, execution, impact, submittedAt: festival.clock })
      if (!allocation.judgesFixed) { allocation.judgesFixed = true; await allocation.save({ session }) }
    } else if (evaluation.status !== 'Submitted') {
      evaluation.design = design ?? evaluation.design
      evaluation.execution = execution ?? evaluation.execution
      evaluation.impact = impact ?? evaluation.impact
    } else {
      // Unfinished revision never replaces a submitted score: keep draft aside.
      evaluation.design = evaluation.design
    }
    await evaluation.save({ session })
    await audit({ event, eventCode: code, action: submit ? 'Evaluation submitted' : 'Evaluation draft saved', actor, at: festival.clock, after: { entryId, ...scores }, session })
    return { status: evaluation.status, design: evaluation.design, execution: evaluation.execution, impact: evaluation.impact }
  })
}

async function computeRankings(event, session, certified = {}) {
  const teams = (await eligibleTeams(event, session)).filter(t => t.qualifies)
  const rows = []
  for (const { entry, teamName } of teams) {
    const evaluations = await inSession(Evaluation.find({ event: event._id, entry: entry._id, status: 'Submitted' }), session)
    if (evaluations.length < 3) return { complete: false, rows: [] }
    const average = key => evaluations.reduce((sum, e) => sum + e[key], 0) / evaluations.length
    const row = {
      entryId: idOf(entry._id), teamName, submitSeq: entry.submitSeq,
      design: average('design'), execution: average('execution'), impact: average('impact'),
    }
    for (const [key, value] of Object.entries(certified[idOf(entry._id)] || {})) row[key] = value
    rows.push(row)
  }
  return { complete: true, rows: rankTeams(rows) }
}

export async function publishResults({ actor, code }) {
  return withRegistrationTransaction(async ({ session }) => {
    const festival = await getFestival(session)
    const event = await inSession(Event.findOne({ code, organizer: actor._id }), session)
    if (!event) throw task3Error(404, 'Event not found.')
    if (event.format !== 'Competition') throw task3Error(400, 'Workshops have no results to publish.')
    const existing = await inSession(Publication.find({ event: event._id }).sort({ version: -1 }), session)
    if (existing.length) return { version: existing[0].version, duplicate: true }
    const { complete, rows } = await computeRankings(event, session)
    if (!rows.length) throw task3Error(409, 'At least one team must qualify before publication.')
    if (!complete) throw task3Error(409, 'Every eligible team needs three submitted evaluations first.')
    const [publication] = await Publication.create([{
      event: event._id, version: 1, publishedAt: festival.clock, publishedBy: actor._id,
      rankings: rows.map(r => ({
        entry: r.entryId, teamName: r.teamName, rank: r.rank,
        designAverage: r.designAverage, executionAverage: r.executionAverage,
        impactAverage: r.impactAverage, total: r.totalDisplay,
      })),
    }], { session })
    for (const row of rows) {
      const entry = await inSession(Entry.findById(row.entryId), session)
      await createNotices({
        recipients: entry.rosterSnapshot.map(m => m.participant), eventCode: code,
        action: 'Results published', entry: entry._id, createdAt: festival.clock, session,
      })
    }
    await audit({ event, eventCode: code, action: 'Results published', actor, at: festival.clock, after: { version: 1 }, session })
    return { version: publication.version, duplicate: false }
  })
}

export async function getResults({ code, version, viewer }) {
  const event = await Event.findOne({ code, published: true })
  if (!event) throw task3Error(404, 'Event not found.')
  const publications = await Publication.find({ event: event._id }).sort({ version: 1 })
  const excluded = (await eligibleTeams(event)).filter(t => !t.qualifies)
    .map(({ entry, teamName, reason }) => ({
      entryId: idOf(entry._id), teamName, reason,
      mine: viewer ? entry.rosterSnapshot.some(m => idOf(m.participant) === idOf(viewer._id)) : false,
    }))
  if (!publications.length) return { code, published: false, versions: [], rankings: [], excluded }
  const chosen = version
    ? publications.find(p => p.version === Number(version))
    : publications[publications.length - 1]
  if (!chosen) throw task3Error(404, 'Publication version not found.')
  const rankings = []
  for (const row of chosen.rankings) {
    const entry = await Entry.findById(row.entry)
    rankings.push({
      entryId: idOf(row.entry), teamName: row.teamName, rank: row.rank,
      designAverage: row.designAverage, executionAverage: row.executionAverage,
      impactAverage: row.impactAverage, total: row.total,
      mine: viewer && entry ? entry.rosterSnapshot.some(m => idOf(m.participant) === idOf(viewer._id)) : false,
      captainId: entry ? idOf(entry.entrant) : null,
    })
  }
  return {
    code, published: true, version: chosen.version, publishedAt: chosen.publishedAt,
    firstPublishedAt: publications[0].publishedAt,
    versions: publications.map(p => p.version), rankings, excluded,
  }
}

export async function submitAppeal({ actor, code, criterion, grounds }) {
  return withRegistrationTransaction(async ({ session }) => {
    const festival = await getFestival(session)
    const event = await inSession(Event.findOne({ code }), session)
    if (!event) throw task3Error(404, 'Event not found.')
    const publications = await inSession(Publication.find({ event: event._id }).sort({ version: 1 }), session)
    if (!publications.length) throw task3Error(409, 'Results are not published yet.')
    if (!appealWindowOpen(publications[0].publishedAt, festival.clock)) {
      throw task3Error(409, 'The 12 festival-hour appeal window has closed.')
    }
    if (!['design', 'execution', 'impact'].includes(criterion)) throw task3Error(400, 'Criterion is invalid.')
    const cleanGrounds = String(grounds ?? '').trim()
    if (!cleanGrounds) throw task3Error(400, 'Written grounds are required.')
    const latest = publications[publications.length - 1]
    const ranked = latest.rankings.find(row => row.entry)
    const entries = await inSession(Entry.find({ event: event._id, entrant: actor._id, status: 'Confirmed' }), session)
    const entry = entries.find(e => latest.rankings.some(r => idOf(r.entry) === idOf(e._id)))
    if (!entry) throw task3Error(403, 'Only the recorded captain of a ranked team may appeal.')
    const existing = await inSession(Appeal.findOne({ event: event._id, entry: entry._id, criterion }), session)
    if (existing) throw task3Error(409, 'One appeal per criterion per competition is allowed.')
    const [appeal] = await Appeal.create([{
      event: event._id, entry: entry._id, captain: actor._id, criterion,
      grounds: cleanGrounds, submittedAt: festival.clock, basedOnVersion: latest.version,
    }], { session })
    await audit({ event, eventCode: code, action: 'Appeal submitted', actor, at: festival.clock, after: { criterion, grounds: cleanGrounds }, session })
    return { appealId: idOf(appeal._id), status: appeal.status }
  })
}

export async function listAppeals() {
  const appeals = await Appeal.find({}).sort({ submittedAt: 1 })
  const rows = []
  for (const appeal of appeals) {
    const event = await Event.findById(appeal.event)
    rows.push({
      id: idOf(appeal._id), eventCode: event?.code ?? '', entryId: idOf(appeal.entry),
      criterion: appeal.criterion, grounds: appeal.grounds, submittedAt: appeal.submittedAt,
      basedOnVersion: appeal.basedOnVersion, status: appeal.status,
      rulingReason: appeal.rulingReason, certifiedScore: appeal.certifiedScore,
    })
  }
  return rows
}

export async function ruleAppeal({ actor, appealId, decision, reason, certifiedScore, reviewedVersion }) {
  return withRegistrationTransaction(async ({ session }) => {
    const festival = await getFestival(session)
    if (!mongoose.isValidObjectId(appealId)) throw task3Error(400, 'Appeal id is invalid.')
    const appeal = await inSession(Appeal.findById(appealId), session)
    if (!appeal) throw task3Error(404, 'Appeal not found.')
    if (appeal.status !== 'Pending') return { status: appeal.status, duplicate: true }
    const event = await inSession(Event.findById(appeal.event), session)
    const publications = await inSession(Publication.find({ event: event._id }).sort({ version: 1 }), session)
    const latest = publications[publications.length - 1]
    if (Number(reviewedVersion) !== latest.version) {
      throw task3Error(409, 'This decision is based on a superseded ranking; review the current version first.', { currentVersion: latest.version })
    }
    const cleanReason = String(reason ?? '').trim()
    if (!cleanReason) throw task3Error(400, 'A ruling reason is required.')
    if (!['Accepted', 'Rejected'].includes(decision)) throw task3Error(400, 'Decision must be Accepted or Rejected.')
    const beforeRankings = latest.rankings.map(r => ({ entry: idOf(r.entry), rank: r.rank, total: r.total }))
    appeal.status = decision
    appeal.rulingReason = cleanReason
    appeal.ruledAt = festival.clock
    appeal.ruledBy = actor._id
    let newVersion = null
    if (decision === 'Accepted') {
      if (!Number.isInteger(certifiedScore) || certifiedScore < 0 || certifiedScore > 100) {
        throw task3Error(400, 'Certified score must be a whole number from 0 to 100.')
      }
      const currentRow = latest.rankings.find(r => idOf(r.entry) === idOf(appeal.entry))
      const currentAverage = currentRow[`${appeal.criterion}Average`]
      if (certifiedScore === currentAverage) throw task3Error(400, 'Certified score must differ from the disputed average.')
      appeal.certifiedScore = certifiedScore
      // Rebuild averages from judge records, then apply all accepted certified scores.
      const accepted = await inSession(Appeal.find({ event: event._id, status: 'Accepted' }), session)
      const certified = {}
      for (const item of [...accepted, appeal]) {
        certified[idOf(item.entry)] = { ...(certified[idOf(item.entry)] || {}), [item.criterion]: item.certifiedScore }
      }
      const { rows } = await computeRankings(event, session, certified)
      newVersion = latest.version + 1
      await Publication.create([{
        event: event._id, version: newVersion, publishedAt: festival.clock, publishedBy: actor._id,
        rankings: rows.map(r => ({
          entry: r.entryId, teamName: r.teamName, rank: r.rank,
          designAverage: r.designAverage, executionAverage: r.executionAverage,
          impactAverage: r.impactAverage, total: r.totalDisplay,
        })),
      }], { session })
      const changed = rows.filter(row => {
        const before = beforeRankings.find(b => b.entry === row.entryId)
        return !before || before.rank !== row.rank || before.total !== row.totalDisplay
      })
      const notified = new Set([idOf(appeal.entry), ...changed.map(r => r.entryId)])
      for (const entryId of notified) {
        const entry = await inSession(Entry.findById(entryId), session)
        if (entry) await createNotices({
          recipients: entry.rosterSnapshot.map(m => m.participant), eventCode: event.code,
          action: 'Appeal ruling published', reason: cleanReason, entry: entry._id,
          createdAt: festival.clock, session,
        })
      }
    } else {
      const entry = await inSession(Entry.findById(appeal.entry), session)
      if (entry) await createNotices({
        recipients: [appeal.captain], eventCode: event.code,
        action: 'Appeal rejected', reason: cleanReason, entry: entry._id,
        createdAt: festival.clock, session,
      })
    }
    appeal.rulings.push({
      status: decision, reason: cleanReason, certifiedScore: appeal.certifiedScore,
      basedOnVersion: latest.version, ruledAt: festival.clock, ruledBy: actor._id,
    })
    await appeal.save({ session })
    await audit({ event, eventCode: event.code, action: `Appeal ${decision.toLowerCase()}`, actor, at: festival.clock, before: beforeRankings, after: { criterion: appeal.criterion, certifiedScore: appeal.certifiedScore, newVersion }, session })
    return { status: appeal.status, newVersion, duplicate: false }
  })
}

// ---- Reports + audit ----
export async function adminReports({ organizerId = '', eventCode = '' } = {}) {
  await backfillInvoices()
  let events = await Event.find({})
  if (organizerId) events = events.filter(e => idOf(e.organizer) === String(organizerId))
  if (eventCode) events = events.filter(e => e.code === String(eventCode).toUpperCase())
  const rows = []
  for (const event of events) {
    const entries = await Entry.find({ event: event._id })
    const counts = { Confirmed: 0, Waiting: 0, Withdrawn: 0, Expired: 0 }
    for (const entry of entries) counts[entry.status] = (counts[entry.status] || 0) + 1
    const payments = await Payment.find({ event: event._id, status: 'Verified' })
    const receipts = payments.reduce((sum, p) => sum + p.amount, 0)
    const installments = await RefundInstallment.find({ event: event._id })
    const refundsPaid = installments.reduce((sum, i) => sum + i.amount, 0)
    const invoices = await Invoice.find({ event: event._id })
    let refundsOutstanding = 0
    for (const invoice of invoices) {
      const paid = installments.filter(i => idOf(i.invoice) === idOf(invoice._id)).reduce((s, i) => s + i.amount, 0)
      refundsOutstanding += Math.max(0, invoice.refundEntitlement - paid)
    }
    rows.push({
      eventCode: event.code, organizerId: idOf(event.organizer), counts,
      verifiedReceipts: receipts, refundsPaid, refundsOutstanding,
      netCashRetained: receipts - refundsPaid,
    })
  }
  const totals = rows.reduce((acc, row) => ({
    verifiedReceipts: acc.verifiedReceipts + row.verifiedReceipts,
    refundsPaid: acc.refundsPaid + row.refundsPaid,
    refundsOutstanding: acc.refundsOutstanding + row.refundsOutstanding,
    netCashRetained: acc.netCashRetained + row.netCashRetained,
  }), { verifiedReceipts: 0, refundsPaid: 0, refundsOutstanding: 0, netCashRetained: 0 })
  return { rows, totals }
}

export async function listAudit({ eventCode = '', action = '' } = {}) {
  const query = {}
  if (eventCode) query.eventCode = String(eventCode).toUpperCase()
  if (action) query.action = { $regex: action, $options: 'i' }
  const rows = await AuditLog.find(query).sort({ at: -1, _id: -1 }).limit(200)
  return rows.map(row => ({
    id: idOf(row._id), eventCode: row.eventCode, action: row.action,
    actor: row.actorLabel, at: row.at, before: row.before, after: row.after,
  }))
}

export { displayScore, weightedTotal }
