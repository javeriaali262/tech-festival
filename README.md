# University Technology Festival · P26

The PDF task is the source of truth for the festival rules and screens. The supplied ZIP was used only as a packaging/deployment reference; its application rules were not copied.

## Project layout

- `backend/` — Express API, Mongoose models, festival rules, seed script and tests.
- `frontend/` — React, React Router and Vite application.
- `public/` — generated Vite build output; do not edit by hand.
- Root `package.json` and `package-lock.json` — the single dependency installation for both apps.
- Root `.env` — local secrets; keep it private and do not commit it.

## Local setup

Use Node.js 20.19+ and MongoDB Atlas (or another MongoDB replica set; schedule transactions require replica-set support).

1. Copy `.env.example` to `.env` in the project root.
2. Set `MONGODB_URI` to the Atlas connection string using database `festival_p26`. Set a random `JWT_SECRET` of at least 32 characters and strong passwords for the admin and two organizers.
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

Seed login emails/passwords are set by `ADMIN_EMAIL` / `ADMIN_PASSWORD`, `ORGANIZER_ONE_EMAIL` / `ORGANIZER_ONE_PASSWORD`, and `ORGANIZER_TWO_EMAIL` / `ORGANIZER_TWO_PASSWORD` in `.env`. Keep those credentials private.

## Checks and production build

```powershell
npm test
npm run lint
npm run build
```

The build is generated in root `public/`. `npm start` starts only the API and expects the root `.env` to be available in the process environment.

## Deployment

### Vercel-only deployment

The repository root is the Vercel project root. The root `src/index.js` exports the Express app as a Vercel Function and connects to MongoDB Atlas; `npm run build` creates the React site in `public/`. `vercel.json` serves that build and rewrites non-API paths to `index.html`, so refreshing any React Router URL works while `/api/*` stays on the same deployment.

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
