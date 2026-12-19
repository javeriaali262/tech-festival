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

passwords and emails:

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
