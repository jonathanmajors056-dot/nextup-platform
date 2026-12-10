# Opportunity Platform

NextUp is a lightweight opportunity intelligence platform for curated student and community networks. It turns submitted opportunity messages into structured, reviewable listings and presents verified opportunities in a searchable web feed.

## Requirements

- Node.js 22 or newer
- npm
- Optional: Supabase project for persistent data and authentication
- Optional: OpenAI API key for AI-assisted extraction
- Optional: Upstash Redis credentials for production rate limiting

## Local setup

```bash
npm install
copy .env.example .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

The application supports a fallback demo mode when Supabase environment variables are not configured. This makes it possible to develop and preview the interface without production credentials.

When a visitor saves an opportunity, the server assigns a random browser-scoped workspace id in an `HttpOnly` cookie (the id is never accepted from the request body). With Supabase configured, saves are persisted in `saved_opportunities`; without it, they remain in the in-memory demo store. This anonymous identity is the migration path for adding Supabase Auth without changing the opportunity workflow.

## Environment variables

Copy `.env.example` to `.env.local` and fill in values only on the machine or hosting provider that needs them.

Never commit `.env.local`, API keys, Supabase service-role keys, or other credentials. The `.gitignore` file excludes local secret files. `NEXT_PUBLIC_SUPABASE_ANON_KEY` is safe to expose to the browser only when paired with proper Supabase RLS; never expose `SUPABASE_SERVICE_ROLE_KEY`.

In development, admin endpoints remain available for the demo workflow. In production they fail closed unless `ADMIN_REVIEW_KEY` is configured; scheduled expiry uses `CRON_SECRET` when present.

## Useful commands

```bash
npm run dev
npx tsc --noEmit
npm run build
npm run start
npm run verify:local
```

`npm run verify:local` expects the local dev server or production server to be running and checks the main pages plus the feed, provider, location, expiry, and map-fallback APIs. It requires no credentials.

## Main routes

- `/` — student opportunity dashboard
- `/saved` — saved opportunities
- `/admin` — review and publishing workflow
- `/api/opportunities` — published opportunity feed
- `/api/submissions` — admin submission intake
- `/api/admin/providers` — configured provider registry and source health snapshot
- `/api/admin/ingest` — admin-only normalized ingestion endpoint; creates reviewable drafts and rejects duplicates
- `/api/admin/sync` — admin-only sync of configured, approved RSS feeds with caching and rate-safe fetch behavior
- `/api/admin/expire` — scheduled/admin expiry pass that archives past-deadline drafts and listings
- `/api/health` — non-secret launch-readiness status for operations and deployment checks
- `/privacy`, `/terms`, `/support` — pilot trust, usage, and contact pages

## Current persistence boundary

- Published opportunity reads and admin writes run server-side.
- Saves are associated with the browser's generated workspace id, not a hardcoded shared student id.
- `/auth` provides optional Supabase email/password sign-in. When `NEXT_PUBLIC_SUPABASE_ANON_KEY` is absent, the app intentionally falls back to an anonymous browser workspace. Do not treat that fallback id as an account identity.

## Ingestion foundation

Provider adapters are represented in `lib/providers.ts` and normalized candidates flow through `lib/ingestion.ts`. Every ingested record starts as `awaiting_review`; the ingestion endpoint never publishes directly. The Supabase migration adds `opportunity_sources` and `opportunity_source_items` for provider health and durable source lineage. Only approved feeds and APIs should be configured; do not bypass robots.txt, access controls, or provider terms.

`OPPORTUNITY_RSS_URLS` and `OPPORTUNITY_API_URLS` are comma-separated allowlists. RSS and normalized JSON API sources are fetched at most once per five-minute cache window, limited to 2 MB and 100 candidates, and recorded in source health. Do not depend on Eventbrite's retired public event-search endpoint; Eventbrite support should use an organizer-authorized integration only.

Vercel runs the expiry endpoint daily through `vercel.json`. Configure `CRON_SECRET` in hosting so scheduled requests are authenticated; `ADMIN_REVIEW_KEY` remains the local/manual fallback.

Apply `supabase/schema.sql` to the project before enabling persistence. The schema includes idempotent upgrade statements for latitude/longitude and location radius columns, so it can be safely rerun against the existing pilot database.

The `/admin` control room and `/api/health` endpoint show the same server-side readiness state. A “Pilot ready” state means persistence, protected review operations, AI extraction, and authenticated expiry automation are configured. A “Public ready” state additionally requires approved opportunity and news feeds. Supabase Auth is still the next account milestone; until it is added, students use a browser-scoped anonymous workspace cookie for saves.

AI extraction uses a provider fallback chain so the pilot does not depend on one paid vendor. Configure one or more of `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, or `HF_TOKEN` in `.env.local`; their matching model variables are optional. Providers are tried in Groq, Gemini, OpenRouter, Hugging Face, then OpenAI order, and the existing heuristic/manual fallback remains available when no provider is configured or a provider is temporarily unavailable. Free tiers have provider-specific quotas and terms, so review every extracted opportunity before publishing.

Production also requires `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. They enable route-level limits for submissions, saves, location updates, admin sessions, and sync operations. Protected admin operations fail closed when rate limiting is not configured. Public feeds reject placeholder hosts such as `example.com`, and every database-backed moderation or ingestion action writes to an audit log.

## Deployment

The recommended workflow is a private GitHub repository connected to Vercel. Clone the repository on a new laptop, run `npm install`, create `.env.local` from `.env.example`, validate locally, then commit and push changes. Vercel should create preview deployments for branches and deploy the production branch.

Configure environment variables in Vercel separately. Do not copy secrets through Git or a ZIP archive.

NextUp is operated in India. Support and privacy contact: `tajfaizan254@gmail.com`. Enable Vercel Runtime Logs, Web Analytics, and Speed Insights from the project dashboard; the app does not expose provider secrets to the browser.

## NewsPortal

`/newsportal` provides a live-style technology news experience covering India and global technology. It preserves source attribution and sends readers to the publisher’s canonical story instead of republishing full articles. The local fallback includes clearly marked demo stories. Live ingestion is designed for approved RSS/Atom feeds, licensed APIs, publisher feeds, and permitted video metadata.

NewsPortal routes include `/api/news`, `/api/news/search`, `/api/news/trending`, `/api/news/videos`, `/api/news/:id`, `/api/news/:id/save`, `/api/news/sources/health`, and admin-only provider, ingestion, publish, and archive routes under `/api/admin/news`.

Optional NewsPortal environment variables are listed in `.env.example`: `NEWS_RSS_URLS`, `NEWS_API_URLS`, `NEWS_VIDEO_RSS_URLS`, and `NEWS_API_KEY`. Keep provider credentials server-side. Configure only sources whose terms permit automated ingestion and linking. Video content is embedded or linked from the original provider; it is not downloaded or re-hosted.

## Data and trust model

Opportunities require review before publication. Published listings retain their source and verification state. The application does not scrape personal WhatsApp accounts; future WhatsApp ingestion should use a dedicated official WhatsApp Business integration.

## Exam Pass payments

The one-time ₹99 Exam Pass is available at `/premium`; `/add` and `/discover` use the same offer. Purchases require a verified account, server-confirmed captured payment and private Supabase storage. Checkout defaults to disabled.

Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run build` and `npm run test:e2e` before deployment. `npm run payments:check` validates deployment prerequisites without creating a charge. See [the Razorpay launch runbook](docs/RAZORPAY_LAUNCH.md) for the additive migration, private content publication, test and live configuration, webhook setup and remaining launch gates.
