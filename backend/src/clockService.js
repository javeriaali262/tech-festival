import { Entry, Event, Invitation, Team } from './models.js'
import { createNotices } from './notices.js'

function inSession(query, session) {
  return query.session(session)
}

export async function processClosingsBetween(previousClock, nextClock, session) {
  const events = await inSession(Event.find({
    closing: { $gt: previousClock, $lte: nextClock },
  }).sort({ closing: 1, code: 1 }), session)

  for (const event of events) {
    if (event.format === 'Competition') {
      await Invitation.updateMany(
        { competition: event.code, outcome: 'Pending' },
        { $set: { outcome: 'Expired', resolvedAt: event.closing } },
        { session },
      )
    }

    const waitingEntries = await inSession(Entry.find({
      event: event._id,
      status: 'Waiting',
    }), session)
    for (const entry of waitingEntries) {
      entry.status = 'Expired'
      await entry.save({ session })
      if (entry.team) {
        const team = await inSession(Team.findById(entry.team), session)
        if (!team) throw new Error('The waiting entry team could not be found.')
        if (team.locked) {
          team.locked = false
          await team.save({ session })
        }
      }
      await createNotices({
        recipients: entry.rosterSnapshot.map(member => member.participant),
        eventCode: event.code,
        action: 'Waiting entry expired',
        entry: entry._id,
        createdAt: event.closing,
        session,
      })
    }
  }
}
