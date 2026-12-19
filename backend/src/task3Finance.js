import { Allocation, AuditLog, Entry, Event, Invoice, Payment, RefundInstallment } from './models.js'
import { invoiceAmounts, refundForWithdrawal, sessionsOverlap } from './task3Rules.js'

const idOf = value => String(value?._id ?? value)
const inSession = (query, session) => (session ? query.session(session) : query)

export async function audit({ event = null, eventCode = '', action, actor = null, at, before = null, after = null, session }) {
  const doc = {
    event: event?._id ?? event, eventCode, action,
    actor: actor?._id ?? actor, actorLabel: actor ? (actor.name || actor.role || 'User') : 'System',
    at, before, after,
  }
  if (session) await AuditLog.create([doc], { session })
  else await AuditLog.create(doc)
}

export async function ensureInvoice(entry, event, session) {
  if (!entry.confirmedAt) return null
  let invoice = await inSession(Invoice.findOne({ entry: entry._id }), session)
  if (invoice) return invoice
  const amounts = invoiceAmounts({
    fee: event.fee, opening: event.opening, closing: event.closing, confirmedAt: entry.confirmedAt,
  })
  const [created] = await Invoice.create([{
    entry: entry._id, event: event._id, ...amounts, confirmedAt: entry.confirmedAt,
  }], session ? { session } : {})
  return created
}

export async function backfillInvoices(session) {
  const confirmed = await inSession(Entry.find({ status: 'Confirmed' }), session)
  for (const entry of confirmed) {
    const event = await inSession(Event.findById(entry.event), session)
    if (event) await ensureInvoice(entry, event, session)
  }
}

export async function invoiceStatement(invoice, session) {
  const [payments, installments] = await Promise.all([
    inSession(Payment.find({ invoice: invoice._id }).sort({ submittedAt: 1 }), session),
    inSession(RefundInstallment.find({ invoice: invoice._id }).sort({ paidAt: 1 }), session),
  ])
  const verified = payments.filter(p => p.status === 'Verified').reduce((sum, p) => sum + p.amount, 0)
  const refunded = installments.reduce((sum, i) => sum + i.amount, 0)
  const balance = invoice.voided ? 0 : Math.max(0, invoice.charge - verified)
  return {
    invoiceId: idOf(invoice._id), entryId: idOf(invoice.entry),
    originalFee: invoice.originalFee, discount: invoice.discount, charge: invoice.charge,
    confirmedAt: invoice.confirmedAt, voided: invoice.voided,
    verifiedAmount: verified, balance, settled: balance === 0,
    refundEntitlement: invoice.refundEntitlement, refundReason: invoice.refundReason,
    refundsPaid: refunded, refundDue: Math.max(0, invoice.refundEntitlement - refunded),
    payments: payments.map(p => ({
      id: idOf(p._id), amount: p.amount, reference: p.reference, status: p.status,
      submittedAt: p.submittedAt, decidedAt: p.decidedAt, rejectionReason: p.rejectionReason,
      verifiedBeforeCancellation: p.verifiedBeforeCancellation,
    })),
    installments: installments.map(i => ({
      id: idOf(i._id), amount: i.amount, transactionId: i.transactionId, paidAt: i.paidAt,
    })),
  }
}

// Called inside the withdrawal transaction.
export async function applyWithdrawalFinance({ entry, event, actor, byOrganizer, clock, session }) {
  const invoice = await ensureInvoice(entry, event, session)
  if (!invoice) return null
  const payments = await inSession(Payment.find({ invoice: invoice._id }), session)
  const verified = payments.filter(p => p.status === 'Verified').reduce((sum, p) => sum + p.amount, 0)
  await Payment.updateMany(
    { invoice: invoice._id, status: 'Pending' },
    { $set: { status: 'Voided', decidedAt: clock } }, { session },
  )
  const before = { voided: invoice.voided, refundEntitlement: invoice.refundEntitlement }
  invoice.voided = true
  invoice.refundEntitlement = refundForWithdrawal(verified, byOrganizer)
  invoice.refundReason = byOrganizer ? 'Organizer withdrawal: full verified amount' : 'Voluntary withdrawal: 80% of verified payment'
  await invoice.save({ session })
  await audit({
    event, eventCode: event.code, action: 'Withdrawal refund entitlement', actor, at: clock,
    before, after: { voided: true, refundEntitlement: invoice.refundEntitlement }, session,
  })
  return invoice
}

// Schedule-conflict eligibility for confirmation/promotion.
export async function entryHasScheduleConflict(entry, event, session) {
  const allocation = await inSession(Allocation.findOne({ event: event._id }), session)
  if (!allocation || event.cancelled) return false
  const memberIds = entry.rosterSnapshot.map(m => m.participant)
  const confirmed = await inSession(Entry.find({
    status: 'Confirmed', event: { $ne: event._id },
    'rosterSnapshot.participant': { $in: memberIds },
  }), session)
  if (!confirmed.length) return false
  const allocations = await inSession(Allocation.find({
    event: { $in: confirmed.map(e => e.event) },
  }), session)
  return allocations.some(other => sessionsOverlap(allocation, other))
}
