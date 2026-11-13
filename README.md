# Cup Court

Cup Court is a one-phone party card game from Unfiltered. Put a phone in the circle, draw a card, and hand the phone around. Press **End of the Loop** when it comes full circle. Play starts without accounts, a lobby, or player counts.

The app includes 45 cards in five families, Party Mix and Classic Cup, Court reveals, temporary teams, group rules, escalating returns, timed duels, The Best Liar, and delayed Meow Court recordings. You can create local cards and keep a saved game across refreshes. The installable app can reopen offline after its first successful online load.

## Run locally

Use Node.js 22.18 or newer.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. No environment variables are required for shared-phone play. For a production build, run `npm run build` and then `npm run preview`.

## Enable the shared catalog and guest submissions

1. In a Supabase project you control, apply the two migrations in `supabase/migrations`. The second migration installs the two built-in packs and their card weights. For local Supabase development, start the Supabase CLI stack with Docker and apply the migrations with `supabase db reset`. On a linked hosted project, use the commands below.
2. Copy `.env.example` to `.env.local`. Set `VITE_SUPABASE_URL` to the project's API URL and `VITE_SUPABASE_PUBLISHABLE_KEY` to its browser publishable key or legacy anon key.
3. Deploy the `cup-court` Edge Function. Its runtime uses Supabase's `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. The service-role key belongs only in the function's runtime environment. For a deployment serving specific web origins, set `CUP_COURT_ORIGINS` to their comma-separated origins. An optional `CUP_COURT_RATE_PEPPER` overrides the default secret used to hash rate-limit buckets.
4. Start or rebuild the web app. On the host phone, open **Game Menu → Guest Submissions**, create a room, and share the QR code or guest link. Pending suggestions enter this phone's deck after approval. Rooms accept submissions for up to eight hours, or until the host closes them. Guest access requires a deployment that the guests can open on their phones.

```sh
supabase link --project-ref YOUR_PROJECT_REF
supabase db push --remote
supabase functions deploy cup-court
supabase secrets set CUP_COURT_ORIGINS=https://your-cup-court-domain.example
```

The function handles anonymous guest traffic with strict payload validation and database rate limits. Host moderation requires a per-room capability whose hash is stored on the server. Published catalog reads use PostgreSQL row-level security. Host-created cards and approved guest cards are scoped to the current local game. All recording blobs stay in the browser.

Supabase references for [migrations](https://supabase.com/docs/guides/deployment/database-migrations), [function authorization](https://supabase.com/docs/guides/functions/auth-headers), and [row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security).

## Deploy to Vercel

Import the source folder as a Vite project. Use `npm run build` and output directory `dist`. Add the two public `VITE_` values if you want guest submissions and the shared catalog. The included `vercel.json` handles direct guest URLs under `/submit/:code`. Use HTTPS for microphone access on phones. [Vercel Vite setup](https://vercel.com/docs/frameworks/frontend/vite) · [Browser microphone requirements](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)

## Verification

```sh
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Vitest covers the engine, IndexedDB restoration, accessibility-oriented component interactions, and the guest endpoint against PostgreSQL through PGlite. Playwright uses a built app, an isolated database fixture, and a fake microphone for its mobile workflows. Set `CUP_COURT_CHROMIUM` to use a compatible installed Chromium executable.

`npm run seed:generate` regenerates the initial pack migration from the bundled deck. Once the initial migration has been applied to a hosted database, ship later catalog changes as a new migration.

## Scope

- Gameplay is shared on one phone. Teams and rule violations are tracked by the group, and loop progress is an estimate based on completed rounds.
- Meow Court uses the browser's microphone and local storage. Ending or replacing a game deletes its recordings.
- The standalone game is ready for future Unfiltered integration. Video recording and live Unfiltered queue integration are deferred. Guest suggestions support single-stage cards, and the local creator also supports rules, nominations, and escalation.
