import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import './App.css'
import { api } from './api.js'
import { hasRoleAccess, homeForRole, navigationByRole } from './access.js'
import { addCalendarDays } from './date.js'
import { AdminOperationsPage, AttendancePage, JudgePage, MySessionsPage, OrganizerProgramPage, ProgramPage, ResultsPage, StatementsPage } from './task3.jsx'

const Session = createContext(null)

function SessionProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const [festival, setFestival] = useState(null)
  const [bootstrapError, setBootstrapError] = useState('')
  const [unreadNoticeCount, setUnreadNoticeCount] = useState(0)
  useEffect(() => {
    Promise.all([
      api('/api/auth/me').catch(error => ({ user:null, error })),
      api('/api/festival').catch(error => ({ error })),
    ]).then(([session, settings]) => {
      setUser(session.user)
      setFestival(settings.festival ?? null)
      if (settings.error) setBootstrapError(settings.error.message)
      else if (session.error) setBootstrapError(session.error.message)
    })
      .finally(() => setLoading(false))
  }, [])
  return <Session.Provider value={{ user, setUser, loading, festival, setFestival, bootstrapError, unreadNoticeCount, setUnreadNoticeCount }}>{children}</Session.Provider>
}
function useSession() { return useContext(Session) }

function Layout() {
  const { user, setUser, festival, unreadNoticeCount, setUnreadNoticeCount } = useSession()
  const [menu, setMenu] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const [noticeCountError, setNoticeCountError] = useState('')
  const location = useLocation()
  const navigate = useNavigate()
  useEffect(() => {
    if (user?.role !== 'Participant') return
    let active = true
    api('/api/notices/unread-count')
      .then(result => {
        if (active) {
          setUnreadNoticeCount(result.unreadCount)
          setNoticeCountError('')
        }
      })
      .catch(error => {
        if (active) setNoticeCountError(error.message)
      })
    return () => { active = false }
  }, [location.pathname, user, setUnreadNoticeCount])
  const goBack = () => {
    setMenu(false)
    if (window.history.state?.idx > 0) navigate(-1)
    else navigate('/')
  }
  const showBack = location.pathname !== '/' && !/^\/events\/[^/]+$/.test(location.pathname)
  const logout = async () => {
    setLogoutError('')
    try { await api('/api/auth/logout', { method: 'POST' }); setUser(null); navigate('/') }
    catch (error) { setLogoutError(error.message) }
  }
  return <>
    <header className="topbar">
      <Link to="/" className="brand"><span className="brand-mark">UT</span><span>{festival?.title || 'University Technology Festival'}</span></Link>
      <button className="menu-toggle" onClick={() => setMenu(!menu)} aria-label="Toggle navigation" aria-expanded={menu}>☰</button>
      <nav className={menu ? 'nav open' : 'nav'} aria-label="Main navigation" onClick={event => { if (event.target.closest('a')) setMenu(false) }}>
        {showBack && <button type="button" className="btn ghost" onClick={goBack}>← Back</button>}
        <Link to="/">Home</Link><Link to="/events">Events</Link><Link to="/program">Program</Link>
        {user ? <>
          {(navigationByRole[user.role] || []).map(([label, path]) => <Link key={path} to={path}>{label}{path === '/participant/notices' && unreadNoticeCount > 0 && <span className="nav-notice-count" aria-label={`${unreadNoticeCount} unread notices`}>{unreadNoticeCount}</span>}</Link>)}
          {user.role === 'Judge' && <span className="judge-label">Judge</span>}
          <button className="btn ghost" onClick={logout}>Sign Out</button>
        </> : <><Link to="/signin">Sign In</Link><Link className="btn primary" to="/register">Register</Link></>}
      </nav>
    </header>
    {logoutError && <div className="nav-error" role="alert">{logoutError}</div>}
    {noticeCountError && user?.role === 'Participant' && <div className="nav-error" role="alert">Unread notices could not be loaded: {noticeCountError}</div>}
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/events" element={<Events />} />
      <Route path="/events/:code" element={<EventDetails />} />
      <Route path="/program" element={<ProgramPage />} />
      <Route path="/events/:code/results" element={<ResultsPage />} />
      <Route path="/signin" element={<GuestOnly><SignIn /></GuestOnly>} />
      <Route path="/register" element={<GuestOnly><Register /></GuestOnly>} />
      <Route path="/participant" element={<Guard roles={['Participant']}><ParticipantDashboard /></Guard>} />
      <Route path="/participant/entries" element={<Guard roles={['Participant']}><MyEntries /></Guard>} />
      <Route path="/participant/teams" element={<Guard roles={['Participant']}><MyTeams /></Guard>} />
      <Route path="/participant/invitations" element={<Guard roles={['Participant']}><Invitations /></Guard>} />
      <Route path="/participant/notices" element={<Guard roles={['Participant']}><NoticesPage /></Guard>} />
      <Route path="/participant/sessions" element={<Guard roles={['Participant']}><MySessionsPage /></Guard>} />
      <Route path="/participant/statements" element={<Guard roles={['Participant']}><StatementsPage /></Guard>} />
      <Route path="/teams/:id" element={<Guard roles={['Participant']}><TeamDetails /></Guard>} />
      <Route path="/profile" element={<Guard roles={['Participant']}><Profile /></Guard>} />
      <Route path="/organizer" element={<Guard roles={['Organizer']}><OrganizerDashboard /></Guard>} />
      <Route path="/manage-events" element={<Guard roles={['Organizer']}><ManageEvents /></Guard>} />
      <Route path="/organizer/registrations" element={<Guard roles={['Organizer']}><OrganizerRegistrations /></Guard>} />
      <Route path="/organizer/registrations/:code" element={<Guard roles={['Organizer']}><OrganizerEventRegistrations /></Guard>} />
      <Route path="/organizer/program" element={<Guard roles={['Organizer']}><OrganizerProgramPage /></Guard>} />
      <Route path="/organizer/program/:code/attendance" element={<Guard roles={['Organizer']}><AttendancePage /></Guard>} />
      <Route path="/judge" element={<Guard roles={['Judge']}><JudgePage /></Guard>} />
      <Route path="/admin" element={<Guard roles={['Admin']}><AdminDashboard /></Guard>} />
      <Route path="/admin/operations" element={<Guard roles={['Admin']}><AdminOperationsPage /></Guard>} />
      <Route path="/users" element={<Guard roles={['Admin']}><Users /></Guard>} />
      <Route path="*" element={<NotFound />} />
    </Routes>
    <footer className="footer"><span>UNIVERSITY TECHNOLOGY FESTIVAL</span><span>P26 · PKT</span></footer>
  </>
}

function Guard({ roles, children }) {
  const { user, loading } = useSession()
  if (loading) return <Loading />
  if (!user) return <Navigate to="/signin" replace />
  if (!hasRoleAccess(user, roles)) return <main className="content"><ErrorState title="Access denied" message="Your account does not have permission to view this page." /></main>
  return children
}

function GuestOnly({ children }) {
  const { user, loading } = useSession()
  if (loading) return <Loading />
  if (user) return <Navigate to={homeForRole(user.role)} replace />
  return children
}

function Home() {
  const { festival, user, bootstrapError } = useSession()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => { api('/api/home').then(setData).catch(e => setError(e.message)) }, [])
  if (bootstrapError) return <main className="content"><ErrorState title="Festival is unavailable" message={bootstrapError} /></main>
  if (error) return <main className="content"><ErrorState message={error} /></main>
  if (!data || !festival) return <Loading />
  return <main>
    <section className="hero">
      <div className="hero-copy"><span className="eyebrow">HOME · INNOVATION · COLLABORATION · IMPACT</span><h1>{festival.title}</h1>
        <div className="hero-facts"><div><span>DATES</span><b>{formatFestivalDate(festival.firstDate)} — {formatFestivalDate(addCalendarDays(festival.firstDate, 2))}</b></div><div><span>PROFILE ID</span><b>P26</b></div><div><span>FESTIVAL TIME · PKT</span><b>{formatDateTime(festival.clock)}</b></div><div><span>PUBLISHED EVENTS</span><b>{data.totalPublished}</b></div></div>
        {user?.role === 'Judge' && <div className="judge-identity-summary"><b>{user.name}</b><span>{user.email}</span><span>{user.role}</span></div>}
        <div className="hero-actions"><Link className="btn lime" to="/events">Browse Events <span aria-hidden="true">→</span></Link><Link className="btn outline" to="/register">Register</Link><Link className="btn outline" to="/signin">Sign In</Link></div>
      </div>
      <div className="hero-art" aria-hidden="true"><div className="hero-orbit"><div className="hero-core">P26</div></div><div className="float-card one"><span>FESTIVAL</span><b>03 DAYS</b></div><div className="float-card two"><span>PROGRAM</span><b>{data.totalPublished} EVENTS</b></div></div>
    </section>
    <section className="content deadline-section"><div className="section-title"><div><span className="eyebrow dark">SAVE YOUR DATE</span><h2>Next registration deadlines</h2></div><Link to="/events">Browse all events →</Link></div>
      {data.deadlines.length ? <div className="deadline-grid">{data.deadlines.map((event, index) => <Link className="deadline-card" key={event.code} to={`/events/${event.code}`}><span className={`deadline-num n${index}`}>0{index + 1}</span><div><span className="eyebrow dark">{event.format} · {event.code}</span><h3>{event.title}</h3><span className="muted">Closes {formatDateTime(event.closing)} PKT</span></div><span className="arrow">↗</span></Link>)}</div> : <EmptyState title="No upcoming deadlines" message="There are no published events closing after the festival clock." />}
    </section>
  </main>
}

function Events() {
  const [params, setParams] = useSearchParams()
  const [response, setResponse] = useState(null)
  const requestKey = params.toString()
  const queryParams = new URLSearchParams(requestKey)
  const query = { search: queryParams.get('search') || '', format: queryParams.get('format') || '', state: queryParams.get('state') || '', sort: queryParams.get('sort') || 'default', page: Number(queryParams.get('page') || 1) }
  useEffect(() => {
    let active = true
    const request = new URLSearchParams(requestKey)
    if (request.get('sort') === 'default') request.delete('sort')
    api(`/api/events?${request}`).then(result => {
      if (active) setResponse({ key:requestKey, result, error:'' })
    }).catch(error => {
      if (active) setResponse({ key:requestKey, result:null, error:error.message })
    })
    return () => { active = false }
  }, [requestKey])
  const loading = response?.key !== requestKey
  const result = loading ? null : response.result
  const error = loading ? '' : response.error
  const update = (key, value) => { const next = new URLSearchParams(params); if (value) next.set(key, value); else next.delete(key); next.delete('page'); setParams(next) }
  const page = result?.page || query.page
  return <main className="content">
    <PageHeading eyebrow="DISCOVER THE PROGRAM" title="Events" />
    <div className="toolbar">
      <label className="search-field"><span aria-hidden="true">⌕</span><input aria-label="Search events" placeholder="Search title" value={query.search} onChange={e => update('search', e.target.value)} /></label>
      <label className="sr-only" htmlFor="format-filter">Format</label><select id="format-filter" value={query.format} onChange={e => update('format', e.target.value)}><option value="">All formats</option><option>Workshop</option><option>Competition</option></select>
      <label className="sr-only" htmlFor="state-filter">State</label><select id="state-filter" value={query.state} onChange={e => update('state', e.target.value)}><option value="">All states</option><option>Open</option><option>Closed</option><option>Upcoming</option></select>
      <label className="sr-only" htmlFor="sort-filter">Sort</label><select id="sort-filter" value={query.sort} onChange={e => update('sort', e.target.value)}><option value="default">Default order</option><option value="fee-asc">Fee: low to high</option><option value="fee-desc">Fee: high to low</option><option value="closing-asc">Closing: earliest</option><option value="closing-desc">Closing: latest</option></select>
      <button className="clear-button" onClick={() => setParams({})}>Clear Filters</button>
    </div>
    {result && <p className="result-count"><b>{result.total}</b> matching events</p>}
    {error ? <ErrorState message={error} /> : loading ? <Loading /> : result?.events.length ? <>
      <div className="event-grid">{result.events.map(event => <EventCard key={event.code} event={event} />)}</div>
      <Pagination page={page} pages={result.pages} onPage={next => { const p = new URLSearchParams(params); p.set('page', String(next)); setParams(p) }} />
    </> : <EmptyState title="No events found" message="Try a different search or clear the filters." action={<button className="btn primary" onClick={() => setParams({})}>Clear Filters</button>} />}
  </main>
}

function EventCard({ event }) {
  return <Link className="event-card" to={`/events/${event.code}`}><div className="event-card-top"><span className="code">{event.code}</span><StateBadge state={event.state} /></div><h2>{event.title}</h2><p className="event-type">{event.format}</p><div className="event-stats"><span>{event.vacancies} vacancies</span><span>{event.queueSize} waiting</span>{event.myStatus && <b>My status: {event.myStatus}</b>}</div><div className="event-summary"><span><small>ENTRY FEE</small><b>PKR {Number(event.fee).toLocaleString('en-PK')}</b></span><span><small>CLOSES · PKT</small><b>{formatDateTime(event.closing)}</b></span></div><span className="card-link">Event Details <span>→</span></span></Link>
}

function EventDetails() {
  const { code } = useParams()
  const [searchParams] = useSearchParams()
  const { user } = useSession()
  const [response, setResponse] = useState(null)
  const [teamSelection, setTeamSelection] = useState(null)
  const [teamOptions, setTeamOptions] = useState([])
  const [teamName, setTeamName] = useState('')
  const [createdTeamId, setCreatedTeamId] = useState('')
  const [busy, setBusy] = useState(false)
  const [withdrawBusy, setWithdrawBusy] = useState(false)
  const [teamBusy, setTeamBusy] = useState(false)
  const [entryError, setEntryError] = useState('')
  const [entryNotice, setEntryNotice] = useState('')
  const [teamError, setTeamError] = useState('')
  const [withdrawError, setWithdrawError] = useState('')
  const selectedTeamId = searchParams.get('teamId') || ''
  const teamId = teamSelection?.code === code ? teamSelection.value : selectedTeamId
  useEffect(() => {
    let active = true
    api(`/api/events/${encodeURIComponent(code)}`).then(data => {
      if (active) setResponse({ code, event:data.event, error:'' })
    }).catch(error => {
      if (active) setResponse({ code, event:null, error:error.message })
    })
    return () => { active = false }
  }, [code])
  useEffect(() => {
    if (user?.role !== 'Participant') return
    let active = true
    api('/api/participant/teams')
      .then(result => { if (active) setTeamOptions(result.teams) })
      .catch(error => { if (active) setTeamError(error.message) })
    return () => { active = false }
  }, [user])
  async function refreshEvent() {
    const result = await api(`/api/events/${encodeURIComponent(code)}`)
    setResponse({ code, event: result.event, error: '' })
  }
  const current = response?.code === code
  const event = current ? response.event : null
  const error = current ? response.error : ''
  async function submitEntry(submission) {
    submission.preventDefault()
    setBusy(true)
    setEntryError('')
    setEntryNotice('')
    try {
      const result = await api(`/api/events/${encodeURIComponent(code)}/entries`, {
        method: 'POST',
        body: event.format === 'Competition' ? { teamId } : {},
      })
      if (result.duplicate) setEntryNotice(`You already have an active ${result.entry.status.toLowerCase()} entry for this event.`)
      else setEntryNotice(result.entry.status === 'Confirmed' ? 'Your entry is confirmed.' : 'You have been added to the waiting list.')
      await refreshEvent()
    } catch (requestError) {
      setEntryError(requestError.message)
    } finally {
      setBusy(false)
    }
  }
  async function withdrawEventEntry() {
    setWithdrawBusy(true)
    setWithdrawError('')
    try {
      await api(`/api/entries/${encodeURIComponent(event.myEntryId)}/withdraw`, { method: 'POST', body: {} })
      await refreshEvent()
    } catch (requestError) {
      setWithdrawError(requestError.message)
    } finally {
      setWithdrawBusy(false)
    }
  }
  async function submitTeam(submission) {
    submission.preventDefault()
    setTeamBusy(true)
    setTeamError('')
    try {
      const result = await api(`/api/events/${encodeURIComponent(code)}/teams`, {
        method: 'POST',
        body: { name: teamName },
      })
      setCreatedTeamId(result.team.id)
      setTeamSelection({ code, value: result.team.id })
      setTeamName('')
      setTeamOptions((await api('/api/participant/teams')).teams)
    } catch (requestError) {
      setTeamError(requestError.message)
    } finally {
      setTeamBusy(false)
    }
  }
  if (error) return <main className="content"><ErrorState title="Event Details" message={error} /></main>
  if (!event) return <Loading />
  const availableTeams = teamOptions.filter(team =>
    team.competitionCode === code && team.isCaptain && team.memberCount >= 3 &&
    team.memberCount <= 5 && !team.locked && team.registrationStatus === 'Open')
  return <main className="content"><Link className="back-link" to="/events">← Events</Link><div className="detail-card"><div className="detail-body"><span className="code">{event.code}</span><h1>Event Details</h1><h2>{event.title}</h2><p className="description">{event.description}</p><div className="detail-fields">
    <DetailField label="Format" value={event.format} /><DetailField label="Capacity" value={`${event.capacity} entries`} /><DetailField label="Entry Fee" value={`PKR ${Number(event.fee).toLocaleString('en-PK')}`} /><DetailField label="Opening Time" value={`${formatDateTime(event.opening)} PKT`} /><DetailField label="Closing Time" value={`${formatDateTime(event.closing)} PKT`} /><DetailField label="Organizer" value={event.organizer.name} />
    <DetailField label="Occupancy" value={`${event.occupancy} / ${event.capacity}`} /><DetailField label="Vacancies" value={event.vacancies} /><DetailField label="Waiting queue" value={event.queueSize} />{user?.role === 'Participant' && <DetailField label="My status" value={event.myStatus || 'No active entry'} />}
  </div></div><aside className="detail-status"><span className="eyebrow dark">REGISTRATION STATE</span><StateBadge state={event.state} />
    {user?.role === 'Participant' && event.state === 'Open' && !event.myStatus && <form className="form-panel" onSubmit={submitEntry}>
      {event.format === 'Competition' && <label>Team<select value={teamId} onChange={change => setTeamSelection({ code, value: change.target.value })} required><option value="">Select an eligible team</option>{availableTeams.map(team => <option value={team.id} key={team.id}>{team.name} · {team.memberCount} members</option>)}</select>{availableTeams.length === 0 && <small className="muted">Form and complete an unlocked team before entering.</small>}</label>}
      {entryError && <InlineError>{entryError}</InlineError>}
      {entryNotice && <p className="success-message" role="status">{entryNotice}</p>}
      <button className="btn primary" disabled={busy || (event.format === 'Competition' && !availableTeams.length)}>{busy ? 'Submitting…' : event.format === 'Competition' ? (event.vacancies ? 'Enter Team' : 'Join Waiting List') : (event.vacancies ? 'Request Place' : 'Join Waiting List')}</button>
    </form>}
    {user?.role === 'Participant' && event.myStatus && ['Confirmed', 'Waiting'].includes(event.myStatus) && <div className="form-panel"><p className="muted">Your entry is {event.myStatus.toLowerCase()}.</p>{event.canWithdraw && event.state === 'Open' && <>{withdrawError && <InlineError>{withdrawError}</InlineError>}<button type="button" className="btn secondary" onClick={withdrawEventEntry} disabled={withdrawBusy}>{withdrawBusy ? 'Withdrawing…' : 'Withdraw'}</button></>}</div>}
    {user?.role === 'Participant' && event.format === 'Competition' && event.state === 'Open' && <form className="form-panel" onSubmit={submitTeam}>
      <label>Create a team<input value={teamName} onChange={change => setTeamName(change.target.value)} maxLength="120" required /></label>
      {teamError && <InlineError>{teamError}</InlineError>}
      {createdTeamId && <p className="success-message" role="status"><Link to={`/teams/${createdTeamId}`}>Manage your new team</Link></p>}
      <button className="btn secondary" disabled={teamBusy}>{teamBusy ? 'Creating…' : 'Create Team'}</button>
    </form>}
    {!user && event.state === 'Open' && <p><Link to="/signin">Sign in as a participant to enter.</Link></p>}
  </aside></div></main>
}

function SignIn() {
  const { setUser } = useSession()
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('')
    try { const data = await api('/api/auth/login', { method: 'POST', body: { email: event.currentTarget.email.value, password: event.currentTarget.password.value } }); setUser(data.user); navigate(homeForRole(data.user.role)) }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return <AuthPage title="Sign In" subtitle="Sign in to your festival account." onSubmit={submit} busy={busy} error={error} button="Sign In">
    <label>Email<input name="email" type="email" autoComplete="email" required /></label>
    <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
    <p className="auth-switch">New participant? <Link to="/register">Register</Link></p>
  </AuthPage>
}

function Register() {
  const { setUser } = useSession()
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('')
    const form = event.currentTarget
    try { const data = await api('/api/auth/register', { method: 'POST', body: { name: form.name.value, email: form.email.value, password: form.password.value, university: form.university.value, division: form.division.value } }); setUser(data.user); navigate('/participant') }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return <AuthPage title="Register" subtitle="Create a participant account." onSubmit={submit} busy={busy} error={error} button="Register"><label>Name<input name="name" autoComplete="name" required maxLength="100" /></label><label>Email<input name="email" type="email" autoComplete="email" required /></label><label>Password<input name="password" type="password" autoComplete="new-password" minLength="8" required /></label><label>University<input name="university" required maxLength="160" /></label><label>Academic division<select name="division" defaultValue="A"><option>A</option><option>B</option><option>C</option></select></label><p className="auth-switch">Already registered? <Link to="/signin">Sign In</Link></p></AuthPage>
}

function MyEntries() {
  const [entries, setEntries] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api('/api/participant/entries')
      .then(result => setEntries(result.entries))
      .catch(requestError => setError(requestError.message))
  }, [])
  if (error) return <main className="content"><ErrorState title="Entries unavailable" message={error} /></main>
  if (!entries) return <Loading />
  const confirmedCount = entries.filter(entry => entry.status === 'Confirmed').length
  const remaining = Math.max(0, 4 - confirmedCount)
  return <main className="content">
    <PageHeading eyebrow="PARTICIPANT" title="My Entries" />
    <section className="panel allowance-panel"><span>Confirmed entries across the festival</span><b>{confirmedCount} / 4 · {remaining} remaining</b></section>
    {entries.length ? <div className="entry-history">{entries.map(entry => {
      const captain = entry.rosterSnapshot.find(member => member.role === 'Captain')
      return <article className="panel entry-history-card" key={entry.id}>
        <div className="entry-history-heading"><div><span className="code">{entry.eventCode}</span><h2><Link to={`/events/${entry.eventCode}`}>{entry.eventTitle}</Link></h2></div><StateBadge state={entry.status} /></div>
        <dl className="entry-facts">
          <div><dt>Entry ID</dt><dd className="break-id">{entry.id}</dd></div>
          <div><dt>Submitted</dt><dd>{formatDateTime(entry.submittedAt)} PKT</dd></div>
          <div><dt>Confirmed</dt><dd>{entry.confirmedAt ? `${formatDateTime(entry.confirmedAt)} PKT` : 'Not confirmed'}</dd></div>
          <div><dt>Original captain / entrant</dt><dd>{captain?.name || entry.rosterSnapshot[0]?.name}</dd></div>
        </dl>
        <h3>Roster at submission</h3>
        <ul className="roster-list">{entry.rosterSnapshot.map(member => <li key={member.participant}><span>{member.name}</span><b>{member.role}</b></li>)}</ul>
      </article>
    })}</div> : <EmptyState title="No entry history" message="Your confirmations, waiting entries and past entries will appear here." />}
  </main>
}

function MyTeams() {
  const { user } = useSession()
  const [data, setData] = useState(null)
  const [openEvents, setOpenEvents] = useState([])
  const [teamViews, setTeamViews] = useState([])
  const [competitionCode, setCompetitionCode] = useState('')
  const [teamName, setTeamName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    let active = true
    Promise.all([api('/api/participant/teams'), api('/api/participant/dashboard')])
      .then(async ([teams, dashboard]) => {
        const views = await Promise.all(teams.teams.map(team =>
          api(`/api/participant/teams/${encodeURIComponent(team.id)}`).then(result => result.team)))
        if (active) {
          setData(teams)
          setTeamViews(views)
          setOpenEvents(dashboard.openEvents.filter(event => event.format === 'Competition'))
          setError('')
        }
      })
      .catch(requestError => { if (active) setError(requestError.message) })
    return () => { active = false }
  }, [refresh])
  async function formTeam(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api(`/api/events/${encodeURIComponent(competitionCode)}/teams`, {
        method: 'POST',
        body: { name: teamName },
      })
      setTeamName('')
      setCompetitionCode('')
      setRefresh(value => value + 1)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }
  if (error && !data) return <main className="content"><ErrorState title="Teams unavailable" message={error} /></main>
  if (!data) return <Loading />
  return <main className="content">
    <PageHeading eyebrow="PARTICIPANT" title="My Teams" />
    {error && <InlineError>{error}</InlineError>}
    {openEvents.some(event => !data.teams.some(team => team.competitionCode === event.code)) && <form className="panel form-panel team-create-form" onSubmit={formTeam}>
      <h2>Form a team</h2>
      <label>Open Competition<select value={competitionCode} onChange={event => setCompetitionCode(event.target.value)} required><option value="">Select Competition</option>{openEvents.filter(event => !data.teams.some(team => team.competitionCode === event.code)).map(event => <option value={event.code} key={event.code}>{event.code} · {event.title}</option>)}</select></label>
      <label>Team name<input value={teamName} onChange={event => setTeamName(event.target.value)} maxLength="120" required /></label>
      <button className="btn primary" disabled={busy}>{busy ? 'Creating…' : 'Create Team'}</button>
    </form>}
    {teamViews.length ? <div className="team-list">{teamViews.map(team => <article className="panel team-card" key={team.id}>
      <div className="entry-history-heading"><div><span className="code">{team.competitionCode}</span><h2><Link to={`/teams/${team.id}`}>{team.name}</Link></h2></div><StateBadge state={team.registrationStatus} /></div>
      <DetailField label="Captain" value={team.captain.name} />
      <DetailField label="Accepted roster" value={team.acceptedMembers.map(member => member.name).join(', ')} />
      <DetailField label="Outstanding invitations" value={team.invitations.map(invitation => invitation.recipient.email).join(', ') || 'None'} />
      <div className="button-row"><Link className="btn secondary" to={`/teams/${team.id}`}>Manage team</Link>{team.captain.id === user.id && team.registrationStatus === 'Open' && team.acceptedMembers.length >= 3 && team.acceptedMembers.length <= 5 && !team.locked && <Link className="btn primary" to={`/events/${team.competitionCode}?teamId=${team.id}`}>Enter</Link>}</div>
    </article>)}</div> : <EmptyState title="No teams yet" message="Form a team for an open Competition or accept an invitation." />}
    {data.invitations.length > 0 && <p className="muted"><Link to="/participant/invitations">Review {data.invitations.length} pending invitation(s) →</Link></p>}
  </main>
}

function Invitations() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    api('/api/participant/invitations')
      .then(setData)
      .catch(requestError => setError(requestError.message))
  }, [refresh])
  async function respond(invitation, outcome) {
    setBusy(invitation.id)
    setError('')
    try {
      await api(`/api/participant/invitations/${encodeURIComponent(invitation.id)}/respond`, {
        method: 'POST',
        body: { outcome },
      })
      setRefresh(value => value + 1)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy('')
    }
  }
  async function revoke(invitation) {
    setBusy(invitation.id)
    setError('')
    try {
      await api(`/api/participant/invitations/${encodeURIComponent(invitation.id)}/revoke`, { method: 'POST' })
      setRefresh(value => value + 1)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy('')
    }
  }
  if (error && !data) return <main className="content"><ErrorState title="Invitations unavailable" message={error} /></main>
  if (!data) return <Loading />
  return <main className="content">
    <PageHeading eyebrow="PARTICIPANT" title="Invitations" />
    {error && <InlineError>{error}</InlineError>}
    <InvitationList title="Received" invitations={data.received} busy={busy} onRespond={respond} />
    <InvitationList title="Sent" invitations={data.sent} busy={busy} onRevoke={revoke} />
  </main>
}

function InvitationList({ title, invitations, busy, onRespond, onRevoke }) {
  return <section className="panel invitation-panel"><h2>{title}</h2>{invitations.length ? <div className="invitation-list">{invitations.map(invitation => <article className="invitation-row" key={invitation.id}>
    <div><div className="notice-meta"><span className="code">{invitation.competitionCode}</span><time dateTime={invitation.createdAt}>{formatDateTime(invitation.createdAt)} PKT</time></div>
      <p>{invitation.canViewTeam ? <Link to={`/teams/${invitation.teamId}`}>{invitation.teamName}</Link> : invitation.teamName} · {invitation.competitionTitle}</p>
      <small>From {invitation.sender.name} ({invitation.sender.email}) · To {invitation.recipient.name} ({invitation.recipient.email})</small>
      {invitation.resolvedAt && <small className="invitation-resolved"> · Resolved {formatDateTime(invitation.resolvedAt)} PKT</small>}
    </div>
    <b className="invitation-outcome">{invitation.outcome}</b>
    {invitation.outcome === 'Pending' && onRespond && <div className="button-row"><button className="btn primary" disabled={busy === invitation.id} onClick={() => onRespond(invitation, 'Accepted')}>{busy === invitation.id ? 'Saving…' : 'Accept'}</button><button className="btn ghost" disabled={busy === invitation.id} onClick={() => onRespond(invitation, 'Declined')}>Decline</button></div>}
    {invitation.outcome === 'Pending' && onRevoke && invitation.canRevoke && <button className="btn ghost" disabled={busy === invitation.id} onClick={() => onRevoke(invitation)}>Revoke</button>}
  </article>)}</div> : <EmptyState title={`No ${title.toLowerCase()} invitations`} message={title === 'Received' ? 'Invitations sent to you will appear here.' : 'Invitations you send will appear here.'} />}</section>
}

function NoticesPage() {
  const { setUnreadNoticeCount } = useSession()
  const [notices, setNotices] = useState(null)
  const [unreadCount, setUnreadCount] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  useEffect(() => {
    Promise.all([api('/api/notices'), api('/api/notices/unread-count')])
      .then(([noticeResult, countResult]) => {
        setNotices(noticeResult.notices)
        setUnreadCount(countResult.unreadCount)
        setUnreadNoticeCount(countResult.unreadCount)
      })
      .catch(requestError => setError(requestError.message))
  }, [setUnreadNoticeCount])
  async function markRead(notice) {
    setBusy(notice.id)
    setError('')
    try {
      const result = await api(`/api/notices/${encodeURIComponent(notice.id)}/read`, { method: 'PATCH' })
      setNotices(current => current.map(item => item.id === notice.id ? result.notice : item))
      if (!notice.read) {
        setUnreadCount(count => Math.max(0, count - 1))
        setUnreadNoticeCount(count => Math.max(0, count - 1))
      }
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy('')
    }
  }
  async function markAllRead() {
    setBusy('all')
    setError('')
    try {
      await api('/api/notices/read-all', { method: 'PATCH' })
      setNotices(current => current.map(notice => ({ ...notice, read: true })))
      setUnreadCount(0)
      setUnreadNoticeCount(0)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy('')
    }
  }
  if (error && !notices) return <main className="content"><ErrorState title="Notices unavailable" message={error} /></main>
  if (!notices) return <Loading />
  return <main className="content">
    <div className="heading-row"><PageHeading eyebrow="PARTICIPANT" title="Notices" /><button className="btn secondary" disabled={!unreadCount || busy !== ''} onClick={markAllRead}>Mark all as read</button></div>
    <p className="clock-note">{unreadCount} unread notices</p>
    {error && <InlineError>{error}</InlineError>}
    {notices.length ? <div className="panel notice-list">{notices.map(notice => <article className={`notice-item ${notice.read ? 'read' : 'unread'}`} key={notice.id}>
      <div><div className="notice-meta"><span className="code">{notice.eventCode}</span><time dateTime={notice.createdAt}>{formatDateTime(notice.createdAt)} PKT</time></div>
        <p><b>{notice.action}</b>{notice.reason && <span className="notice-reason"> · {notice.reason}</span>}</p>
        <NoticeReference notice={notice} />
      </div>
      {!notice.read && <button className="small-button" onClick={() => markRead(notice)} disabled={busy !== ''}>{busy === notice.id ? 'Saving…' : 'Mark as read'}</button>}
    </article>)}</div> : <EmptyState title="No notices" message="Updates about your entries and team invitations will appear here." />}
  </main>
}

function ParticipantDashboard() {
  const { user, setUnreadNoticeCount } = useSession()
  const [data, setData] = useState(null)
  const [entries, setEntries] = useState([])
  const [teamData, setTeamData] = useState({ teams: [], invitations: [] })
  const [notices, setNotices] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [error, setError] = useState('')
  const [entryError, setEntryError] = useState('')
  const [busyEntry, setBusyEntry] = useState('')
  const [teamError, setTeamError] = useState('')
  const [busyInvitation, setBusyInvitation] = useState('')
  const [noticeError, setNoticeError] = useState('')
  const [busyNotice, setBusyNotice] = useState('')
  useEffect(() => {
    Promise.all([
      api('/api/participant/dashboard'),
      api('/api/participant/entries'),
      api('/api/participant/teams'),
    ])
      .then(([dashboard, result, teams]) => {
        setData(dashboard)
        setEntries(result.entries)
        setTeamData(teams)
      })
      .catch(e => setError(e.message))
  }, [])
  const refreshNotices = useCallback(async () => {
    try {
      const [noticeResult, unreadResult] = await Promise.all([
        api('/api/notices'),
        api('/api/notices/unread-count'),
      ])
      setNotices(noticeResult.notices)
      setUnreadCount(unreadResult.unreadCount)
      setUnreadNoticeCount(unreadResult.unreadCount)
      setNoticeError('')
    } catch (requestError) {
      setNoticeError(requestError.message)
    }
  }, [setUnreadNoticeCount])
  useEffect(() => {
    Promise.all([api('/api/notices'), api('/api/notices/unread-count')])
      .then(([noticeResult, unreadResult]) => {
        setNotices(noticeResult.notices)
        setUnreadCount(unreadResult.unreadCount)
        setUnreadNoticeCount(unreadResult.unreadCount)
      })
      .catch(requestError => setNoticeError(requestError.message))
  }, [setUnreadNoticeCount])
  async function markNoticeRead(notice) {
    setBusyNotice(notice.id)
    setNoticeError('')
    try {
      const result = await api(`/api/notices/${encodeURIComponent(notice.id)}/read`, { method: 'PATCH' })
      setNotices(current => current.map(item => item.id === notice.id ? result.notice : item))
      if (!notice.read) {
        setUnreadCount(count => Math.max(0, count - 1))
        setUnreadNoticeCount(count => Math.max(0, count - 1))
      }
    } catch (requestError) {
      setNoticeError(requestError.message)
    } finally {
      setBusyNotice('')
    }
  }
  async function markAllNoticesRead() {
    setBusyNotice('all')
    setNoticeError('')
    try {
      await api('/api/notices/read-all', { method: 'PATCH' })
      setNotices(current => current.map(notice => ({ ...notice, read: true })))
      setUnreadCount(0)
      setUnreadNoticeCount(0)
    } catch (requestError) {
      setNoticeError(requestError.message)
    } finally {
      setBusyNotice('')
    }
  }
  async function withdraw(entry) {
    setBusyEntry(entry.id)
    setEntryError('')
    try {
      const result = await api(`/api/entries/${encodeURIComponent(entry.id)}/withdraw`, { method: 'POST', body: {} })
      setEntries(current => current.map(item => item.id === entry.id ? result.entry : item))
      await refreshNotices()
    } catch (requestError) {
      setEntryError(requestError.message)
    } finally {
      setBusyEntry('')
    }
  }
  async function respondToTeamInvitation(invitation, outcome) {
    setBusyInvitation(invitation.id)
    setTeamError('')
    try {
      await api(`/api/participant/invitations/${encodeURIComponent(invitation.id)}/respond`, {
        method: 'POST',
        body: { outcome },
      })
      setTeamData(await api('/api/participant/teams'))
      await refreshNotices()
    } catch (requestError) {
      setTeamError(requestError.message)
    } finally {
      setBusyInvitation('')
    }
  }
  if (error) return <main className="content"><ErrorState message={error} /></main>
  if (!data) return <Loading />
  return <main className="content"><PageHeading eyebrow="PARTICIPANT" title="Participant Dashboard" /><p className="clock-note">Stored festival clock · {formatDateTime(data.clock)} PKT</p><div className="dashboard-columns"><section className="panel"><h2>Open events</h2>{data.openEvents.length ? data.openEvents.map(e => <EventRow key={e.code} event={e} />) : <EmptyState title="No open events" message="There are no events currently open." />}</section><ProfileCard user={user} /></div><section className="panel notice-panel"><div className="notice-heading"><h2>Notices <span className="notice-count" aria-label={`${unreadCount} unread notices`}>{unreadCount} unread</span></h2><Link to="/participant/notices">View all notices →</Link><button className="btn secondary" onClick={markAllNoticesRead} disabled={!unreadCount || busyNotice !== ''}>Mark all read</button></div>{noticeError && <InlineError>{noticeError}</InlineError>}{notices.length ? <div className="notice-list">{notices.slice(0, 5).map(notice => <article className={notice.read ? 'notice-item read' : 'notice-item unread'} key={notice.id}><div><div className="notice-meta"><span className="code">{notice.eventCode}</span><time dateTime={notice.createdAt}>{formatDateTime(notice.createdAt)} PKT</time></div><p><b>{notice.action}</b>{notice.reason && <span className="notice-reason"> · {notice.reason}</span>}</p></div>{!notice.read && <button className="small-button" onClick={() => markNoticeRead(notice)} disabled={busyNotice !== ''}>Mark read</button>}</article>)}</div> : <EmptyState title="No notices" message="Updates about your entries and team invitations will appear here." />}</section><section className="panel"><h2>My entries</h2>{entryError && <InlineError>{entryError}</InlineError>}{entries.length ? entries.map(entry => <div className="total-row" key={entry.id}><span><Link to={`/events/${entry.eventCode}`}>{entry.eventTitle}</Link><small> · {entry.eventCode} · {entry.type}</small></span><b>{entry.status}</b>{entry.canWithdraw && ['Confirmed', 'Waiting'].includes(entry.status) && new Date(data.clock) < new Date(entry.eventClosing) && <button className="btn secondary" onClick={() => withdraw(entry)} disabled={busyEntry === entry.id}>{busyEntry === entry.id ? 'Withdrawing…' : 'Withdraw'}</button>}</div>) : <EmptyState title="No entries yet" message="Enter an open event to see it here." />}<Link className="dashboard-view-all" to="/participant/entries">View all entries →</Link></section><section className="panel"><h2>Teams and invitations</h2>{teamError && <InlineError>{teamError}</InlineError>}{teamData.teams.map(team => <div className="total-row" key={team.id}><span><Link to={`/teams/${team.id}`}>{team.name}</Link><small> · {team.competitionCode} · {team.registrationStatus}</small></span><span>{team.isCaptain ? 'Captain' : 'Member'}</span></div>)}{teamData.invitations.map(invitation => <div className="total-row" key={invitation.id}><span><Link to={`/teams/${invitation.teamId}`}>{invitation.teamName}</Link><small> · {invitation.competitionCode} · invited by {invitation.senderName}</small></span><button className="btn secondary" disabled={busyInvitation === invitation.id || invitation.registrationStatus !== 'Open'} onClick={() => respondToTeamInvitation(invitation, 'Accepted')}>{busyInvitation === invitation.id ? 'Responding…' : 'Accept'}</button><button className="btn ghost" disabled={busyInvitation === invitation.id} onClick={() => respondToTeamInvitation(invitation, 'Declined')}>Decline</button></div>)}{!teamData.teams.length && !teamData.invitations.length && <EmptyState title="No teams or invitations" message="Create a team from an open Competition event." />}<Link className="dashboard-view-all" to="/participant/teams">View teams →</Link></section></main>
}

function TeamDetails() {
  const { id } = useParams()
  const { user } = useSession()
  const navigate = useNavigate()
  const [response, setResponse] = useState(null)
  const [actionError, setActionError] = useState('')
  const [email, setEmail] = useState('')
  const [captainSelection, setCaptainSelection] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    api(`/api/participant/teams/${encodeURIComponent(id)}`)
      .then(result => { if (active) setResponse({ id, team: result.team, error: '' }) })
      .catch(requestError => { if (active) setResponse({ id, team: null, error: requestError.message }) })
    return () => { active = false }
  }, [id])
  const current = response?.id === id
  const team = current ? response.team : null
  const error = current ? response.error : ''
  const nextCaptain = captainSelection?.teamId === id ? captainSelection.value : ''

  async function refresh() {
    const result = await api(`/api/participant/teams/${encodeURIComponent(id)}`)
    setResponse({ id, team: result.team, error: '' })
  }
  async function submitInvitation(submission) {
    submission.preventDefault()
    setBusy(true)
    setActionError('')
    try {
      await api(`/api/participant/teams/${encodeURIComponent(id)}/invitations`, {
        method: 'POST',
        body: { email },
      })
      setEmail('')
      await refresh()
    } catch (requestError) {
      setActionError(requestError.message)
    } finally {
      setBusy(false)
    }
  }
  async function teamAction(url, body = {}) {
    setBusy(true)
    setActionError('')
    try {
      await api(url, { method: 'POST', body })
      await refresh()
      setCaptainSelection(null)
    } catch (requestError) {
      setActionError(requestError.message)
    } finally {
      setBusy(false)
    }
  }
  async function leave() {
    setBusy(true)
    setActionError('')
    try {
      await api(`/api/participant/teams/${encodeURIComponent(id)}/leave`, { method: 'POST', body: {} })
      navigate('/participant')
    } catch (requestError) {
      setActionError(requestError.message)
      setBusy(false)
    }
  }

  if (error) return <main className="content"><ErrorState title="Team unavailable" message={error} /></main>
  if (!team) return <Loading />
  const isCaptain = team.captain.id === user.id
  const canChangeRoster = team.registrationStatus === 'Open' && !team.locked
  const otherMembers = team.acceptedMembers.filter(member => member.id !== team.captain.id)
  return <main className="content">
    <PageHeading eyebrow={`COMPETITION · ${team.competitionCode}`} title={team.name} />
    <div className="panel">
      <DetailField label="Registration status" value={team.registrationStatus} />
      <DetailField label="Roster" value={team.locked ? 'Locked' : 'Unlocked'} />
      <DetailField label="Captain" value={team.captain.name} />
      <DetailField label="Team ID" value={team.id} />
      {isCaptain && team.registrationStatus === 'Open' && team.acceptedMembers.length >= 3 && team.acceptedMembers.length <= 5 && <Link className="btn primary" to={`/events/${team.competitionCode}?teamId=${team.id}`}>Enter Competition</Link>}
    </div>
    <section className="panel"><h2>Accepted roster</h2>{team.acceptedMembers.map(member => <div className="total-row" key={member.id}><span>{member.name}<small> · {member.email}</small></span><b>{member.id === team.captain.id ? 'Captain' : 'Member'}</b></div>)}</section>
    <section className="panel"><h2>Outstanding invitations</h2>{team.invitations.length ? team.invitations.map(invitation => <div className="total-row" key={invitation.id}><span>{invitation.recipient.name}<small> · {invitation.recipient.email}</small></span>{isCaptain && <button className="btn ghost" onClick={() => teamAction(`/api/participant/invitations/${encodeURIComponent(invitation.id)}/revoke`)} disabled={busy}>Revoke</button>}</div>) : <EmptyState title="No pending invitations" message="Invite Participants to fill the roster." />}</section>
    {isCaptain && canChangeRoster && <form className="panel form-panel" onSubmit={submitInvitation}><h2>Invite a Participant</h2><label>Registered Participant email<input type="email" value={email} onChange={change => setEmail(change.target.value)} required /></label><button className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Send Invitation'}</button></form>}
    {isCaptain && canChangeRoster && otherMembers.length > 0 && <form className="panel form-panel" onSubmit={submission => { submission.preventDefault(); teamAction(`/api/participant/teams/${encodeURIComponent(id)}/transfer-captaincy`, { captainId: nextCaptain }) }}><h2>Transfer Captaincy</h2><label>New captain<select value={nextCaptain} onChange={change => setCaptainSelection({ teamId: id, value: change.target.value })} required><option value="">Select an accepted member</option>{otherMembers.map(member => <option value={member.id} key={member.id}>{member.name}</option>)}</select></label><button className="btn secondary" disabled={busy || !nextCaptain}>Transfer leadership</button></form>}
    {!isCaptain && canChangeRoster && <button className="btn secondary" onClick={leave} disabled={busy}>Leave Team</button>}
    {isCaptain && <p className="muted">Transfer captaincy to an accepted member before leaving the team.</p>}
    {actionError && <InlineError>{actionError}</InlineError>}
    <Link className="back-link" to="/participant">← Participant Dashboard</Link>
  </main>
}

function Profile() {
  const { user, setUser } = useSession()
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError(''); setSuccess('')
    const form = event.currentTarget
    try { const result = await api('/api/participant/profile', { method: 'PATCH', body: { name: form.name.value, university: form.university.value } }); setUser(result.user); setSuccess('Profile saved.') }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return <main className="content"><PageHeading eyebrow="PARTICIPANT" title="My Profile" /><form className="panel form-panel" onSubmit={submit}><label>Name<input name="name" defaultValue={user.name} required maxLength="100" /></label><label>University<input name="university" defaultValue={user.university} required maxLength="160" /></label><DetailField label="Email" value={user.email} /><DetailField label="Academic division" value={user.division} />{error && <InlineError>{error}</InlineError>}{success && <p className="success-message">{success}</p>}<button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></form></main>
}

function ProfileCard({ user }) {
  return <section className="panel profile-card"><div className="avatar">{initials(user.name)}</div><h2>{user.name}</h2><p>{user.email}</p><DetailField label="University" value={user.university} /><DetailField label="Academic division" value={user.division} /><Link className="btn secondary" to="/profile">My Profile</Link></section>
}

function OrganizerRegistrations() {
  const [events, setEvents] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api('/api/organizer/registrations')
      .then(result => setEvents(result.events))
      .catch(requestError => setError(requestError.message))
  }, [])
  if (error) return <main className="content"><ErrorState title="Event registrations unavailable" message={error} /></main>
  if (!events) return <Loading />
  return <main className="content">
    <PageHeading eyebrow="ORGANIZER" title="Event Registrations" />
    {events.length ? <div className="registration-event-list">{events.map(event => <Link className="panel registration-event-card" to={`/organizer/registrations/${encodeURIComponent(event.code)}`} key={event.code}>
      <div className="entry-history-heading"><div><span className="code">{event.code}</span><h2>{event.title}</h2></div><StateBadge state={event.state} /></div>
      <div className="event-stats"><span>Capacity: {event.capacity}</span><span>Occupancy: {event.occupancy}</span><span>Vacancies: {event.vacancies}</span><b>Queue: {event.queueSize}</b></div>
    </Link>)}</div> : <EmptyState title="No events yet" message="Create an event to manage its registrations." action={<Link className="btn primary" to="/manage-events">Manage Events</Link>} />}
  </main>
}

function OrganizerEventRegistrations() {
  const { code } = useParams()
  const [response, setResponse] = useState(null)
  const [reasons, setReasons] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    let active = true
    api(`/api/organizer/registrations/${encodeURIComponent(code)}`)
      .then(result => { if (active) setResponse({ code, result, error: '' }) })
      .catch(requestError => { if (active) setResponse({ code, result: null, error: requestError.message }) })
    return () => { active = false }
  }, [code, refresh])
  const current = response?.code === code
  const data = current ? response.result : null
  const loadError = current ? response.error : ''
  async function withdraw(entry) {
    setBusy(entry.id)
    setError('')
    try {
      await api(`/api/entries/${encodeURIComponent(entry.id)}/withdraw`, {
        method: 'POST',
        body: { reason: reasons[entry.id] || '' },
      })
      setReasons(currentReasons => ({ ...currentReasons, [entry.id]: '' }))
      setRefresh(value => value + 1)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy('')
    }
  }
  if (loadError) return <main className="content"><ErrorState title="Registrations unavailable" message={loadError} /></main>
  if (!data) return <Loading />
  const { event, entries } = data
  return <main className="content">
    <Link className="back-link" to="/organizer/registrations">← Event Registrations</Link>
    <PageHeading eyebrow={`ORGANIZER · ${event.code}`} title={event.title} />
    <div className="registration-stats">
      <div className="stat-card"><span>Capacity</span><b>{event.capacity}</b></div>
      <div className="stat-card"><span>Occupancy</span><b>{event.occupancy}</b></div>
      <div className="stat-card"><span>Vacancies</span><b>{event.vacancies}</b></div>
      <div className="stat-card"><span>Queue size</span><b>{event.queueSize}</b></div>
    </div>
    {error && <InlineError>{error}</InlineError>}
    {entries.length ? <div className="registration-claims">{entries.map(entry => <article className="panel registration-claim" key={entry.id}>
      <div className="entry-history-heading"><div><span className="code">{entry.type === 'team' ? 'TEAM' : 'INDIVIDUAL'} · {entry.divisionSnapshot}</span><p className="claim-id">Entry {entry.id}</p></div><StateBadge state={entry.status} /></div>
      <div className="claim-facts"><span>Submitted {formatDateTime(entry.submittedAt)} PKT</span><span>Confirmed {entry.confirmedAt ? `${formatDateTime(entry.confirmedAt)} PKT` : '—'}</span>{entry.queuePosition && <b>Queue position {entry.queuePosition}</b>}</div>
      <h3>Roster snapshot</h3>
      <ul className="roster-list">{entry.rosterSnapshot.map(member => <li key={member.participant}><span>{member.name}</span><b>{member.role}</b></li>)}</ul>
      {entry.status === 'Waiting' && <div className="claim-blockers"><b>Allowance blockers</b>{entry.blockingMembers.length ? <ul>{entry.blockingMembers.map(member => <li key={member.participantId}>{member.name} · {member.confirmedEntries} confirmed</li>)}</ul> : <p>No members are currently blocking this claim.</p>}</div>}
      {['Confirmed', 'Waiting'].includes(entry.status) && <form className="withdraw-entry-form" onSubmit={event => { event.preventDefault(); withdraw(entry) }}>
        <label>Withdrawal reason (required)<textarea value={reasons[entry.id] || ''} onChange={event => setReasons(currentReasons => ({ ...currentReasons, [entry.id]: event.target.value }))} maxLength="500" required rows="2" /></label>
        <button className="btn secondary" disabled={busy !== ''}>{busy === entry.id ? 'Withdrawing…' : 'Withdraw entry'}</button>
      </form>}
    </article>)}</div> : <EmptyState title="No registrations" message="Entries and waitlist claims for this event will appear here." />}
  </main>
}

function OrganizerDashboard() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => { api('/api/organizer/dashboard').then(setData).catch(e => setError(e.message)) }, [])
  if (error) return <main className="content"><ErrorState message={error} /></main>
  if (!data) return <Loading />
  return <main className="content"><PageHeading eyebrow="ORGANIZER" title="Organizer Dashboard" /><p className="clock-note">Stored festival clock · {formatDateTime(data.clock)} PKT</p><div className="stat-grid">{['Draft', 'Open', 'Closed', 'Upcoming'].map(state => <div className="stat-card" key={state}><span>{state}</span><b>{data.counts[state]}</b></div>)}</div><section className="panel dashboard-action"><div><h2>Your event program</h2><p>Search and manage events owned by your account.</p></div><Link className="btn primary" to="/manage-events">Manage Events</Link></section></main>
}

function ManageEvents() {
  const [search, setSearch] = useState('')
  const [response, setResponse] = useState(null)
  const [refresh, setRefresh] = useState(0)
  const [actionError, setActionError] = useState('')
  const [editing, setEditing] = useState(null)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    let active = true
    api(`/api/organizer/events?search=${encodeURIComponent(search.trim())}`).then(data => {
      if (active) setResponse({ search, events:data.events, error:'' })
    }).catch(error => {
      if (active) setResponse({ search, events:[], error:error.message })
    })
    return () => { active = false }
  }, [search, refresh])
  const loading = response?.search !== search
  const events = loading ? [] : response.events
  const error = actionError || (loading ? '' : response.error)
  async function action(code, verb) {
    setActionError(''); setNotice('')
    try { await api(`/api/organizer/events/${encodeURIComponent(code)}/${verb}`, { method: 'POST' }); setNotice(`Event ${verb === 'publish' ? 'published' : 'unpublished'}.`); setRefresh(value => value + 1) } catch (e) { setActionError(e.message) }
  }
  return <main className="content"><div className="heading-row"><PageHeading eyebrow="ORGANIZER" title="Manage Events" /><button className="btn primary" onClick={() => setEditing({})}>Create Event</button></div><label className="search-field standalone"><span aria-hidden="true">⌕</span><input aria-label="Search owned events by title or code" placeholder="Search title or code" value={search} onChange={e => setSearch(e.target.value)} /></label>{error && <InlineError>{error}</InlineError>}{notice && <p className="success-message">{notice}</p>}
    {loading ? <Loading /> : events.length ? <div className="manage-list">{events.map(event => <div className="manage-row" key={event.code}><span className="code">{event.code}</span><div><b>{event.title}</b><span>{event.format} · PKR {event.fee}</span></div><StateBadge state={event.state} /><button className="small-button" onClick={() => setEditing(event)}>Edit</button><button className="small-button" disabled={event.state === 'Open' || event.state === 'Closed'} onClick={() => action(event.code, event.published ? 'unpublish' : 'publish')}>{event.published ? 'Unpublish' : 'Publish'}</button></div>)}</div> : <EmptyState title="No events yet" message="Create an event to start building your program." action={<button className="btn primary" onClick={() => setEditing({})}>Create Event</button>} />}
    {editing && <EventEditor event={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setRefresh(value => value + 1) }} />}
  </main>
}

function EventEditor({ event, onClose, onSaved }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const isNew = !event.code
  const onlyTextEditable = event.published && event.state !== 'Upcoming'
  async function submit(e) {
    e.preventDefault(); setError(''); setBusy(true)
    const f = e.currentTarget
    const body = onlyTextEditable
      ? { title:f.elements.title.value, description:f.elements.description.value }
      : Object.fromEntries(['code','title','description','format','capacity','fee','opening','closing'].map(key => [key, f.elements[key].value]))
    try { await api(isNew ? '/api/organizer/events' : `/api/organizer/events/${encodeURIComponent(event.code)}`, { method: isNew ? 'POST' : 'PATCH', body }); onSaved() }
    catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  return <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}><form className="modal" onSubmit={submit}><div className="modal-heading"><h2>{isNew ? 'Create Event' : `Edit Event · ${event.code}`}</h2><button type="button" className="icon-button" onClick={onClose} aria-label="Close">×</button></div><div className="form-grid">
    {!onlyTextEditable && <label>Code<input name="code" defaultValue={event.code} disabled={!isNew} pattern="[A-Z0-9]+" required /></label>}<label>Title<input name="title" defaultValue={event.title} required /></label><label className="wide">Description<textarea name="description" defaultValue={event.description} required rows="3" /></label>{!onlyTextEditable && <><label>Format<select name="format" defaultValue={event.format || 'Workshop'}><option>Workshop</option><option>Competition</option></select></label><label>Capacity<input name="capacity" type="number" min="1" max="22" defaultValue={event.capacity ?? 1} required /></label><label>Entry fee<input name="fee" type="number" min="0" max="6000" defaultValue={event.fee ?? 0} required /></label><label>Opening Time<input name="opening" type="datetime-local" defaultValue={toLocalInput(event.opening)} required /></label><label>Closing Time<input name="closing" type="datetime-local" defaultValue={toLocalInput(event.closing)} required /></label></>}
  </div>{error && <InlineError>{error}</InlineError>}<button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></form></div>
}

function AdminDashboard() {
  const { setFestival } = useSession()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { api('/api/admin/dashboard').then(setData).catch(e => setError(e.message)) }, [])
  if (error && !data) return <main className="content"><ErrorState message={error} /></main>
  if (!data) return <Loading />
  async function save(e) {
    e.preventDefault(); setError(''); setNotice(''); setBusy(true)
    const f = e.currentTarget
    try { const result = await api('/api/admin/festival', { method: 'PATCH', body: { title:f.title.value, firstDate:f.firstDate.value } }); setFestival(result.festival); setData(await api('/api/admin/dashboard')); setNotice('Festival configuration saved.') }
    catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  async function advance(event) {
    setError(''); setNotice(''); setBusy(true)
    try { const result=await api('/api/admin/festival/clock', { method:'POST', body:{ clock:event.currentTarget.form.elements.clock.value } }); setFestival(result.festival); setData(await api('/api/admin/dashboard')); setNotice('Festival clock advanced.') }
    catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  return <main className="content"><PageHeading eyebrow="ADMINISTRATION" title="Admin Dashboard" /><h2 className="subheading">Account totals</h2><div className="stat-grid">{['Participant','Organizer','Judge','Admin'].map(role => <div className="stat-card" key={role}><span>{role}</span><b>{data.userTotals[role] || 0}</b></div>)}</div><div className="admin-grid"><form key={`${data.festival.title}-${data.festival.firstDate}-${data.festival.clock}`} className="panel form-panel" onSubmit={save}><h2>Festival configuration</h2><label>Festival title<input name="title" defaultValue={data.festival.title} required /></label><label>First date<input name="firstDate" type="date" defaultValue={data.festival.firstDate.slice(0,10)} disabled={data.festival.datesLocked} required /></label><label>Festival clock<input name="clock" type="datetime-local" defaultValue={toLocalInput(data.festival.clock)} required /></label><p className="muted">Current stored time: {formatDateTime(data.festival.clock)} PKT{data.festival.datesLocked ? ' · Festival dates are locked after first publication.' : ''}</p>{error && <InlineError>{error}</InlineError>}{notice && <p className="success-message">{notice}</p>}<div className="button-row"><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="btn secondary" onClick={advance} disabled={busy}>Advance Clock</button></div></form><section className="panel"><h2>Event totals</h2>{['Draft','Upcoming','Open','Closed'].map(state => <div className="total-row" key={state}><span>{state}</span><b>{data.eventTotals[state] || 0}</b></div>)}</section></div></main>
}

function Users() {
  const [search, setSearch] = useState('')
  const [role, setRole] = useState('')
  const [response, setResponse] = useState(null)
  const [refresh, setRefresh] = useState(0)
  const [modal, setModal] = useState(false)
  useEffect(() => {
    let active = true
    api(`/api/admin/users?search=${encodeURIComponent(search.trim())}&role=${encodeURIComponent(role)}`).then(data => {
      if (active) setResponse({ key:`${search}\u0000${role}`, users:data.users, error:'' })
    }).catch(error => {
      if (active) setResponse({ key:`${search}\u0000${role}`, users:[], error:error.message })
    })
    return () => { active = false }
  }, [search, role, refresh])
  const key = `${search}\u0000${role}`
  const loading = response?.key !== key
  const users = loading ? [] : response.users
  const error = loading ? '' : response.error
  return <main className="content"><div className="heading-row"><PageHeading eyebrow="ADMINISTRATION" title="Users" /><button className="btn primary" onClick={() => setModal(true)}>Create User</button></div><div className="toolbar"><label className="search-field"><span aria-hidden="true">⌕</span><input aria-label="Search by name or email" placeholder="Search name or email" value={search} onChange={e => setSearch(e.target.value)} /></label><label className="sr-only" htmlFor="role-filter">Role</label><select id="role-filter" value={role} onChange={e => setRole(e.target.value)}><option value="">All roles</option><option>Participant</option><option>Organizer</option><option>Judge</option><option>Admin</option></select></div>{error && <InlineError>{error}</InlineError>}
    {loading ? <Loading /> : users.length ? <div className="manage-list user-list">{users.map(u => <div className="manage-row user-row" key={u.id}><span className="avatar">{initials(u.name)}</span><div><b>{u.name}</b><span>{u.email}</span></div><span className="role-pill">{u.role}</span></div>)}</div> : <EmptyState title="No users found" message="Change the search or role filter." />}
    {modal && <CreateUserModal onClose={() => setModal(false)} onCreated={() => { setModal(false); setRefresh(value => value + 1) }} />}
  </main>
}

function CreateUserModal({ onClose, onCreated }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError('')
    const f=e.currentTarget
    try { await api('/api/admin/users', { method:'POST', body:{name:f.name.value,email:f.email.value,password:f.password.value,role:f.role.value} }); onCreated() }
    catch(err) { setError(err.message) } finally { setBusy(false) }
  }
  return <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}><form className="modal" onSubmit={submit}><div className="modal-heading"><h2>Create User</h2><button type="button" className="icon-button" onClick={onClose} aria-label="Close">×</button></div><div className="form-grid"><label>Name<input name="name" required /></label><label>Email<input name="email" type="email" required /></label><label>Password<input name="password" type="password" minLength="8" required /></label><label>Role<select name="role"><option>Organizer</option><option>Judge</option></select></label></div>{error && <InlineError>{error}</InlineError>}<button className="btn primary" disabled={busy}>{busy?'Creating…':'Create User'}</button></form></div>
}

function NotFound() { return <main className="content"><ErrorState title="Page not found" message="This view does not exist." /></main> }
function PageHeading({ eyebrow, title }) { return <div className="page-heading"><span className="eyebrow dark">{eyebrow}</span><h1>{title}</h1></div> }
function DetailField({ label, value }) { return <div className="detail-field"><span>{label}</span><b>{value}</b></div> }
function StateBadge({ state }) { return <span className={`state-badge state-${state.toLowerCase()}`}>{state}</span> }
function EventRow({ event }) { return <Link className="event-row" to={`/events/${event.code}`}><span className="code">{event.code}</span><b>{event.title}</b><span>PKR {Number(event.fee).toLocaleString('en-PK')}</span><span aria-hidden="true">→</span></Link> }
function AuthPage({ title, subtitle, onSubmit, busy, error, button, children }) { return <main className="auth-wrap"><div className="auth-visual"><span className="brand-mark">UT</span><p>Ideas become impact.</p><span>UNIVERSITY TECHNOLOGY FESTIVAL · P26</span></div><form className="auth-form" onSubmit={onSubmit}><span className="eyebrow dark">FESTIVAL ACCOUNT</span><h1>{title}</h1><p className="muted">{subtitle}</p>{children}{error && <InlineError>{error}</InlineError>}<button className="btn primary full" disabled={busy}>{busy ? 'Please wait…' : button}</button></form></main> }
function Loading() { return <main className="content loading" role="status"><span className="spinner" />Loading…</main> }
function EmptyState({ title, message, action }) { return <div className="empty-state"><span className="empty-mark">—</span><h2>{title}</h2><p>{message}</p>{action}</div> }
function NoticeReference({ notice }) {
  if (notice.teamId) {
    return <small>Team <Link to={`/teams/${notice.teamId}`}>{notice.teamId}</Link></small>
  }
  if (notice.entryId) {
    return <small>Entry <Link to="/participant/entries">{notice.entryId}</Link></small>
  }
  return null
}
function ErrorState({ title='Something went wrong', message }) { return <div className="error-state" role="alert"><b>{title}</b><p>{message}</p></div> }
function InlineError({ children }) { return <p className="inline-error" role="alert">{children}</p> }
function Pagination({ page, pages, onPage }) { return <nav className="pagination" aria-label="Event pages"><button disabled={page<=1} onClick={() => onPage(page-1)} aria-label="Previous page">←</button>{Array.from({ length:pages }, (_,i) => <button key={i} className={i+1===page?'selected':''} aria-current={i+1===page?'page':undefined} onClick={() => onPage(i+1)}>{i+1}</button>)}<button disabled={page>=pages} onClick={() => onPage(page+1)} aria-label="Next page">→</button></nav> }

function App() { return <BrowserRouter><SessionProvider><Layout /></SessionProvider></BrowserRouter> }
function initials(name='') { return name.split(/\s+/).filter(Boolean).map(part => part[0]).join('').slice(0,2).toUpperCase() }
function formatDateTime(value) { return new Intl.DateTimeFormat('en-PK', { dateStyle:'medium', timeStyle:'short', timeZone:'Asia/Karachi', hourCycle:'h23' }).format(new Date(value)) }
function formatFestivalDate(value) { return new Intl.DateTimeFormat('en-PK', { day:'numeric', month:'short', year:'numeric', timeZone:'Asia/Karachi' }).format(new Date(`${String(value).slice(0,10)}T00:00:00+05:00`)) }
function toLocalInput(value) { if (!value) return ''; const d=new Date(value); const shifted=new Date(d.getTime()+5*60*60*1000); return shifted.toISOString().slice(0,16) }

export default App
