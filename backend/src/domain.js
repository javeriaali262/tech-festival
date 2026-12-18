export class RuleError extends Error {}

export function hasRole(user, roles) {
  return Boolean(user && roles.includes(user.role))
}

export function parsePakistanDateTime(value, label = 'Time') {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
    throw new RuleError(`${label} must use Pakistan time with minute precision.`)
  }
  const date = new Date(`${value}:00+05:00`)
  if (Number.isNaN(date.getTime())) throw new RuleError(`${label} is invalid.`)
  const roundTrip = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(date).replace(' ', 'T')
  if (roundTrip !== value) throw new RuleError(`${label} is invalid.`)
  return date
}

export function parsePakistanDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new RuleError('First date is invalid.')
  const date = new Date(`${value}T00:00:00+05:00`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value && pakistanDateString(date) !== value) {
    throw new RuleError('First date is invalid.')
  }
  return date
}

export function pakistanDateString(value) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date(value))
}

export function eventState(event, clock) {
  if (!event.published) return 'Draft'
  if (new Date(clock) < new Date(event.opening)) return 'Upcoming'
  if (new Date(clock) < new Date(event.closing)) return 'Open'
  return 'Closed'
}

export function validateEventInput(input, firstDate) {
  const clean = {
    code: String(input.code ?? ''),
    title: String(input.title ?? '').trim(),
    description: String(input.description ?? '').trim(),
    format: input.format,
    capacity: wholeNumber(input.capacity, 'Capacity'),
    fee: wholeNumber(input.fee, 'Entry fee'),
    opening: input.opening instanceof Date ? input.opening : parsePakistanDateTime(input.opening, 'Opening'),
    closing: input.closing instanceof Date ? input.closing : parsePakistanDateTime(input.closing, 'Closing'),
  }
  if (!/^[A-Z0-9]+$/.test(clean.code)) throw new RuleError('Event code must contain only uppercase English letters and digits.')
  if (!clean.title) throw new RuleError('Title cannot be blank.')
  if (!clean.description) throw new RuleError('Description cannot be blank.')
  if (!['Workshop', 'Competition'].includes(clean.format)) throw new RuleError('Format must be Workshop or Competition.')
  if (!Number.isInteger(clean.capacity) || clean.capacity < 1 || clean.capacity > 22) throw new RuleError('Capacity must be a whole number from 1 to 22.')
  if (!Number.isInteger(clean.fee) || clean.fee < 0 || clean.fee > 6000) throw new RuleError('Entry fee must be a whole number from PKR 0 to PKR 6,000.')
  const firstMidnight = new Date(firstDate)
  if (!(clean.opening < clean.closing && clean.closing < firstMidnight)) {
    throw new RuleError('Opening must precede closing, and closing must be strictly before 00:00 on the first festival date.')
  }
  return clean
}

export function windowsOverlap(a, b) {
  return new Date(a.opening) < new Date(b.closing) && new Date(b.opening) < new Date(a.closing)
}

export function assertCompetitionLimit(candidate, others) {
  if (candidate.format !== 'Competition') return
  const competitions = others.filter(event => event.published && event.format === 'Competition' &&
    String(event._id ?? event.id ?? event.code) !== String(candidate._id ?? candidate.id ?? candidate.code))
  const boundaries = [candidate, ...competitions].flatMap(event => [
    { time: new Date(event.opening).getTime(), change: 1 },
    { time: new Date(event.closing).getTime(), change: -1 },
  ]).sort((a, b) => a.time - b.time || a.change - b.change)
  let open = 0
  for (const boundary of boundaries) {
    open += boundary.change
    if (open > 2) throw new RuleError('At most two published Competition windows for the same organizer may overlap.')
  }
}

function wholeNumber(value, label) {
  if ((typeof value !== 'number' && typeof value !== 'string') ||
      (typeof value === 'string' && !value.trim())) {
    throw new RuleError(`${label} must be a whole number.`)
  }
  const number = Number(value)
  if (!Number.isSafeInteger(number)) throw new RuleError(`${label} must be a whole number.`)
  return number
}

const codeDescending = (a, b) => a.code < b.code ? 1 : a.code > b.code ? -1 : 0
const stateOrder = { Open: 0, Closed: 1, Upcoming: 2 }

export function catalogEvents(events, { clock, search = '', format = '', state = '', sort = 'default', page = 1, limit = 6 }) {
  const query = search.trim().toLowerCase()
  let matches = events.filter(event => event.published)
  if (query) matches = matches.filter(event => event.title.toLowerCase().includes(query))
  if (format) matches = matches.filter(event => event.format === format)
  if (state) matches = matches.filter(event => eventState(event, clock) === state)
  const compareNumber = (field, direction) => (a, b) => (Number(a[field]) - Number(b[field])) * direction || codeDescending(a, b)
  const compareDate = (direction) => (a, b) => (new Date(a.closing) - new Date(b.closing)) * direction || codeDescending(a, b)
  if (sort === 'fee-asc') matches.sort(compareNumber('fee', 1))
  else if (sort === 'fee-desc') matches.sort(compareNumber('fee', -1))
  else if (sort === 'closing-asc') matches.sort(compareDate(1))
  else if (sort === 'closing-desc') matches.sort(compareDate(-1))
  else matches.sort((a, b) => stateOrder[eventState(a, clock)] - stateOrder[eventState(b, clock)] ||
    new Date(a.closing) - new Date(b.closing) || codeDescending(a, b))
  const total = matches.length
  const pages = Math.ceil(total / limit)
  const safePage = Math.min(Math.max(1, Number(page) || 1), Math.max(1, pages))
  return { total, page: safePage, pages, events: matches.slice((safePage - 1) * limit, safePage * limit) }
}

export function canAccessEvent(user, event) {
  if (event.published) return true
  return Boolean(user && (user.role === 'Admin' || (user.role === 'Organizer' && String(user._id ?? user.id) === String(event.organizer?._id ?? event.organizer))))
}
