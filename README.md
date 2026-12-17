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

### Render API

Connect the private GitHub repository to Render using the root `render.yaml` blueprint. Keep the service root at the repository root. The blueprint installs production dependencies, starts the API, and checks `/api/health`. Add the secret values from `.env.example` in Render's environment settings; keep `NODE_ENV=production` and `COOKIE_SECURE=true`.

### Vercel frontend

Import the same repository into Vercel with the repository root as the project root. Use `npm run build` as the build command and `public` as the output directory. `vercel.json` forwards `/api/*` to the Render API before applying the SPA fallback, so browser authentication remains same-origin. If Render assigns a different service URL, update the API rewrite destination to that exact HTTPS URL before deploying Vercel.

For either host, never add `.env`, passwords, tokens, or database credentials to Git. The root `.gitignore` excludes environment files, generated output, dependency folders, and common credentials files.
