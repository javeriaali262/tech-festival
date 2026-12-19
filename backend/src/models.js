import mongoose from 'mongoose'

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, required: true, enum: ['Participant', 'Organizer', 'Admin', 'Judge'] },
  university: { type: String, default: '', trim: true, maxlength: 160 },
  division: { type: String, enum: ['A', 'B', 'C'], default: 'A' },
  competitionRevision: { type: Number, default: 0 },
}, { timestamps: true })

const eventSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true, immutable: true, match: /^[A-Z0-9]+$/ },
  title: { type: String, required: true, trim: true, maxlength: 160 },
  description: { type: String, required: true, trim: true, maxlength: 5000 },
  format: { type: String, required: true, enum: ['Workshop', 'Competition'] },
  capacity: { type: Number, required: true, min: 1, max: 22, validate: Number.isInteger },
  fee: { type: Number, required: true, min: 0, max: 6000, validate: Number.isInteger },
  opening: { type: Date, required: true },
  closing: { type: Date, required: true },
  published: { type: Boolean, default: false },
  cancelled: { type: Boolean, default: false },
  cancelledAt: { type: Date, default: null },
  cancellationReason: { type: String, trim: true, default: '' },
  organizer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
}, { timestamps: true })
eventSchema.index({ organizer: 1, title: 1 })
eventSchema.index({ published: 1, closing: 1 })

const festivalSchema = new mongoose.Schema({
  _id: { type: String, default: 'festival' },
  title: { type: String, required: true, trim: true, maxlength: 160 },
  firstDate: { type: Date, required: true },
  clock: { type: Date, required: true },
  datesLocked: { type: Boolean, default: false },
  scheduleRevision: { type: Number, default: 0 },
}, { timestamps: true })

const rosterSnapshotSchema = new mongoose.Schema({
  participant: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  role: { type: String, required: true, enum: ['Captain', 'Member', 'Entrant'] },
}, { _id: false })

const entrySchema = new mongoose.Schema({
  event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  type: { type: String, required: true, enum: ['individual', 'team'] },
  team: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Team',
    default: null,
    required() { return this.type === 'team' },
  },
  entrant: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  rosterSnapshot: { type: [rosterSnapshotSchema], required: true, validate: value => value.length > 0 },
  divisionSnapshot: { type: String, required: true, enum: ['A', 'B', 'C'] },
  submittedAt: { type: Date, required: true, default: Date.now },
  submitSeq: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  confirmedAt: { type: Date, default: null },
  status: { type: String, required: true, enum: ['Confirmed', 'Waiting', 'Withdrawn', 'Expired'] },
  withdrawalReason: { type: String, trim: true, default: '' },
  withdrawnBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true })
entrySchema.pre('validate', function () {
  const roster = this.rosterSnapshot ?? []
  const participants = roster.map(member => String(member.participant))
  if (new Set(participants).size !== participants.length) {
    this.invalidate('rosterSnapshot', 'A roster snapshot cannot contain a participant more than once.')
  }
  if (this.type === 'individual') {
    if (this.team) this.invalidate('team', 'An individual entry cannot reference a team.')
    if (participants.length !== 1 || participants[0] !== String(this.entrant) ||
        roster[0]?.role !== 'Entrant') {
      this.invalidate('rosterSnapshot', 'An individual entry snapshot must contain its entrant.')
    }
  }
  if (this.type === 'team') {
    const captains = roster.filter(member => member.role === 'Captain')
    if (captains.length !== 1 || String(captains[0]?.participant) !== String(this.entrant)) {
      this.invalidate('rosterSnapshot', 'A team entry snapshot must contain its captain.')
    }
  }
})
entrySchema.index(
  { event: 1, 'rosterSnapshot.participant': 1 },
  { unique: true, partialFilterExpression: { $or: [{ status: 'Confirmed' }, { status: 'Waiting' }] } },
)
entrySchema.index({ submitSeq: 1 }, { unique: true })

const teamSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  competitionCode: { type: String, required: true, uppercase: true, trim: true, match: /^[A-Z0-9]+$/ },
  captain: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  acceptedMembers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  locked: { type: Boolean, default: false },
}, { timestamps: true })
teamSchema.pre('validate', function () {
  if (!this.acceptedMembers) this.acceptedMembers = []
  if (this.captain && !this.acceptedMembers.some(member => String(member) === String(this.captain))) {
    this.acceptedMembers.push(this.captain)
  }
})
teamSchema.index({ competitionCode: 1, acceptedMembers: 1 }, { unique: true })

const invitationSchema = new mongoose.Schema({
  competition: { type: String, required: true, uppercase: true, trim: true, match: /^[A-Z0-9]+$/ },
  team: { type: mongoose.Schema.Types.ObjectId, ref: 'Team', required: true },
  sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  createdAt: { type: Date, required: true, default: Date.now },
  outcome: { type: String, required: true, enum: ['Pending', 'Accepted', 'Declined', 'Revoked', 'Expired'], default: 'Pending' },
  resolvedAt: { type: Date, default: null },
}, { timestamps: false })
invitationSchema.index(
  { team: 1, recipient: 1 },
  { unique: true, partialFilterExpression: { outcome: 'Pending' } },
)

const noticeSchema = new mongoose.Schema({
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  createdAt: { type: Date, required: true, default: Date.now },
  eventCode: { type: String, required: true, uppercase: true, trim: true, match: /^[A-Z0-9]+$/ },
  action: { type: String, required: true, trim: true, maxlength: 80 },
  reason: { type: String, trim: true, default: '' },
  team: { type: mongoose.Schema.Types.ObjectId, ref: 'Team', default: null },
  entry: { type: mongoose.Schema.Types.ObjectId, ref: 'Entry', default: null },
  read: { type: Boolean, default: false },
})
noticeSchema.pre('validate', function () {
  if (Boolean(this.team) === Boolean(this.entry)) {
    this.invalidate('team', 'A notice must reference exactly one team or entry.')
    this.invalidate('entry', 'A notice must reference exactly one team or entry.')
  }
})

const registrationSerializationSchema = new mongoose.Schema({
  _id: { type: String, default: 'registration' },
  sequence: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger },
}, { versionKey: false })

export const User = mongoose.models.User || mongoose.model('User', userSchema)
export const Event = mongoose.models.Event || mongoose.model('Event', eventSchema)
export const Festival = mongoose.models.Festival || mongoose.model('Festival', festivalSchema)
export const Entry = mongoose.models.Entry || mongoose.model('Entry', entrySchema)
export const Team = mongoose.models.Team || mongoose.model('Team', teamSchema)
export const Invitation = mongoose.models.Invitation || mongoose.model('Invitation', invitationSchema)
export const Notice = mongoose.models.Notice || mongoose.model('Notice', noticeSchema)
export const RegistrationSerialization = mongoose.models.RegistrationSerialization ||
  mongoose.model('RegistrationSerialization', registrationSerializationSchema)

// ---- Task 3: program, finance, attendance, judging ----
const venueSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true, uppercase: true, trim: true, match: /^[A-Z0-9]+$/ },
  name: { type: String, required: true, trim: true, maxlength: 160 },
  seats: { type: Number, required: true, min: 1, validate: Number.isInteger },
}, { timestamps: true })

const allocationSchema = new mongoose.Schema({
  event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, unique: true },
  venue: { type: mongoose.Schema.Types.ObjectId, ref: 'Venue', required: true },
  day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  startMinutes: { type: Number, required: true },
  endMinutes: { type: Number, required: true },
  version: { type: Number, required: true, default: 1 },
  attendanceOpenedAt: { type: Date, default: null },
  attendanceFinalAt: { type: Date, default: null },
  judges: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  judgesFixed: { type: Boolean, default: false },
}, { timestamps: true })

const invoiceSchema = new mongoose.Schema({
  entry: { type: mongoose.Schema.Types.ObjectId, ref: 'Entry', required: true, unique: true },
  event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  originalFee: { type: Number, required: true },
  discount: { type: Number, required: true, default: 0 },
  charge: { type: Number, required: true },
  confirmedAt: { type: Date, required: true },
  voided: { type: Boolean, default: false },
  refundEntitlement: { type: Number, default: 0 },
  refundReason: { type: String, trim: true, default: '' },
}, { timestamps: true })

const paymentSchema = new mongoose.Schema({
  invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true },
  entry: { type: mongoose.Schema.Types.ObjectId, ref: 'Entry', required: true },
  event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  payer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  amount: { type: Number, required: true },
  reference: { type: String, required: true, trim: true },
  referenceKey: { type: String, required: true, unique: true },
  status: { type: String, enum: ['Pending','Verified','Rejected','Voided'], default: 'Pending' },
  submittedAt: { type: Date, required: true },
  decidedAt: { type: Date, default: null },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  rejectionReason: { type: String, trim: true, default: '' },
  verifiedBeforeCancellation: { type: Boolean, default: null },
}, { timestamps: true })
paymentSchema.index({ entry: 1, status: 1 })

const refundInstallmentSchema = new mongoose.Schema({
  invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true },
  entry: { type: mongoose.Schema.Types.ObjectId, ref: 'Entry', required: true },
  event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  amount: { type: Number, required: true, min: 1 },
  transactionId: { type: String, required: true, trim: true },
  transactionKey: { type: String, required: true, unique: true },
  paidAt: { type: Date, required: true },
  paidBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })

const attendanceSchema = new mongoose.Schema({
  event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  entry: { type: mongoose.Schema.Types.ObjectId, ref: 'Entry', required: true },
  participant: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  present: { type: Boolean, default: null },
}, { timestamps: true })
attendanceSchema.index({ event: 1, entry: 1, participant: 1 }, { unique: true })

const evaluationSchema = new mongoose.Schema({
  event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  entry: { type: mongoose.Schema.Types.ObjectId, ref: 'Entry', required: true },
  judge: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['Draft','Submitted'], default: 'Draft' },
  design: { type: Number, default: null },
  execution: { type: Number, default: null },
  impact: { type: Number, default: null },
  versions: [{ design: Number, execution: Number, impact: Number, submittedAt: Date, _id: false }],
  submittedAt: { type: Date, default: null },
}, { timestamps: true })
evaluationSchema.index({ event: 1, entry: 1, judge: 1 }, { unique: true })

const publicationSchema = new mongoose.Schema({
  event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  version: { type: Number, required: true },
  publishedAt: { type: Date, required: true },
  publishedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  rankings: [{ entry: mongoose.Schema.Types.ObjectId, teamName: String, rank: Number,
    designAverage: Number, executionAverage: Number, impactAverage: Number, total: Number, _id: false }],
}, { timestamps: true })
publicationSchema.index({ event: 1, version: 1 }, { unique: true })

const appealSchema = new mongoose.Schema({
  event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  entry: { type: mongoose.Schema.Types.ObjectId, ref: 'Entry', required: true },
  captain: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  criterion: { type: String, enum: ['design','execution','impact'], required: true },
  grounds: { type: String, required: true, trim: true, maxlength: 2000 },
  submittedAt: { type: Date, required: true },
  basedOnVersion: { type: Number, required: true },
  status: { type: String, enum: ['Pending','Accepted','Rejected'], default: 'Pending' },
  rulingReason: { type: String, trim: true, default: '' },
  certifiedScore: { type: Number, default: null },
  ruledAt: { type: Date, default: null },
  ruledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  rulings: [{ status: String, reason: String, certifiedScore: Number, basedOnVersion: Number, ruledAt: Date, ruledBy: mongoose.Schema.Types.ObjectId, _id: false }],
}, { timestamps: true })
appealSchema.index({ event: 1, entry: 1, criterion: 1 }, { unique: true })

const auditSchema = new mongoose.Schema({
  event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', default: null },
  eventCode: { type: String, trim: true, default: '' },
  action: { type: String, required: true, trim: true },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  actorLabel: { type: String, trim: true, default: 'System' },
  at: { type: Date, required: true },
  before: { type: mongoose.Schema.Types.Mixed, default: null },
  after: { type: mongoose.Schema.Types.Mixed, default: null },
}, { timestamps: true })

export const Venue = mongoose.models.Venue || mongoose.model('Venue', venueSchema)
export const Allocation = mongoose.models.Allocation || mongoose.model('Allocation', allocationSchema)
export const Invoice = mongoose.models.Invoice || mongoose.model('Invoice', invoiceSchema)
export const Payment = mongoose.models.Payment || mongoose.model('Payment', paymentSchema)
export const RefundInstallment = mongoose.models.RefundInstallment || mongoose.model('RefundInstallment', refundInstallmentSchema)
export const Attendance = mongoose.models.Attendance || mongoose.model('Attendance', attendanceSchema)
export const Evaluation = mongoose.models.Evaluation || mongoose.model('Evaluation', evaluationSchema)
export const Publication = mongoose.models.Publication || mongoose.model('Publication', publicationSchema)
export const Appeal = mongoose.models.Appeal || mongoose.model('Appeal', appealSchema)
export const AuditLog = mongoose.models.AuditLog || mongoose.model('AuditLog', auditSchema)
