const divisionOrder = { A: 0, C: 1, B: 2 }

const idOf = value => String(value?._id ?? value)

export function compareWaitingEntries(a, b) {
  return divisionOrder[a.divisionSnapshot] - divisionOrder[b.divisionSnapshot] ||
    a.submitSeq - b.submitSeq ||
    idOf(a._id).localeCompare(idOf(b._id))
}

export function countConfirmedByParticipant(entries) {
  const counts = new Map()
  for (const entry of entries) {
    if (entry.status !== 'Confirmed') continue
    for (const member of entry.rosterSnapshot) {
      const participant = idOf(member.participant)
      counts.set(participant, (counts.get(participant) || 0) + 1)
    }
  }
  return counts
}

export function entryIsEligible(entry, confirmedCounts) {
  return entry.rosterSnapshot.every(member =>
    (confirmedCounts.get(idOf(member.participant)) || 0) < 4)
}

export function newEntryStatus(vacancies, eligible) {
  if (vacancies <= 0) return 'Waiting'
  return eligible ? 'Confirmed' : 'Rejected'
}

export function planWaitingPromotions(events, entries, confirmedCounts, extraEligibleIds = null) {
  const occupancy = new Map(events.map(event => [idOf(event._id), 0]))
  const queues = new Map(events.map(event => [idOf(event._id), []]))

  for (const entry of entries) {
    const eventId = idOf(entry.event)
    if (entry.status === 'Confirmed' && occupancy.has(eventId)) {
      occupancy.set(eventId, occupancy.get(eventId) + 1)
    } else if (entry.status === 'Waiting' && queues.has(eventId)) {
      queues.get(eventId).push(entry)
    }
  }
  for (const queue of queues.values()) queue.sort(compareWaitingEntries)

  const counts = new Map(confirmedCounts)
  const promotedIds = new Set()
  const promotions = []
  while (true) {
    const candidates = []
    for (const event of events) {
      const eventId = idOf(event._id)
      if (occupancy.get(eventId) >= event.capacity) continue
      const entry = queues.get(eventId).find(candidate =>
        !promotedIds.has(idOf(candidate._id)) && entryIsEligible(candidate, counts) &&
        (!extraEligibleIds || extraEligibleIds.has(idOf(candidate._id))))
      if (entry) candidates.push({ event, entry })
    }
    if (!candidates.length) break

    candidates.sort((a, b) => b.event.fee - a.event.fee ||
      (a.event.code < b.event.code ? -1 : a.event.code > b.event.code ? 1 : 0))
    const promotion = candidates[0]
    const eventId = idOf(promotion.event._id)
    promotedIds.add(idOf(promotion.entry._id))
    occupancy.set(eventId, occupancy.get(eventId) + 1)
    for (const member of promotion.entry.rosterSnapshot) {
      const participant = idOf(member.participant)
      counts.set(participant, (counts.get(participant) || 0) + 1)
    }
    promotions.push(promotion)
  }
  return promotions
}
