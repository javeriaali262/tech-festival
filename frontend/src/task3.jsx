import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api } from './api.js'

const timeLabel = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
const money = value => `PKR ${Number(value || 0).toLocaleString('en-PK')}`

function useLoad(loader, deps = []) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const reload = () => { loader().then(setData).catch(e => setError(e.message)) }
  useEffect(reload, deps) // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, setError, reload }
}

function Shell({ title, eyebrow = 'TASK 3', error, children }) {
  return <main className="content">
    <div className="page-heading"><span className="eyebrow dark">{eyebrow}</span><h1>{title}</h1></div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {children}
  </main>
}

export function ProgramPage() {
  const [day, setDay] = useState('')
  const [venue, setVenue] = useState('')
  const { data, error } = useLoad(() => api(`/api/program?day=${day}&venue=${venue}`), [day, venue])
  if (!data) return <Shell title="Program" error={error}><p>Loading…</p></Shell>
  return <Shell title="Program" error={error}>
    <div className="toolbar">
      <select aria-label="Festival day" value={day} onChange={e => setDay(e.target.value)}>
        <option value="">All days</option>
        {data.festival.days.map(d => <option key={d} value={d}>{d}</option>)}
      </select>
      <select aria-label="Venue" value={venue} onChange={e => setVenue(e.target.value)}>
        <option value="">All venues</option>
        {data.venues.map(v => <option key={v.code} value={v.code}>{v.code} — {v.name}</option>)}
      </select>
    </div>
    <div className="manage-list">
      {data.events.map(event => <div className="manage-row" key={event.code}>
        <span className="code">{event.code}</span>
        <div><b><Link to={`/events/${event.code}`}>{event.title}</Link></b>
          <span>{event.format} · {event.state} · {event.remainingPlaces} places remaining · {event.queueSize} waiting</span>
          <span>{event.cancelled ? `Cancelled${event.cancellationReason ? `: ${event.cancellationReason}` : ''}`
            : event.scheduled
              ? `${event.allocation.day} ${timeLabel(event.allocation.startMinutes)}–${timeLabel(event.allocation.endMinutes)} PKT · ${event.allocation.venueCode} ${event.allocation.venueName}`
              : 'Unscheduled — registration still available'}</span>
        </div>
        {event.format === 'Competition' && <Link to={`/events/${event.code}/results`}>Results</Link>}
      </div>)}
      {!data.events.length && <p>No events match this day/venue.</p>}
    </div>
  </Shell>
}

export function MySessionsPage() {
  const { data, error } = useLoad(() => api('/api/participant/sessions'))
  if (!data) return <Shell title="My Sessions" error={error}><p>Loading…</p></Shell>
  const section = (title, rows) => <>
    <h2 className="subheading">{title}</h2>
    {rows.length ? rows.map(row => <div className="manage-row" key={row.entryId}>
      <span className="code">{row.code}</span>
      <div><b>{row.title}</b><span>{row.status} · {row.scheduled
        ? `${row.allocation.day} ${timeLabel(row.allocation.startMinutes)}–${timeLabel(row.allocation.endMinutes)} · ${row.allocation.venueCode}`
        : 'Unscheduled'}</span></div>
    </div>) : <p className="muted">None.</p>}
  </>
  return <Shell title="My Sessions" error={error}>
    {section('Confirmed sessions (time order)', data.scheduled)}
    {section('Unscheduled commitments', data.unscheduled)}
    {section('Waiting entries', data.waiting)}
  </Shell>
}

export function StatementsPage() {
  const { data, error, setError, reload } = useLoad(() => api('/api/participant/statements'))
  const [notice, setNotice] = useState('')
  async function pay(statement, event) {
    event.preventDefault()
    try {
      await api(`/api/entries/${statement.entryId}/payment`, {
        method: 'POST', body: { reference: event.currentTarget.reference.value },
      })
      setNotice('Payment submitted for verification.'); reload()
    } catch (e) { setError(e.message) }
  }
  if (!data) return <Shell title="My Statements" error={error}><p>Loading…</p></Shell>
  return <Shell title="My Statements" error={error}>
    {notice && <p className="success-message">{notice}</p>}
    {data.statements.map(s => <section className="panel" key={s.entryId}>
      <h2>{s.eventCode} — {s.eventTitle}</h2>
      <p>Entry {s.entryId} · {s.entryStatus}</p>
      <p>Original fee {money(s.originalFee)} · Discount {money(s.discount)} · Charge {money(s.charge)} ·
        Verified {money(s.verifiedAmount)} · Balance {money(s.balance)} {s.settled ? '(settled)' : ''}</p>
      <p>Refund entitlement {money(s.refundEntitlement)} · Refunded {money(s.refundsPaid)} · Refund due {money(s.refundDue)}</p>
      {s.payments.map(p => <p key={p.id}>Payment {p.reference}: {money(p.amount)} — {p.status}{p.rejectionReason ? ` (${p.rejectionReason})` : ''}</p>)}
      {s.installments.map(i => <p key={i.id}>Refund installment {i.transactionId}: {money(i.amount)}</p>)}
      {s.canPay && s.balance > 0 && !s.voided && <form onSubmit={e => pay(s, e)} className="button-row">
        <input name="reference" placeholder="Payment reference" required />
        <button className="btn primary">Pay {money(s.balance)}</button>
      </form>}
    </section>)}
    {!data.statements.length && <p>No statements yet. Confirm an entry first.</p>}
  </Shell>
}

export function OrganizerProgramPage() {
  const { data, error, setError, reload } = useLoad(async () => {
    const [mine, venues, judges] = await Promise.all([
      api('/api/organizer/events'), api('/api/venues'), api('/api/organizer/judges'),
    ])
    return { events: mine.events, venues: venues.venues, judges: judges.judges }
  })
  const [notice, setNotice] = useState('')
  const [allocations, setAllocations] = useState({})
  useEffect(() => {
    if (!data) return
    Promise.all(data.events.map(e => api(`/api/organizer/events/${e.code}/allocation`).catch(() => null)))
      .then(rows => setAllocations(Object.fromEntries(rows.filter(Boolean).map(r => [r.code, r.allocation]))))
  }, [data])
  async function act(url, body, message) {
    try { await api(url, { method: 'POST', body }); setNotice(message); reload() }
    catch (e) { setError(e.message) }
  }
  if (!data) return <Shell title="Program & Judging" error={error}><p>Loading…</p></Shell>
  return <Shell title="Program & Judging" error={error}>
    {notice && <p className="success-message">{notice}</p>}
    {data.events.map(event => {
      const allocation = allocations[event.code]
      return <section className="panel" key={event.code}>
        <h2>{event.code} — {event.title} ({event.format})</h2>
        <p>{allocation
          ? `${allocation.day} ${timeLabel(allocation.startMinutes)}–${timeLabel(allocation.endMinutes)} · ${allocation.venueCode} · version ${allocation.version}`
          : 'Unscheduled'}</p>
        <form className="button-row" onSubmit={e => {
          e.preventDefault(); const f = e.currentTarget
          act(`/api/organizer/events/${event.code}/allocation`, {
            venueCode: f.venueCode.value, day: f.day.value,
            startMinutes: Number(f.start.value.split(':')[0]) * 60 + Number(f.start.value.split(':')[1]),
            endMinutes: Number(f.end.value.split(':')[0]) * 60 + Number(f.end.value.split(':')[1]),
            expectedVersion: allocation?.version ?? 0,
          }, 'Session saved.')
        }}>
          <select name="venueCode" required>{data.venues.map(v => <option key={v.code} value={v.code}>{v.code} ({v.seats} seats)</option>)}</select>
          <input name="day" type="date" required />
          <input name="start" type="time" step="1800" min="09:00" max="18:00" required />
          <input name="end" type="time" step="1800" min="09:00" max="18:00" required />
          <button className="btn primary">{allocation ? 'Move session' : 'Schedule'}</button>
        </form>
        {event.format === 'Competition' && <form className="button-row" onSubmit={e => {
          e.preventDefault()
          const judgeIds = [...e.currentTarget.querySelectorAll('input:checked')].map(i => i.value)
          act(`/api/organizer/events/${event.code}/judges`, { judgeIds }, 'Judges assigned.')
        }}>
          {data.judges.map(j => <label key={j.id}><input type="checkbox" value={j.id} /> {j.name}</label>)}
          <button className="btn secondary">Assign 3 judges</button>
        </form>}
        <div className="button-row">
          <button className="btn secondary" onClick={() => act(`/api/organizer/events/${event.code}/attendance/open`, {}, 'Attendance opened.')}>Open attendance</button>
          <Link className="btn secondary" to={`/organizer/program/${event.code}/attendance`}>Mark attendance</Link>
          {event.format === 'Competition' && <button className="btn primary" onClick={() => act(`/api/organizer/events/${event.code}/publish-results`, {}, 'Results published.')}>Publish results</button>}
        </div>
      </section>
    })}
  </Shell>
}

export function AttendancePage() {
  const { code } = useParams()
  const { data, error, setError, reload } = useLoad(() => api(`/api/organizer/events/${code}/attendance`), [code])
  async function mark(entryId, participantId, present) {
    try {
      await api(`/api/organizer/events/${code}/attendance/mark`, { method: 'POST', body: { entryId, participantId, present } })
      reload()
    } catch (e) { setError(e.message) }
  }
  if (!data) return <Shell title={`Attendance — ${code}`} error={error}><p>Loading…</p></Shell>
  return <Shell title={`Attendance — ${code}`} error={error}>
    <p>{data.attendanceFinalAt ? 'Final attendance (cannot be revised).' : data.attendanceOpenedAt ? 'Attendance open.' : 'Attendance not open yet.'}</p>
    {data.entries.map(entry => <section className="panel" key={entry.entryId}>
      <h2>Entry {entry.entryId} {entry.settled ? '(settled)' : '(not settled — present not allowed)'}</h2>
      {entry.roster.map(member => <div className="button-row" key={member.participantId}>
        <span>{member.name} ({member.role}) — {member.present === null ? 'unmarked' : member.present ? 'Present' : 'Absent'}</span>
        <button className="btn secondary" onClick={() => mark(entry.entryId, member.participantId, true)}>Present</button>
        <button className="btn secondary" onClick={() => mark(entry.entryId, member.participantId, false)}>Absent</button>
      </div>)}
    </section>)}
    <button className="btn primary" onClick={async () => {
      try { await api(`/api/organizer/events/${code}/attendance/finalize`, { method: 'POST', body: {} }); reload() }
      catch (e) { setError(e.message) }
    }}>Finalize attendance</button>
  </Shell>
}

export function JudgePage() {
  const { data, error, setError, reload } = useLoad(() => api('/api/judge/assignments'))
  async function save(code, entryId, form, submit) {
    try {
      await api(`/api/judge/events/${code}/evaluations`, {
        method: 'POST',
        body: {
          entryId, submit,
          design: form.design.value === '' ? null : Number(form.design.value),
          execution: form.execution.value === '' ? null : Number(form.execution.value),
          impact: form.impact.value === '' ? null : Number(form.impact.value),
        },
      }); reload()
    } catch (e) { setError(e.message) }
  }
  if (!data) return <Shell title="Judge Dashboard" error={error}><p>Loading…</p></Shell>
  return <Shell title="Judge Dashboard" error={error}>
    {data.assignments.map(a => <section className="panel" key={a.code}>
      <h2>{a.code} — {a.title}</h2>
      <p>{a.allocation.day} {timeLabel(a.allocation.startMinutes)}–{timeLabel(a.allocation.endMinutes)} · {a.allocation.venueCode} ·
        Progress {a.progress.submitted}/{a.progress.eligible} submitted</p>
      {!a.attendanceFinal && <p className="muted">Scoring opens after attendance is final.</p>}
      {a.teams.map(team => <form key={team.entryId} className="button-row" onSubmit={e => e.preventDefault()}>
        <span><b>{team.teamName || team.entryId}</b> {team.qualifies ? '' : `— excluded: ${team.reason}`}</span>
        <input name="design" type="number" min="0" max="100" placeholder="Design" defaultValue={team.myEvaluation?.design ?? ''} />
        <input name="execution" type="number" min="0" max="100" placeholder="Execution" defaultValue={team.myEvaluation?.execution ?? ''} />
        <input name="impact" type="number" min="0" max="100" placeholder="Impact" defaultValue={team.myEvaluation?.impact ?? ''} />
        <button className="btn secondary" onClick={e => save(a.code, team.entryId, e.currentTarget.form, false)}>Save draft</button>
        <button className="btn primary" onClick={e => save(a.code, team.entryId, e.currentTarget.form, true)}>Submit scores</button>
        <span>{team.myEvaluation?.status || ''}</span>
      </form>)}
    </section>)}
    {!data.assignments.length && <p>No competitions assigned yet.</p>}
  </Shell>
}

export function ResultsPage() {
  const { code } = useParams()
  const [version, setVersion] = useState('')
  const { data, error, setError, reload } = useLoad(
    () => api(`/api/events/${code}/results${version ? `?version=${version}` : ''}`), [code, version])
  async function appeal(event) {
    event.preventDefault()
    try {
      await api(`/api/events/${code}/appeals`, {
        method: 'POST',
        body: { criterion: event.currentTarget.criterion.value, grounds: event.currentTarget.grounds.value },
      }); reload()
    } catch (e) { setError(e.message) }
  }
  if (!data) return <Shell title={`Results — ${code}`} error={error}><p>Loading…</p></Shell>
  return <Shell title={`Results — ${code}`} error={error}>
    {!data.published ? <p>Results are not published yet. Unpublished evaluations stay private.</p> : <>
      <label>Publication version <select value={version || data.version} onChange={e => setVersion(e.target.value)}>
        {data.versions.map(v => <option key={v} value={v}>Version {v}</option>)}
      </select></label>
      <div className="manage-list">
        {data.rankings.map(row => <div className="manage-row" key={row.entryId}>
          <span className="code">#{row.rank}</span>
          <div><b>{row.teamName || row.entryId}</b>
            <span>Design {row.designAverage.toFixed(2)} · Execution {row.executionAverage.toFixed(2)} ·
              Impact {row.impactAverage.toFixed(2)} · Total {row.total.toFixed(2)}</span></div>
        </div>)}
      </div>
      <form className="panel form-panel" onSubmit={appeal}>
        <h2>Captain appeal (one criterion, within 12 festival hours of first publication)</h2>
        <select name="criterion"><option value="design">Design</option><option value="execution">Execution</option><option value="impact">Impact</option></select>
        <input name="grounds" placeholder="Written grounds" required />
        <button className="btn primary">Submit appeal</button>
      </form>
    </>}
    {data.excluded?.filter(t => t.mine).map(t => <p key={t.entryId}>Your team was excluded: {t.reason}</p>)}
  </Shell>
}

export function AdminOperationsPage() {
  const { data, error, setError, reload } = useLoad(async () => {
    const [venues, pending, appeals, reports, auditRows, users] = await Promise.all([
      api('/api/venues'), api('/api/admin/payments/pending'), api('/api/admin/appeals'),
      api('/api/admin/reports'), api('/api/admin/audit'), api('/api/admin/users?role=Organizer'),
    ])
    return { venues: venues.venues, pending: pending.payments, appeals: appeals.appeals, reports, audit: auditRows.audit, organizers: users.users }
  })
  const [notice, setNotice] = useState('')
  const [statement, setStatement] = useState(null)
  async function act(url, body, message) {
    try { await api(url, { method: 'POST', body }); setNotice(message); reload() }
    catch (e) { setError(e.message) }
  }
  if (!data) return <Shell title="Admin Operations" error={error}><p>Loading…</p></Shell>
  return <Shell title="Admin Operations" error={error}>
    {notice && <p className="success-message">{notice}</p>}
    <section className="panel"><h2>Venues</h2>
      {data.venues.map(v => <p key={v.code}>{v.code} — {v.name} · {v.seats} seats</p>)}
      <form className="button-row" onSubmit={e => {
        e.preventDefault(); const f = e.currentTarget
        act('/api/admin/venues', { code: f.code.value, name: f.name.value, seats: Number(f.seats.value) }, 'Venue saved.')
      }}>
        <input name="code" placeholder="CODE" required /><input name="name" placeholder="Name" required />
        <input name="seats" type="number" min="1" placeholder="Seats" required />
        <button className="btn primary">Save venue</button>
      </form>
    </section>
    <section className="panel"><h2>Pending payments</h2>
      {data.pending.map(p => <form key={p.id} className="button-row" onSubmit={e => e.preventDefault()}>
        <span>{p.eventCode} · {p.reference} · {money(p.amount)} · entry {p.entryId}</span>
        <input name="reason" placeholder="Rejection reason" />
        <button className="btn primary" onClick={() => act(`/api/admin/payments/${p.id}/decide`, { decision: 'Verified' }, 'Payment verified.')}>Verify</button>
        <button className="btn secondary" onClick={e => act(`/api/admin/payments/${p.id}/decide`, { decision: 'Rejected', reason: e.currentTarget.form.reason.value }, 'Payment rejected.')}>Reject</button>
      </form>)}
      {!data.pending.length && <p>None pending.</p>}
    </section>
    <section className="panel"><h2>Statement lookup, refunds, cancellation</h2>
      <form className="button-row" onSubmit={async e => {
        e.preventDefault(); const f = e.currentTarget
        try {
          setStatement(await api(`/api/admin/statement?entryId=${encodeURIComponent(f.entryId.value)}&reference=${encodeURIComponent(f.reference.value)}`))
        } catch (err) { setError(err.message) }
      }}>
        <input name="entryId" placeholder="Entry ID" /><input name="reference" placeholder="or payment reference" />
        <button className="btn secondary">Look up</button>
      </form>
      {statement && <p>{statement.eventCode}: charge {money(statement.charge)}, verified {money(statement.verifiedAmount)},
        balance {money(statement.balance)}, refund due {money(statement.refundDue)}</p>}
      <form className="button-row" onSubmit={e => {
        e.preventDefault(); const f = e.currentTarget
        act(`/api/admin/entries/${f.entryId.value}/refund-installment`,
          { amount: Number(f.amount.value), transactionId: f.transactionId.value }, 'Refund installment paid.')
      }}>
        <input name="entryId" placeholder="Entry ID" required />
        <input name="amount" type="number" min="1" placeholder="Amount" required />
        <input name="transactionId" placeholder="Transaction ID" required />
        <button className="btn primary">Pay refund installment</button>
      </form>
      <form className="button-row" onSubmit={e => {
        e.preventDefault(); const f = e.currentTarget
        act(`/api/admin/events/${f.code.value.toUpperCase()}/cancel`, { reason: f.reason.value }, 'Event cancelled.')
      }}>
        <input name="code" placeholder="Event code" required /><input name="reason" placeholder="Reason" />
        <button className="btn secondary">Cancel event</button>
      </form>
    </section>
    <section className="panel"><h2>Appeals</h2>
      {data.appeals.map(a => <form key={a.id} className="button-row" onSubmit={e => e.preventDefault()}>
        <span>{a.eventCode} · {a.criterion} · {a.status} · based on v{a.basedOnVersion}: {a.grounds}</span>
        <input name="reason" placeholder="Ruling reason" />
        <input name="certifiedScore" type="number" min="0" max="100" placeholder="Certified score" />
        <input name="reviewedVersion" type="number" placeholder="Reviewed version" />
        <button className="btn primary" onClick={e => act(`/api/admin/appeals/${a.id}/rule`, {
          decision: 'Accepted', reason: e.currentTarget.form.reason.value,
          certifiedScore: Number(e.currentTarget.form.certifiedScore.value),
          reviewedVersion: Number(e.currentTarget.form.reviewedVersion.value),
        }, 'Appeal accepted; new ranking published.')}>Accept</button>
        <button className="btn secondary" onClick={e => act(`/api/admin/appeals/${a.id}/rule`, {
          decision: 'Rejected', reason: e.currentTarget.form.reason.value,
          reviewedVersion: Number(e.currentTarget.form.reviewedVersion.value),
        }, 'Appeal rejected.')}>Reject</button>
      </form>)}
      {!data.appeals.length && <p>No appeals.</p>}
    </section>
    <section className="panel"><h2>Reports</h2>
      {data.reports.rows.map(row => <p key={row.eventCode}>{row.eventCode}: confirmed {row.counts.Confirmed},
        waiting {row.counts.Waiting}, withdrawn {row.counts.Withdrawn} · receipts {money(row.verifiedReceipts)} ·
        refunds paid {money(row.refundsPaid)} · outstanding {money(row.refundsOutstanding)} ·
        net {money(row.netCashRetained)}</p>)}
      <p><b>Totals:</b> receipts {money(data.reports.totals.verifiedReceipts)}, refunds paid {money(data.reports.totals.refundsPaid)},
        outstanding {money(data.reports.totals.refundsOutstanding)}, net {money(data.reports.totals.netCashRetained)}</p>
    </section>
    <section className="panel"><h2>Audit trace</h2>
      {data.audit.slice(0, 50).map(row => <p key={row.id}>{new Date(row.at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })} ·
        {row.eventCode || '—'} · {row.action} · {row.actor}</p>)}
    </section>
  </Shell>
}
