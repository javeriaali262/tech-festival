export const roundHalfUp = value => Math.floor(value + 0.5)

export function invoiceAmounts({ fee, opening, closing, confirmedAt }) {
  const midpoint = (new Date(opening).getTime() + new Date(closing).getTime()) / 2
  const early = new Date(confirmedAt).getTime() < midpoint
  const charge = early ? roundHalfUp(fee * 0.85) : fee
  return { originalFee: fee, discount: fee - charge, charge, early }
}

export function seatsNeeded(event) {
  return event.format === 'Competition' ? event.capacity * 5 : event.capacity
}

export function sessionsOverlap(a, b) {
  return a.day === b.day && a.startMinutes < b.endMinutes && b.startMinutes < a.endMinutes
}

export function validateSession({ day, startMinutes, endMinutes }, festivalDays) {
  if (!festivalDays.includes(day)) throw new Error('Session day must be one of the three festival days.')
  for (const [label, value] of [['Start', startMinutes], ['End', endMinutes]]) {
    if (!Number.isInteger(value) || value % 30 !== 0) throw new Error(`${label} must be on the hour or half hour.`)
  }
  if (startMinutes < 9 * 60 || endMinutes > 18 * 60) throw new Error('Sessions must run between 09:00 and 18:00 Pakistan time.')
  if (!(endMinutes > startMinutes)) throw new Error('Session must have positive duration.')
}

export function requiredPresent(rosterSize) {
  return Math.ceil(rosterSize * 0.75)
}

export function teamQualifies({ rosterSize, presentIds, captainId }) {
  const present = new Set(presentIds.map(String))
  return present.has(String(captainId)) && present.size >= requiredPresent(rosterSize)
}

export function weightedTotal({ design, execution, impact }) {
  return design * 0.2 + execution * 0.45 + impact * 0.35
}

export function displayScore(value) {
  return roundHalfUp(value * 100) / 100
}

export function rankTeams(rows) {
  // rows: {entryId, submitSeq, design, execution, impact} averages already computed
  const sorted = [...rows].map(row => ({ ...row, total: weightedTotal(row) })).sort((a, b) =>
    b.total - a.total || b.execution - a.execution || a.submitSeq - b.submitSeq)
  return sorted.map((row, index) => ({
    ...row,
    rank: index + 1,
    designAverage: displayScore(row.design),
    executionAverage: displayScore(row.execution),
    impactAverage: displayScore(row.impact),
    totalDisplay: displayScore(row.total),
  }))
}

export function appealWindowOpen(firstPublishedAt, clock) {
  const start = new Date(firstPublishedAt).getTime()
  const now = new Date(clock).getTime()
  return now >= start && now < start + 12 * 60 * 60 * 1000
}

export function refundForWithdrawal(verifiedAmount, byOrganizer) {
  return byOrganizer ? verifiedAmount : roundHalfUp(verifiedAmount * 0.8)
}
