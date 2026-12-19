# University Technology Festival · P26

The PDF task is the source of truth for the festival rules and screens.

## Project layout

- `backend/` — Express API, Mongoose models, festival rules, registration transaction and notice helpers, seed script and tests.
- `frontend/` — React, React Router and Vite application.
- `public/` — generated Vite build output; do not edit by hand.
- Root `package.json` and `package-lock.json` — the single dependency installation for both apps.
- Root `.env` — local secrets; keep it private and do not commit it.

## Local setup

Use Node.js 20.19+ and MongoDB Atlas (or another MongoDB replica set; schedule transactions require replica-set support).

1. Copy `.env.example` to `.env` in the project root.
2. Set `MONGODB_URI` to the Atlas connection string using database `festival_p26`. Set a random `JWT_SECRET` of at least 32 characters and unique emails plus strong passwords for the admin, both organizers and all three participants. Division A is intended for participant testing. These values belong only in the local `.env`.
3. Install packages and seed the configured festival and sample accounts/events:

   ```powershell
   npm ci
   npm run seed
   ```

4. Start the API and frontend in two terminals from the project root:

   ```powershell
   npm run dev:server
   ```

   ```powershell
   npm run dev:client
   ```

5. Open <http://localhost:5173>. Vite forwards `/api` requests to the API on port 3000.

Seed login emails/passwords are set by the matching environment variables in `.env`. `PARTICIPANT_A_EMAIL` / `PARTICIPANT_A_PASSWORD` are the intended participant test login; participants A, B and C are seeded into divisions A, B and C. Keep all credentials in `.env` and out of Git.

## Checks and production build

```powershell
npm test
npm run lint
npm run build
```

The build is generated in root `public/`. `npm start` starts only the API and expects the root `.env` to be available in the process environment.

## Assumptions

- The stored festival clock is authoritative for opening, closing, withdrawal, team changes, invitations and notice timestamps; client time is not used to decide eligibility.
- One Confirmed entry occupies one event place, including a team entry. Waiting entries are queued and do not occupy places or consume allowance.
- The four-confirmation allowance is festival-wide and includes closed events. A confirmed team entry counts once for each participant in its submission-time roster snapshot.
- An entry is eligible for confirmation only if every roster member has fewer than four Confirmed entries. A full event may still accept a Waiting entry from an at-limit participant; it remains in its original queue position until eligible.
- A place is offered to the first eligible existing waiter before confirming a new applicant. If a place is available but the new applicant is at the allowance limit, the request is rejected without creating an entry.
- Waiting order is division A, then C, then B, followed by monotonically increasing `submitSeq`; timestamp/minute ordering never breaks ties. This is the chosen interpretation of the interleaved waiting-list rule.
- After a withdrawal, settlement repeatedly chooses an eligible waiter in an Open event with a vacancy, prioritizing higher event fee and then ascending event code. Eligibility is recalculated after each promotion; Confirmed entries are never displaced.
- A withdrawal is allowed before closing by the workshop entrant, the captain recorded on the team entry, or the event owner; the owner must give a reason. Only withdrawal of a Confirmed entry frees a place and allowance. Withdrawn team entries unlock their teams.
- A clock jump processes every closing in the half-open interval `(previousClock, nextClock]`. Pending competition invitations and Waiting entries expire at the crossed event's closing time; waiting teams unlock and Confirmed entries remain Confirmed.
- A team's five-person limit includes its captain, and a participant may belong to at most one team per competition. Pending invitations reserve no roster place; joining/forming a team expires that participant's other pending invitations for the competition.
- Registration snapshots preserve the roster and division at submission. Later team/profile changes do not rewrite entry history or queue priority.
- Notices are created only for a real state change, once per unique recipient, and are private to that recipient. Read state does not affect registration state.
- Organizer registration data and withdrawals are restricted server-side to the event's owning organizer. Other role-specific API operations also enforce their role server-side.
- Seeded Workshop `CYBER1` and Competition `AIHACK1` are Open at the initial stored seed clock and have unused capacity. Re-running the seed preserves an existing festival clock rather than moving it backwards.

## Registration screens

Participant navigation includes dedicated entry history, team management, invitation history and notices screens. Event listings and details show live occupancy, vacancies, queue size and the signed-in participant's active status. Organizer event-registration screens are scoped to events owned by the signed-in organizer and show ranked waiting claims and allowance blockers.

## Deployment

### Vercel-only deployment

The repository root is the Vercel project root. `api/gateway.js` routes all `/api/*` requests, including nested paths, to the Express app exported from `src/index.js`, which connects to MongoDB Atlas; `npm run build` creates the React site in `public/`. `vercel.json` serves that build and rewrites non-API paths to `index.html`, so refreshing any React Router URL works while API requests stay on the same deployment.

1. In MongoDB Atlas, allow connections from Vercel. If your Vercel plan does not provide static outbound IPs, Atlas may require `0.0.0.0/0`; use a dedicated database user with a strong password and grant it access only to `festival_p26`.
2. In Vercel, import the private GitHub repository and select the repository root as the project root. Keep the build command `npm run build` and output directory `public` (both are configured in `vercel.json`).
3. Add these environment variables to the Vercel project for Production:
   - `MONGODB_URI` — the Atlas connection string with database `festival_p26`.
   - `JWT_SECRET` — a random secret of at least 32 characters.
   - `COOKIE_SECURE` — `true`.
   Vercel sets `NODE_ENV=production` automatically. Do not copy `.env` into the repository or deployment files.
4. Deploy the `main` branch. After deployment, open the Vercel HTTPS URL, sign in, and verify `/api/health` returns `{"status":"ok"}`. Subsequent pushes to `main` deploy automatically.

If Atlas has not been seeded yet, set the seed account variables from `.env.example` in a local `.env`, then run `npm run seed` from the project root before deploying. Keep those credentials private.

For either host, never add `.env`, passwords, tokens, or database credentials to Git. The root `.gitignore` excludes environment files, generated output, dependency folders, and common credentials files.

## Task 3: Program, payments, attendance, judging and results

Task 3 is added on top of the existing Task 1 and Task 2 behaviour; the
P26 profile rules already in this project (four-confirmation allowance,
waiting order A then C then B, fee-then-code settlement precedence) are
preserved.

- **Program:** visitors browse by festival day and venue at `/program`,
  open an event and see remaining places. A published event without an
  allocation is shown as **Unscheduled** and remains available for
  registration. Participants see confirmed sessions in time order at
  `/participant/sessions`, with waiting and unscheduled commitments shown
  separately.
- **Venues and scheduling:** the administrator maintains venues (unique
  code, name, positive seats) in Admin Operations. A workshop needs one
  seat per advertised place; a competition needs five seats per team it
  can admit. Seat reductions that would break an existing allocation are
  rejected. Organizers allocate/move their own events to one venue on one
  festival day (`/organizer/program`); sessions run on the hour or half
  hour between 09:00 and 18:00 PKT with positive duration, back-to-back
  sessions are allowed, and a venue, confirmed participant or assigned
  judge cannot be double-booked. Conflicting moves report the affected
  records without exposing another event's roster, stale session versions
  are rejected with the current allocation, and confirmed participants
  are notified on first allocation and every successful move. An event
  cannot revert to unscheduled.
- **Invoices and payments:** every confirmed entry (including entries
  confirmed before the program) carries one invoice. Confirmation
  strictly before the registration-window midpoint earns a 15% discount;
  charges round to the nearest rupee, halves up, using the original
  confirmation time. The workshop entrant or recorded captain submits a
  simulated payment for the full outstanding balance at
  `/participant/statements`; zero charges settle immediately. References
  are unique festival-wide after trimming and ignoring case, one
  submission may be pending per entry, and the administrator verifies or
  rejects (with a reason) in Admin Operations. Roster members keep
  statement access after withdrawal.
- **Refunds:** voluntary withdrawal entitles 80% of the verified payment
  (halves up); organizer withdrawal entitles the full verified amount.
  Outstanding balances and pending submissions are voided. The
  administrator pays refunds in installments with distinct transaction
  IDs, never exceeding the unpaid entitlement; repeated identical
  requests return the recorded outcome.
- **Schedule conflicts:** a conflict involving even one member prevents
  confirmation (the entry queues instead) but not joining a full event's
  waiting list. Settlement after schedule changes and withdrawals keeps
  this project's existing precedence and queue order; skipped claims
  retain their places.
- **Attendance:** after registration closes, the organizer opens
  attendance for a scheduled event, fixing venue, session and roster.
  Every confirmed member needs a present/absent decision before it
  becomes final; only members of fully settled entries may be marked
  present. Final attendance cannot be revised.
- **Judges and scoring:** each scheduled competition has three distinct
  judges selected by its organizer; assignments fix at the first
  submitted evaluation. Judges (`/judge`) see only assigned competitions,
  session details, eligible teams and their own progress. A team
  qualifies only if its captain and at least 75% of the submitted roster
  (rounded up) are present; excluded teams see the reason and receive no
  rank. Judges save private drafts and submit whole 0–100 Design,
  Execution and Impact scores after attendance is final; submitted
  versions are preserved with author and festival time, and unfinished
  revisions never replace a submitted score. Workshops record attendance
  without scores.
- **Ranking, publication and appeals:** criterion averages across the
  three judges are weighted Design 20%, Execution 45%, Impact 35%.
  Ranking is by descending unrounded total, then higher unrounded
  Execution average, then earlier entry submission order, with
  consecutive ranks and two-decimal display. Only the owner publishes,
  once every eligible team has three submitted evaluations and at least
  one team qualifies; unpublished evaluations stay private, publication
  locks ordinary edits and records an immutable ranking version.
  Visitors select a competition and publication version at
  `/events/:code/results`. The recorded captain of a ranked team may
  challenge one criterion once, with written grounds, within 12 festival
  hours of first publication (closing instant excluded; new publications
  never restart the window). The administrator rules once per appeal
  with reasons; a decision on a superseded ranking requires fresh review
  of the current version. Acceptance replaces the disputed average with
  a different certified whole score and publishes one new ranking;
  rejection leaves the ranking intact. Affected members are notified.
- **Cancellation:** the administrator may cancel a published event until
  attendance opens. Cancellation releases venue, judges and active
  entries (recorded as withdrawn), ends pending invitations, removes the
  session from active schedules, preserves the public cancellation
  record, settles eligible claims elsewhere, voids unpaid balances and
  pending payments, and makes every verified payment fully refundable
  (including previously withdrawn entries, replacing earlier
  entitlements, less amounts already refunded). Payments verified before
  cancellation are distinguished from those awaiting a decision at
  cancellation. A cancelled event cannot be reopened.
- **Statements, reports and audit:** participants inspect original fee,
  discount, charge, verified amount, balance, refund entitlement,
  installments and refund due. Administrators retrieve the same history
  by entry ID or payment reference, filter reports jointly by organizer
  and event (entry counts by status, verified receipts, refunds paid and
  outstanding, net cash retained), and trace allocations, payments,
  cancellations and rulings by event and action with actor, festival
  time and before/after values; automated actions are identified as
  System.

### Judges and venues in the seed

Set `JUDGE_1/2/3_NAME`, `JUDGE_1/2/3_EMAIL` and `JUDGE_1/2/3_PASSWORD`
in the local `.env` (see `.env.example`) and re-run `npm run seed`: it
creates the three judge accounts and the venues `HALLA` (150 seats),
`HALLB` (130) and `LAB1` (30) without moving the stored clock. Judges
can also be created in Admin → Users, and venues in Admin Operations.
Keep all credentials in `.env` and out of Git.

### Task 3 API operations

```text
GET    /api/program?day=&venue=                 Public program by day/venue
GET    /api/venues                              Public venue list
POST   /api/admin/venues                        Admin; create/update venue
GET    /api/participant/sessions                Participant sessions
GET    /api/participant/statements              Participant statements
POST   /api/entries/:id/payment                 Entrant/captain simulated payment
GET    /api/organizer/events/:code/allocation   Organizer; current allocation
POST   /api/organizer/events/:code/allocation   Organizer; allocate/move (version-checked)
GET    /api/organizer/judges                    Organizer; judge accounts
POST   /api/organizer/events/:code/judges       Organizer; assign 3 judges
POST   /api/organizer/events/:code/attendance/open      Organizer
GET    /api/organizer/events/:code/attendance           Organizer
POST   /api/organizer/events/:code/attendance/mark      Organizer
POST   /api/organizer/events/:code/attendance/finalize  Organizer
POST   /api/organizer/events/:code/publish-results      Owner only
GET    /api/judge/assignments                   Judge; assigned competitions
POST   /api/judge/events/:code/evaluations      Judge; draft/submit scores
GET    /api/events/:code/results?version=       Public ranking versions
POST   /api/events/:code/appeals                Ranked captain appeal
GET    /api/admin/payments/pending              Admin
POST   /api/admin/payments/:id/decide           Admin verify/reject
POST   /api/admin/entries/:id/refund-installment Admin refund installment
POST   /api/admin/events/:code/cancel           Admin cancellation
GET    /api/admin/statement?entryId=&reference= Admin statement lookup
GET    /api/admin/reports?organizerId=&eventCode= Admin reports
GET    /api/admin/appeals                       Admin
POST   /api/admin/appeals/:id/rule              Admin appeal ruling
GET    /api/admin/audit?eventCode=&action=      Admin audit trace
```


ADMIN_NAME=Festival Administrator
ADMIN_EMAIL=admin@example.edu
ADMIN_PASSWORD=admin@123
ORGANIZER_ONE_NAME=Dr. Ayesha Khan
ORGANIZER_ONE_EMAIL=ayesha@gmail.edu.com
ORGANIZER_ONE_PASSWORD=javeria@25
ORGANIZER_TWO_NAME=Prof. Bilal Hussain
ORGANIZER_TWO_EMAIL=bilal@gmail.edu.com
ORGANIZER_TWO_PASSWORD=javeria@26

PARTICIPANT_A_NAME=maaz 
PARTICIPANT_A_EMAIL=maaz@gmail.com
PARTICIPANT_A_PASSWORD=1122334455
PARTICIPANT_B_NAME=iman 
PARTICIPANT_B_EMAIL=iman@gmail.com
PARTICIPANT_B_PASSWORD=44332211
PARTICIPANT_C_NAME=hiba 
PARTICIPANT_C_EMAIL=hiba@gmail.com
PARTICIPANT_C_PASSWORD=66778899

JUDGE_1_NAME=sir muhammad ali
JUDGE_1_EMAIL=ali@26festival.edu
JUDGE_1_PASSWORD=99887766
JUDGE_2_NAME=ma'am ayesha bibi
JUDGE_2_EMAIL=ayesha@26festival.edu
JUDGE_2_PASSWORD=00995544
JUDGE_3_NAME=sir zahoor muhammad
JUDGE_3_EMAIL=zahoormuhammad@26festival.edu
JUDGE_3_PASSWORD=333444555