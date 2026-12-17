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

export const User = mongoose.models.User || mongoose.model('User', userSchema)
export const Event = mongoose.models.Event || mongoose.model('Event', eventSchema)
export const Festival = mongoose.models.Festival || mongoose.model('Festival', festivalSchema)
