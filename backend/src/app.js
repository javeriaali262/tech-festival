import bcrypt from 'bcrypt'
import cookieParser from 'cookie-parser'
import express from 'express'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import { Event, Festival, User } from './models.js'
import {
  assertCompetitionLimit, canAccessEvent, catalogEvents, eventState, hasRole,
  parsePakistanDate, parsePakistanDateTime, pakistanDateString, RuleError, validateEventInput,
} from './domain.js'
import {
  getEventParticipation, getOrganizerEventRegistrations, listParticipantEntries, registerEntry,
  serializeEntry, withdrawEntry,
} from './registrationService.js'
import {
  createTeam, getTeamView, inviteToTeam, leaveTeam, listParticipantTeams,
  listParticipantInvitations, respondToInvitation, revokeInvitation, transferCaptaincy,
} from './teamService.js'
import { processClosingsBetween } from './clockService.js'
import {
  adminReports, adminStatementLookup, allocateEvent, assignJudges, cancelEvent,
  decidePayment, finalizeAttendance, getAllocation, getAttendance, getProgram,
  getResults, judgeAssignments, listAppeals, listAudit, listJudges,
  listPendingPayments, listVenues, markAttendance, mySessions, myStatements,
  openAttendance, payRefundInstallment, publishResults, ruleAppeal,
  saveEvaluation, submitAppeal, submitPayment, upsertVenue,
} from './task3Service.js'
import {
  countUnreadNotices, listNotices, markAllNoticesRead, markNoticeRead,
} from './noticeService.js'

const app = express()
const cookieName = 'utf_session'
const isProduction = process.env.NODE_ENV === 'production'
const cookieOptions = { httpOnly: true, secure: isProduction || process.env.COOKIE_SECURE === 'true', sameSite: 'strict', path: '/' }
app.disable('x-powered-by')
app.use(express.json({ limit: '100kb' }))
app.use(cookieParser())
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})

function publicUser(user) {
  return { id: String(user._id), name: user.name, email: user.email, role: user.role, university: user.university, division: user.division }
}

function publicFestival(festival) {
  if (!festival) return null
  return {
    title: festival.title,
    firstDate: pakistanDateString(festival.firstDate),
    clock: festival.clock.toISOString(),
    datesLocked: festival.datesLocked,
  }
}

function serializeEvent(event, clock, withOrganizer = false) {
  const result = {
    code: event.code, title: event.title, description: event.description, format: event.format,
    capacity: event.capacity, fee: event.fee, opening: event.opening.toISOString(),
    closing: event.closing.toISOString(), published: event.published, cancelled: Boolean(event.cancelled), state: eventState(event, clock),
  }
  if (withOrganizer && event.organizer) result.organizer = { name: event.organizer.name }
  return result
}

function fail(res, status, message) { return res.status(status).json({ error: message }) }
function asyncRoute(handler) { return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next) }
function requireAuth(req, res, next) {
  const token = req.cookies[cookieName]
  if (!token) return fail(res, 401, 'Please sign in to continue.')
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET)
    User.findById(payload.sub).then(user => {
      if (!user) return fail(res, 401, 'Your session is no longer valid. Please sign in again.')
      req.user = user
      next()
    }).catch(next)
  } catch {
    return fail(res, 401, 'Your session is invalid. Please sign in again.')
  }
}
async function optionalUser(req) {
    const token = req.cookies[cookieName]
    if (!token) return null
    let payload
    try {
      payload = jwt.verify(token, process.env.JWT_SECRET)
    } catch {
      return null
    }
    return User.findById(payload.sub)
  }
  async function optionalParticipant(req) {
    const user = await optionalUser(req)
    return user?.role === 'Participant' ? user : null
}
function requireRole(...roles) {
  return (req, res, next) => {
    if (!hasRole(req.user, roles)) return fail(res, 403, 'Your account does not have permission to perform this action.')
    next()
  }
}
function setSession(res, user) {
  const token = jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET, { expiresIn: '12h' })
  res.cookie(cookieName, token, { ...cookieOptions, maxAge: 12 * 60 * 60 * 1000 })
}
function normalizeEmail(email) {
  if (typeof email !== 'string' || !email.trim()) throw httpError(400, 'Email is required.')
  return email.trim().toLowerCase()
}
function requireText(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw httpError(400, `${label} is required.`)
  return value.trim()
}
function normalizeUserError(error) {
  if (error?.code === 11000) return 'That email address or event code is already in use.'
  if (error?.name === 'ValidationError') return Object.values(error.errors).map(item => item.message).join(' ')
  return error.message || 'The request could not be completed.'
}
function httpError(status, message) { const error = new Error(message); error.status = status; return error }
async function getFestival() {
  const festival = await Festival.findById('festival')
  if (!festival) throw httpError(503, 'Festival setup is not complete. Run the seed script.')
  return festival
}
function festivalMidnight(firstDate) {
  const value = new Date(firstDate)
  return value
}
async function scheduleTransaction(action, organizerId = null) {
  const session = await mongoose.startSession()
  let result
  try {
    await session.withTransaction(async () => {
      if (organizerId) {
        const owner = await User.findOneAndUpdate(
          { _id: organizerId, role: 'Organizer' },
          { $inc: { competitionRevision: 1 } },
          { new: true, session },
        )
        if (!owner) throw httpError(403, 'Only the owning organizer may manage this event.')
      }
      const festival = await Festival.findByIdAndUpdate(
        'festival', { $inc: { scheduleRevision: 1 } }, { new: true, session },
      )
      if (!festival) throw httpError(503, 'Festival setup is not complete. Run the seed script.')
      result = await action(session, festival)
    })
    return result
  } finally {
    await session.endSession()
  }
}

app.get('/api/health', (req, res) => res.json({ status: 'ok' }))
app.get('/api/festival', asyncRoute(async (req, res) => res.json({ festival: publicFestival(await getFestival()) })))
app.get('/api/auth/me', asyncRoute(async (req, res) => {
  const token = req.cookies[cookieName]
  if (!token) return res.json({ user: null })
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET)
    const user = await User.findById(payload.sub)
    return res.json({ user: user ? publicUser(user) : null })
  } catch {
    return res.json({ user: null })
  }
}))
app.post('/api/auth/register', asyncRoute(async (req, res) => {
  const name = requireText(req.body.name, 'Name')
  const email = normalizeEmail(req.body.email)
  const password = requireText(req.body.password, 'Password')
  const university = requireText(req.body.university, 'University')
  const division = req.body.division
  if (password.length < 8) return fail(res, 400, 'Password must be at least 8 characters.')
  if (!['A', 'B', 'C'].includes(division)) return fail(res, 400, 'Academic division must be A, B or C.')
  const user = await User.create({ name, email, passwordHash: await bcrypt.hash(password, 12), role: 'Participant', university, division })
  setSession(res, user)
  res.status(201).json({ user: publicUser(user) })
}))
app.post('/api/auth/login', asyncRoute(async (req, res) => {
  const email = normalizeEmail(req.body.email)
  const password = requireText(req.body.password, 'Password')
  const user = await User.findOne({ email }).select('+passwordHash')
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) return fail(res, 401, 'Email or password is incorrect.')
  setSession(res, user)
  res.json({ user: publicUser(user) })
}))
app.post('/api/auth/logout', (req, res) => {
  res.clearCookie(cookieName, cookieOptions)
  res.json({ message: 'Signed out.' })
})

app.get('/api/home', asyncRoute(async (req, res) => {
  const festival = await getFestival()
  const events = await Event.find({ published: true }).populate('organizer', 'name')
  const deadlines = events.filter(event => event.closing > festival.clock)
    .sort((a, b) => a.closing - b.closing || (a.code < b.code ? 1 : a.code > b.code ? -1 : 0))
    .slice(0, 3)
  res.json({
    totalPublished: events.length,
    deadlines: deadlines.map(event => serializeEvent(event, festival.clock)),
  })
}))
app.get('/api/events', asyncRoute(async (req, res) => {
  const festival = await getFestival()
  const options = {
    search: String(req.query.search ?? ''), format: String(req.query.format ?? ''),
    state: String(req.query.state ?? ''), sort: String(req.query.sort ?? 'default'),
    page: req.query.page, limit: 6,
  }
  if (options.format && !['Workshop', 'Competition'].includes(options.format)) return fail(res, 400, 'Format filter is invalid.')
  if (options.state && !['Open', 'Closed', 'Upcoming'].includes(options.state)) return fail(res, 400, 'State filter is invalid.')
  if (!['default', 'fee-asc', 'fee-desc', 'closing-asc', 'closing-desc'].includes(options.sort)) return fail(res, 400, 'Sort option is invalid.')
  const events = await Event.find({ published: true })
  const result = catalogEvents(events, { ...options, clock: festival.clock })
  const participant = await optionalParticipant(req)
  const participation = await getEventParticipation(result.events, participant?._id)
  res.json({
    ...result,
    events: result.events.map(event => ({
      ...serializeEvent(event, festival.clock),
      ...participation.get(String(event._id)),
    })),
  })
}))
app.get('/api/events/:code', asyncRoute(async (req, res) => {
  const festival = await getFestival()
  const event = await Event.findOne({ code: req.params.code }).populate('organizer', 'name')
  if (!event) return fail(res, 404, 'Event not found.')
  const user = await optionalUser(req)
  if (!canAccessEvent(user, event)) return fail(res, 404, 'Event not found.')
  const participationMap = await getEventParticipation(
    [event], user?.role === 'Participant' ? user._id : null,
  )
  const participation = participationMap.get(String(event._id))
  res.json({ event: { ...serializeEvent(event, festival.clock, true), ...participation } })
}))
app.post('/api/events/:code/entries', requireAuth, requireRole('Participant'), asyncRoute(async (req, res) => {
  const result = await registerEntry({
    code: req.params.code,
    actor: req.user,
    teamId: req.body?.teamId,
  })
  res.status(result.duplicate ? 200 : 201).json({
    entry: serializeEntry(result.entry, result.event),
    duplicate: result.duplicate,
  })
}))
app.post('/api/events/:code/teams', requireAuth, requireRole('Participant'), asyncRoute(async (req, res) => {
  const result = await createTeam({
    code: req.params.code,
    actor: req.user,
    name: req.body?.name,
  })
  res.status(201).json({ team: await getTeamView(result.team._id, req.user._id) })
}))

app.get('/api/participant/dashboard', requireAuth, requireRole('Participant'), asyncRoute(async (req, res) => {
  const festival = await getFestival()
  const events = await Event.find({ published: true })
  res.json({ user: publicUser(req.user), clock: festival.clock.toISOString(), openEvents: events.filter(event => eventState(event, festival.clock) === 'Open').map(event => serializeEvent(event, festival.clock)) })
}))
app.get('/api/participant/entries', requireAuth, requireRole('Participant'), asyncRoute(async (req, res) => {
  res.json({ entries: await listParticipantEntries(req.user._id) })
}))
app.get('/api/participant/teams', requireAuth, requireRole('Participant'), asyncRoute(async (req, res) => {
  res.json(await listParticipantTeams(req.user._id))
}))
app.get('/api/participant/invitations', requireAuth, requireRole('Participant'), asyncRoute(async (req, res) => {
  res.json(await listParticipantInvitations(req.user._id))
}))
app.get('/api/participant/teams/:id', requireAuth, requireRole('Participant'), asyncRoute(async (req, res) => {
  res.json({ team: await getTeamView(req.params.id, req.user._id) })
}))
app.post('/api/participant/teams/:id/invitations', requireAuth, requireRole('Participant'), asyncRoute(async (req, res) => {
  const result = await inviteToTeam({
    teamId: req.params.id,
    actor: req.user,
    email: req.body?.email,
  })
  res.status(result.duplicate ? 200 : 201).json({
    invitation: { id: String(result.invitation._id), outcome: result.invitation.outcome },
    duplicate: result.duplicate,
  })
}))
app.post('/api/participant/invitations/:id/revoke', requireAuth, requireRole('Participant'), asyncRoute(async (req, res) => {
  const result = await revokeInvitation({ invitationId: req.params.id, actor: req.user })
  res.json({ changed: result.changed, outcome: result.invitation.outcome })
}))
app.post('/api/participant/invitations/:id/respond', requireAuth, requireRole('Participant'), asyncRoute(async (req, res) => {
  const result = await respondToInvitation({
    invitationId: req.params.id,
    actor: req.user,
    outcome: req.body?.outcome,
  })
  res.json({ changed: result.changed, outcome: result.invitation.outcome })
}))
app.post('/api/participant/teams/:id/leave', requireAuth, requireRole('Participant'), asyncRoute(async (req, res) => {
  const result = await leaveTeam({ teamId: req.params.id, actor: req.user })
  res.json({ left: true, teamId: String(result.team._id) })
}))
app.post('/api/participant/teams/:id/transfer-captaincy', requireAuth, requireRole('Participant'), asyncRoute(async (req, res) => {
  const result = await transferCaptaincy({
    teamId: req.params.id,
    actor: req.user,
    captainId: req.body?.captainId,
  })
  res.json({ team: await getTeamView(result.team._id, req.user._id) })
}))
app.post('/api/entries/:id/withdraw', requireAuth, asyncRoute(async (req, res) => {
  const result = await withdrawEntry({
    id: req.params.id,
    actor: req.user,
    reason: req.body?.reason,
  })
  res.json({
    entry: serializeEntry(result.entry, result.event),
    changed: result.changed,
  })
}))
app.patch('/api/participant/profile', requireAuth, requireRole('Participant'), asyncRoute(async (req, res) => {
  const name = requireText(req.body.name, 'Name')
  const university = requireText(req.body.university, 'University')
  const user = await User.findOneAndUpdate({ _id: req.user._id, role: 'Participant' }, { $set: { name, university } }, { new: true, runValidators: true })
  res.json({ user: publicUser(user) })
}))

app.get('/api/organizer/dashboard', requireAuth, requireRole('Organizer'), asyncRoute(async (req, res) => {
  const festival = await getFestival()
  const events = await Event.find({ organizer: req.user._id })
  const counts = { Draft: 0, Open: 0, Closed: 0, Upcoming: 0 }
  for (const event of events) counts[eventState(event, festival.clock)] += 1
  res.json({ counts, clock: festival.clock.toISOString() })
}))
app.get('/api/organizer/events', requireAuth, requireRole('Organizer'), asyncRoute(async (req, res) => {
  const festival = await getFestival()
  const search = String(req.query.search ?? '').trim().toLowerCase()
  const events = await Event.find({ organizer: req.user._id }).sort({ code: 1 })
  const filtered = events.filter(event => !search || event.title.toLowerCase().includes(search) || event.code.toLowerCase().includes(search))
  res.json({ events: filtered.map(event => serializeEvent(event, festival.clock)) })
}))
app.get('/api/organizer/registrations', requireAuth, requireRole('Organizer'), asyncRoute(async (req, res) => {
  const festival = await getFestival()
  const events = await Event.find({ organizer: req.user._id }).sort({ code: 1 })
  const participation = await getEventParticipation(events)
  res.json({
    events: events.map(event => ({
      ...serializeEvent(event, festival.clock),
      ...participation.get(String(event._id)),
    })),
  })
}))
app.get('/api/organizer/registrations/:code', requireAuth, requireRole('Organizer'), asyncRoute(async (req, res) => {
  res.json(await getOrganizerEventRegistrations(req.params.code, req.user._id))
}))
app.post('/api/organizer/events', requireAuth, requireRole('Organizer'), asyncRoute(async (req, res) => {
  const { event, clock } = await scheduleTransaction(async (session, festival) => {
    const values = validateEventInput(req.body, festivalMidnight(festival.firstDate))
    const [record] = await Event.create([{ ...values, organizer: req.user._id, published: false }], { session })
    return { event:record, clock:festival.clock }
  })
  res.status(201).json({ event: serializeEvent(event, clock) })
}))
app.patch('/api/organizer/events/:code', requireAuth, requireRole('Organizer'), asyncRoute(async (req, res) => {
  const keys = Object.keys(req.body)
  const { event, clock } = await scheduleTransaction(async (session, festival) => {
    const record = await Event.findOne({ code: req.params.code, organizer: req.user._id }).session(session)
    if (!record) throw httpError(404, 'Event not found.')
    if (record.published && eventState(record, festival.clock) !== 'Upcoming' && keys.some(key => !['title', 'description'].includes(key))) {
      throw httpError(400, 'After a published event opens, only Title and Description may be edited.')
    }
    const merged = validateEventInput({ ...record.toObject(), ...req.body, code: record.code }, festivalMidnight(festival.firstDate))
    if (record.published && merged.format === 'Competition') {
      const others = await Event.find({ organizer: req.user._id, published: true, format: 'Competition', _id: { $ne: record._id } }).session(session)
      assertCompetitionLimit({ ...merged, _id: record._id, published: true }, others)
    }
    Object.assign(record, merged)
    await record.save({ session })
    return { event:record, clock:festival.clock }
  }, req.user._id)
  res.json({ event: serializeEvent(event, clock) })
}))
app.post('/api/organizer/events/:code/publish', requireAuth, requireRole('Organizer'), asyncRoute(async (req, res) => {
  const { event, clock } = await scheduleTransaction(async (session, festival) => {
    const record = await Event.findOne({ code: req.params.code, organizer: req.user._id }).session(session)
    if (!record) throw httpError(404, 'Event not found.')
    if (record.published) throw httpError(400, 'This event is already published.')
    if (festival.clock >= record.opening) throw httpError(400, 'An event may be published only before its opening time.')
    if (record.format === 'Competition') {
      const others = await Event.find({ organizer: req.user._id, published: true, format: 'Competition' }).session(session)
      assertCompetitionLimit({ ...record.toObject(), published: true }, others)
    }
    record.published = true
    await record.save({ session })
    festival.datesLocked = true
    await festival.save({ session })
    return { event:record, clock:festival.clock }
  }, req.user._id)
  res.json({ event: serializeEvent(event, clock) })
}))
app.post('/api/organizer/events/:code/unpublish', requireAuth, requireRole('Organizer'), asyncRoute(async (req, res) => {
  const { event, clock } = await scheduleTransaction(async (session, festival) => {
    const record = await Event.findOne({ code: req.params.code, organizer: req.user._id }).session(session)
    if (!record) throw httpError(404, 'Event not found.')
    if (!record.published) throw httpError(400, 'This event is already unpublished.')
    if (festival.clock >= record.opening) throw httpError(400, 'An event may be unpublished only before its opening time.')
    record.published = false
    await record.save({ session })
    return { event:record, clock:festival.clock }
  }, req.user._id)
  res.json({ event: serializeEvent(event, clock) })
}))

app.get('/api/admin/dashboard', requireAuth, requireRole('Admin'), asyncRoute(async (req, res) => {
  const festival = await getFestival()
  const [userRows, events] = await Promise.all([
    User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]),
    Event.find({}),
  ])
  const userTotals = Object.fromEntries(userRows.map(row => [row._id, row.count]))
  const eventTotals = { Draft: 0, Open: 0, Closed: 0, Upcoming: 0 }
  for (const event of events) eventTotals[eventState(event, festival.clock)] += 1
  res.json({ festival: publicFestival(festival), userTotals, eventTotals })
}))
app.patch('/api/admin/festival', requireAuth, requireRole('Admin'), asyncRoute(async (req, res) => {
  const title = requireText(req.body.title, 'Festival title')
  const firstDate = parsePakistanDate(req.body.firstDate)
  const updated = await scheduleTransaction(async (session, festival) => {
    if (festival.datesLocked && firstDate.getTime() !== festival.firstDate.getTime()) throw httpError(400, 'Festival dates are locked after the first event publication.')
    if (firstDate.getTime() !== festival.firstDate.getTime()) {
      const events = await Event.find({}).session(session)
      if (events.some(event => !(event.opening < event.closing && event.closing < firstDate))) {
        throw httpError(400, 'The date change would invalidate one or more existing events.')
      }
    }
    festival.title = title
    festival.firstDate = firstDate
    await festival.save({ session })
    return publicFestival(festival)
  })
  res.json({ festival: updated })
}))
app.post('/api/admin/festival/clock', requireAuth, requireRole('Admin'), asyncRoute(async (req, res) => {
  const clock = parsePakistanDateTime(req.body.clock, 'Festival clock')
  const updated = await scheduleTransaction(async (session, festival) => {
    if (clock <= festival.clock) throw httpError(400, 'Festival clock must be later than the current stored clock.')
    await processClosingsBetween(festival.clock, clock, session)
    festival.clock = clock
    await festival.save({ session })
    return publicFestival(festival)
  })
  res.json({ festival: updated })
}))
app.get('/api/admin/users', requireAuth, requireRole('Admin'), asyncRoute(async (req, res) => {
  const search = String(req.query.search ?? '').trim()
  const role = String(req.query.role ?? '')
  if (role && !['Participant', 'Organizer', 'Judge', 'Admin'].includes(role)) return fail(res, 400, 'Role filter is invalid.')
  const query = {}
  if (role) query.role = role
  if (search) query.$or = [
    { name: { $regex: escapeRegex(search), $options: 'i' } },
    { email: { $regex: escapeRegex(search), $options: 'i' } },
  ]
  const users = await User.find(query).sort({ name: 1 })
  res.json({ users: users.map(publicUser) })
}))
app.post('/api/admin/users', requireAuth, requireRole('Admin'), asyncRoute(async (req, res) => {
  const name = requireText(req.body.name, 'Name')
  const email = normalizeEmail(req.body.email)
  const password = requireText(req.body.password, 'Password')
  const role = req.body.role
  if (!['Organizer', 'Judge'].includes(role)) return fail(res, 400, 'Administrators may create Organizer or Judge accounts only.')
  if (password.length < 8) return fail(res, 400, 'Password must be at least 8 characters.')
  const user = await User.create({ name, email, passwordHash: await bcrypt.hash(password, 12), role })
  res.status(201).json({ user: publicUser(user) })
}))
app.get('/api/judge/identity', requireAuth, requireRole('Judge'), (req, res) => res.json({ user: publicUser(req.user) }))
app.get('/api/notices', requireAuth, asyncRoute(async (req, res) => {
  res.json({ notices: await listNotices(req.user._id) })
}))
app.get('/api/notices/unread-count', requireAuth, asyncRoute(async (req, res) => {
  res.json({ unreadCount: await countUnreadNotices(req.user._id) })
}))
app.patch('/api/notices/read-all', requireAuth, asyncRoute(async (req, res) => {
  res.json({ markedRead: await markAllNoticesRead(req.user._id) })
}))
app.patch('/api/notices/:id/read', requireAuth, asyncRoute(async (req, res) => {
  res.json({ notice: await markNoticeRead(req.params.id, req.user._id) })
}))


// ---- Task 3 routes ----
app.get('/api/program', asyncRoute(async (req, res) => {
  res.json(await getProgram({ day: String(req.query.day ?? ''), venueCode: String(req.query.venue ?? '') }))
}))
app.get('/api/participant/sessions', requireAuth, requireRole('Participant'), asyncRoute(async (req, res) => {
  res.json(await mySessions(req.user._id))
}))
app.get('/api/participant/statements', requireAuth, requireRole('Participant'), asyncRoute(async (req, res) => {
  res.json({ statements: await myStatements(req.user._id) })
}))
app.post('/api/entries/:id/payment', requireAuth, requireRole('Participant'), asyncRoute(async (req, res) => {
  res.json(await submitPayment({ actor: req.user, entryId: req.params.id, reference: req.body?.reference }))
}))
app.get('/api/venues', asyncRoute(async (req, res) => res.json({ venues: await listVenues() })))
app.post('/api/admin/venues', requireAuth, requireRole('Admin'), asyncRoute(async (req, res) => {
  res.status(201).json({ venue: await upsertVenue({ actor: req.user, ...req.body }) })
}))
app.get('/api/organizer/events/:code/allocation', requireAuth, requireRole('Organizer'), asyncRoute(async (req, res) => {
  res.json(await getAllocation({ actor: req.user, code: req.params.code }))
}))
app.post('/api/organizer/events/:code/allocation', requireAuth, requireRole('Organizer'), asyncRoute(async (req, res) => {
  res.json(await allocateEvent({ actor: req.user, code: req.params.code, ...req.body }))
}))
app.get('/api/organizer/judges', requireAuth, requireRole('Organizer'), asyncRoute(async (req, res) => {
  res.json({ judges: await listJudges() })
}))
app.post('/api/organizer/events/:code/judges', requireAuth, requireRole('Organizer'), asyncRoute(async (req, res) => {
  res.json(await assignJudges({ actor: req.user, code: req.params.code, judgeIds: req.body?.judgeIds }))
}))
app.post('/api/organizer/events/:code/attendance/open', requireAuth, requireRole('Organizer'), asyncRoute(async (req, res) => {
  res.json(await openAttendance({ actor: req.user, code: req.params.code }))
}))
app.get('/api/organizer/events/:code/attendance', requireAuth, requireRole('Organizer'), asyncRoute(async (req, res) => {
  res.json(await getAttendance({ actor: req.user, code: req.params.code }))
}))
app.post('/api/organizer/events/:code/attendance/mark', requireAuth, requireRole('Organizer'), asyncRoute(async (req, res) => {
  res.json(await markAttendance({ actor: req.user, code: req.params.code, ...req.body }))
}))
app.post('/api/organizer/events/:code/attendance/finalize', requireAuth, requireRole('Organizer'), asyncRoute(async (req, res) => {
  res.json(await finalizeAttendance({ actor: req.user, code: req.params.code }))
}))
app.post('/api/organizer/events/:code/publish-results', requireAuth, requireRole('Organizer'), asyncRoute(async (req, res) => {
  res.json(await publishResults({ actor: req.user, code: req.params.code }))
}))
app.get('/api/judge/assignments', requireAuth, requireRole('Judge'), asyncRoute(async (req, res) => {
  res.json({ assignments: await judgeAssignments(req.user._id) })
}))
app.post('/api/judge/events/:code/evaluations', requireAuth, requireRole('Judge'), asyncRoute(async (req, res) => {
  res.json(await saveEvaluation({ actor: req.user, code: req.params.code, ...req.body }))
}))
app.get('/api/events/:code/results', asyncRoute(async (req, res) => {
  const viewer = await optionalUser(req)
  res.json(await getResults({ code: req.params.code, version: req.query.version, viewer }))
}))
app.post('/api/events/:code/appeals', requireAuth, requireRole('Participant'), asyncRoute(async (req, res) => {
  res.status(201).json(await submitAppeal({ actor: req.user, code: req.params.code, ...req.body }))
}))
app.get('/api/admin/payments/pending', requireAuth, requireRole('Admin'), asyncRoute(async (req, res) => {
  res.json({ payments: await listPendingPayments() })
}))
app.post('/api/admin/payments/:id/decide', requireAuth, requireRole('Admin'), asyncRoute(async (req, res) => {
  res.json(await decidePayment({ actor: req.user, paymentId: req.params.id, ...req.body }))
}))
app.post('/api/admin/entries/:id/refund-installment', requireAuth, requireRole('Admin'), asyncRoute(async (req, res) => {
  res.json(await payRefundInstallment({ actor: req.user, entryId: req.params.id, ...req.body }))
}))
app.post('/api/admin/events/:code/cancel', requireAuth, requireRole('Admin'), asyncRoute(async (req, res) => {
  res.json(await cancelEvent({ actor: req.user, code: req.params.code, reason: req.body?.reason }))
}))
app.get('/api/admin/statement', requireAuth, requireRole('Admin'), asyncRoute(async (req, res) => {
  res.json(await adminStatementLookup({ entryId: req.query.entryId, reference: req.query.reference }))
}))
app.get('/api/admin/reports', requireAuth, requireRole('Admin'), asyncRoute(async (req, res) => {
  res.json(await adminReports({ organizerId: req.query.organizerId, eventCode: req.query.eventCode }))
}))
app.get('/api/admin/appeals', requireAuth, requireRole('Admin'), asyncRoute(async (req, res) => {
  res.json({ appeals: await listAppeals() })
}))
app.post('/api/admin/appeals/:id/rule', requireAuth, requireRole('Admin'), asyncRoute(async (req, res) => {
  res.json(await ruleAppeal({ actor: req.user, appealId: req.params.id, ...req.body }))
}))
app.get('/api/admin/audit', requireAuth, requireRole('Admin'), asyncRoute(async (req, res) => {
  res.json({ audit: await listAudit({ eventCode: req.query.eventCode, action: req.query.action }) })
}))

app.use('/api', (req, res) => fail(res, 404, 'API endpoint not found.'))
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error)
  const status = error.status || (error.code === 11000 ? 409 : error.name === 'ValidationError' || error instanceof RuleError ? 400 : 500)
  if (status >= 500) {
    console.error(error)
    return res.status(status).json({ error: 'An unexpected server error occurred.' })
  }
  res.status(status).json({ error: normalizeUserError(error), conflicts: error.conflicts, current: error.current, currentVersion: error.currentVersion })
})

function escapeRegex(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }

export default app
