import { createContext, useContext, useEffect, useState } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import './App.css'
import { api } from './api.js'
import { addCalendarDays } from './date.js'

const Session = createContext(null)
const routes = {
  Participant: [['Participant Dashboard', '/participant'], ['My Profile', '/profile']],
  Organizer: [['Organizer Dashboard', '/organizer'], ['Manage Events', '/manage-events']],
  Admin: [['Admin Dashboard', '/admin'], ['Users', '/users']],
  Judge: [['My identity', '/']],
}

function SessionProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const [festival, setFestival] = useState(null)
  const [bootstrapError, setBootstrapError] = useState('')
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
  return <Session.Provider value={{ user, setUser, loading, festival, setFestival, bootstrapError }}>{children}</Session.Provider>
}

function useSession() { return useContext(Session) }

function Layout() {
  const { user, setUser, festival } = useSession()
  const [menu, setMenu] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const location = useLocation()
  const navigate = useNavigate()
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
      <nav className={menu ? 'nav open' : 'nav'} aria-label="Main navigation">
        {showBack && <button type="button" className="btn ghost" onClick={goBack}>← Back</button>}
        <Link to="/">Home</Link><Link to="/events">Events</Link>
        {user ? <>
          {(routes[user.role] || []).map(([label, path]) => <Link key={path} to={path}>{label}</Link>)}
          {user.role === 'Judge' && <span className="judge-label">Judge</span>}
          <button className="btn ghost" onClick={logout}>Sign Out</button>
        </> : <><Link to="/signin">Sign In</Link><Link className="btn primary" to="/register">Register</Link></>}
      </nav>
    </header>
    {logoutError && <div className="nav-error" role="alert">{logoutError}</div>}
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/events" element={<Events />} />
      <Route path="/events/:code" element={<EventDetails />} />
      <Route path="/signin" element={<GuestOnly><SignIn /></GuestOnly>} />
      <Route path="/register" element={<GuestOnly><Register /></GuestOnly>} />
      <Route path="/participant" element={<Guard roles={['Participant']}><ParticipantDashboard /></Guard>} />
      <Route path="/profile" element={<Guard roles={['Participant']}><Profile /></Guard>} />
      <Route path="/organizer" element={<Guard roles={['Organizer']}><OrganizerDashboard /></Guard>} />
      <Route path="/manage-events" element={<Guard roles={['Organizer']}><ManageEvents /></Guard>} />
      <Route path="/admin" element={<Guard roles={['Admin']}><AdminDashboard /></Guard>} />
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
  if (!roles.includes(user.role)) return <main className="content"><ErrorState title="Access denied" message="Your account does not have permission to view this page." /></main>
  return children
}

function GuestOnly({ children }) {
  const { user, loading } = useSession()
  if (loading) return <Loading />
  if (user) return <Navigate to={homeFor(user)} replace />
  return children
}

function homeFor(user) { return ({ Participant:'/participant', Organizer:'/organizer', Admin:'/admin', Judge:'/' })[user.role] || '/' }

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
  return <Link className="event-card" to={`/events/${event.code}`}><div className="event-card-top"><span className="code">{event.code}</span><StateBadge state={event.state} /></div><h2>{event.title}</h2><p className="event-type">{event.format}</p><div className="event-summary"><span><small>ENTRY FEE</small><b>PKR {Number(event.fee).toLocaleString('en-PK')}</b></span><span><small>CLOSES · PKT</small><b>{formatDateTime(event.closing)}</b></span></div><span className="card-link">Event Details <span>→</span></span></Link>
}

function EventDetails() {
  const { code } = useParams()
  const [response, setResponse] = useState(null)
  useEffect(() => {
    let active = true
    api(`/api/events/${encodeURIComponent(code)}`).then(data => {
      if (active) setResponse({ code, event:data.event, error:'' })
    }).catch(error => {
      if (active) setResponse({ code, event:null, error:error.message })
    })
    return () => { active = false }
  }, [code])
  const current = response?.code === code
  const event = current ? response.event : null
  const error = current ? response.error : ''
  if (error) return <main className="content"><ErrorState title="Event Details" message={error} /></main>
  if (!event) return <Loading />
  return <main className="content"><Link className="back-link" to="/events">← Events</Link><div className="detail-card"><div className="detail-body"><span className="code">{event.code}</span><h1>Event Details</h1><h2>{event.title}</h2><p className="description">{event.description}</p><div className="detail-fields">
    <DetailField label="Format" value={event.format} /><DetailField label="Capacity" value={`${event.capacity} entries`} /><DetailField label="Entry Fee" value={`PKR ${Number(event.fee).toLocaleString('en-PK')}`} /><DetailField label="Opening" value={`${formatDateTime(event.opening)} PKT`} /><DetailField label="Closing" value={`${formatDateTime(event.closing)} PKT`} /><DetailField label="Organizer" value={event.organizer.name} />
  </div></div><aside className="detail-status"><span className="eyebrow dark">REGISTRATION STATE</span><StateBadge state={event.state} /></aside></div></main>
}

function SignIn() {
  const { setUser } = useSession()
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('')
    try { const data = await api('/api/auth/login', { method: 'POST', body: { email: event.currentTarget.email.value, password: event.currentTarget.password.value } }); setUser(data.user); navigate(homeFor(data.user)) }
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

function ParticipantDashboard() {
  const { user } = useSession()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => { api('/api/participant/dashboard').then(setData).catch(e => setError(e.message)) }, [])
  if (error) return <main className="content"><ErrorState message={error} /></main>
  if (!data) return <Loading />
  return <main className="content"><PageHeading eyebrow="PARTICIPANT" title="Participant Dashboard" /><p className="clock-note">Stored festival clock · {formatDateTime(data.clock)} PKT</p><div className="dashboard-columns"><section className="panel"><h2>Open events</h2>{data.openEvents.length ? data.openEvents.map(e => <EventRow key={e.code} event={e} />) : <EmptyState title="No open events" message="There are no events currently open." />}</section><ProfileCard user={user} /></div></main>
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
    {!onlyTextEditable && <label>Code<input name="code" defaultValue={event.code} disabled={!isNew} pattern="[A-Z0-9]+" required /></label>}<label>Title<input name="title" defaultValue={event.title} required /></label><label className="wide">Description<textarea name="description" defaultValue={event.description} required rows="3" /></label>{!onlyTextEditable && <><label>Format<select name="format" defaultValue={event.format || 'Workshop'}><option>Workshop</option><option>Competition</option></select></label><label>Capacity<input name="capacity" type="number" min="1" max="22" defaultValue={event.capacity ?? 1} required /></label><label>Entry fee<input name="fee" type="number" min="0" max="6000" defaultValue={event.fee ?? 0} required /></label><label>Opening<input name="opening" type="datetime-local" defaultValue={toLocalInput(event.opening)} required /></label><label>Closing<input name="closing" type="datetime-local" defaultValue={toLocalInput(event.closing)} required /></label></>}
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
    try { const result = await api('/api/admin/festival', { method: 'PATCH', body: { title:f.title.value, firstDate:f.firstDate.value, clock:f.clock.value } }); setFestival(result.festival); setData(await api('/api/admin/dashboard')); setNotice('Festival configuration saved.') }
    catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  async function advance() {
    setError(''); setNotice('')
    try { const result=await api('/api/admin/festival/advance', { method:'POST' }); setFestival(result.festival); setData(await api('/api/admin/dashboard')); setNotice('Festival clock advanced.') }
    catch (err) { setError(err.message) }
  }
  return <main className="content"><PageHeading eyebrow="ADMINISTRATION" title="Admin Dashboard" /><h2 className="subheading">Account totals</h2><div className="stat-grid">{['Participant','Organizer','Judge','Admin'].map(role => <div className="stat-card" key={role}><span>{role}</span><b>{data.userTotals[role] || 0}</b></div>)}</div><div className="admin-grid"><form key={`${data.festival.title}-${data.festival.firstDate}-${data.festival.clock}`} className="panel form-panel" onSubmit={save}><h2>Festival configuration</h2><label>Festival title<input name="title" defaultValue={data.festival.title} required /></label><label>First date<input name="firstDate" type="date" defaultValue={data.festival.firstDate.slice(0,10)} disabled={data.festival.datesLocked} required /></label><label>Festival clock<input name="clock" type="datetime-local" defaultValue={toLocalInput(data.festival.clock)} required /></label><p className="muted">Current stored time: {formatDateTime(data.festival.clock)} PKT{data.festival.datesLocked ? ' · Festival dates are locked after first publication.' : ''}</p>{error && <InlineError>{error}</InlineError>}{notice && <p className="success-message">{notice}</p>}<div className="button-row"><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="btn secondary" onClick={advance}>Advance Clock</button></div></form><section className="panel"><h2>Event totals</h2>{['Draft','Upcoming','Open','Closed'].map(state => <div className="total-row" key={state}><span>{state}</span><b>{data.eventTotals[state] || 0}</b></div>)}</section></div></main>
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
function ErrorState({ title='Something went wrong', message }) { return <div className="error-state" role="alert"><b>{title}</b><p>{message}</p></div> }
function InlineError({ children }) { return <p className="inline-error" role="alert">{children}</p> }
function Pagination({ page, pages, onPage }) { return <nav className="pagination" aria-label="Event pages"><button disabled={page<=1} onClick={() => onPage(page-1)} aria-label="Previous page">←</button>{Array.from({ length:pages }, (_,i) => <button key={i} className={i+1===page?'selected':''} aria-current={i+1===page?'page':undefined} onClick={() => onPage(i+1)}>{i+1}</button>)}<button disabled={page>=pages} onClick={() => onPage(page+1)} aria-label="Next page">→</button></nav> }

function App() { return <BrowserRouter><SessionProvider><Layout /></SessionProvider></BrowserRouter> }
function initials(name='') { return name.split(/\s+/).filter(Boolean).map(part => part[0]).join('').slice(0,2).toUpperCase() }
function formatDateTime(value) { return new Intl.DateTimeFormat('en-PK', { dateStyle:'medium', timeStyle:'short', timeZone:'Asia/Karachi', hourCycle:'h23' }).format(new Date(value)) }
function formatFestivalDate(value) { return new Intl.DateTimeFormat('en-PK', { day:'numeric', month:'short', year:'numeric', timeZone:'Asia/Karachi' }).format(new Date(`${String(value).slice(0,10)}T00:00:00+05:00`)) }
function toLocalInput(value) { if (!value) return ''; const d=new Date(value); const shifted=new Date(d.getTime()+5*60*60*1000); return shifted.toISOString().slice(0,16) }

export default App
