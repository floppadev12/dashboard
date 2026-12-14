# GameOps Dashboard (Project Raw)

Revenue and operations dashboard for the owner's Roblox games, including
"+1 Open Sea for Treasure". Repo: github.com/floppadev12/dashboard (PUBLIC).

## Stack
Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS 3, Recharts, lucide-react,
Prisma 6 + PostgreSQL (optional). Hosted on Railway (project `humorous-dream`, service
`dashboard`), NOT Vercel. A push to `main` did not deploy on 2026-11-01: run "Deploy latest
commit" in Railway (Cmd+K) or `railway up`. Env vars live in Railway → Variables.

## How it works
- `components/dashboard/dashboard.tsx` is the whole UI (Overview, Games, Revenue,
  monthly report pages, niches, alerts, medals). Keep its existing design and style.
- Games are added in the UI with a Roblox link. `/api/roblox` looks up universe ID,
  CCU and visits from public Roblox APIs.
- State (games, niches, snapshots, alerts) is saved to localStorage and, if
  `DATABASE_URL` is set, to the `AppState` table via `/api/state`.

## Real revenue (added)
- `lib/roblox-analytics.ts` calls Roblox's official Open Cloud Analytics Query API
  (beta): POST `https://apis.roblox.com/analytics-query-api/v1/universes/{id}/metrics`
  with metric `DailyRevenue`, granularity `OneDay`; polls `path` while `done` is false.
  Days with no sales are omitted (treat as 0). Days are UTC.
- `/api/revenue?universeIds=1,2` returns Robux per day per universe (400 days, 10 min cache).
- In `dashboard.tsx`, `dayRevenue()` uses real Robux × 0.0038 (DevEx USD) when a game has
  real data, otherwise the old estimate (visit delta × ARPDAU × 0.0038).
- Auth: `ROBLOX_API_KEY` (one key, all games) or `ROBLOX_API_KEYS` JSON per universe.
  Keys must have only `universe-analytics` → `universe.analytics:read`.
- `/api/revenue` also returns `allTime`: each game's all-time Robux (1460 days, granularity
  `None`) broken down by `RevenueSource`. The Revenue page's "All time earnings" and
  "Highest Earning Games" use it. Roblox has no separate Creator Rewards metric; it only
  counts if it shows up as a `RevenueSource`.

## 72 Hours page
- `components/dashboard/hourly-robux-view.tsx` copies the Creator Hub "Hourly Robux spent" card.
  It shows all games added up and compares the last 72 hours to the 72 before.
- `/api/revenue/hourly` uses metric `ItemMonetizationRevenue`, granularity `OneHour`, breakdown
  `ProductType` (5 min cache). Roblox doesn't document the `ProductType` values, so
  `hourlyCategory()` matches on words; anything unmatched only counts in Total.
- Builder Sans is in `public/fonts`, with `@font-face` rules in `app/globals.css`. Its license
  limits use outside Roblox; the owner reported Roblox's OK on 2026-11-01.

## Analytics page
- `components/dashboard/analytics-view.tsx`, sidebar item under 72 Hours. Two separate measures:
  - Production Score (PS) = ARPDAU (Robux) ÷ PT (production time, days) × 100. Ratings Low <10,
    Moderate <25, Strong <50, Excellent <100, Exceptional 100+. Leaderboard ranks by PS.
  - ROI (return on investment) = (earned − invested) ÷ invested. Invested is typed per game (USD);
    earned = `gameAllTimeRevenue()` of the dashboard game with the same name.
- 6 panels (3 rows): Game Leaderboard (Games Overview-style cards, yellow PS pill, ROI, WIN badge,
  ⋮ edit/delete) | Game Analytics (ranked rows, PS/PT/ROI/WR switch); Performance Over Time |
  Monthly Report (Overview-style area charts); Add Game | Production Breakdown.
- WR: win = 1M+ visits within 60 days of the release date (the record's date), checked against the
  daily visit snapshots (`gameops-dashboard-revenue-snapshots`), else current visits. Games still
  inside the 60 days are Pending and don't count. The Overview's Winstreak metric is separate.
- Records saved in localStorage and `AppState` key `gameops-dashboard-analytics-games`.

## Other additions
- No login: the owner asked for the Basic-auth password (`middleware.ts`) to be removed on
  2026-10-12. The site and its APIs (including `/api/state`) are open to anyone with the URL.
- Daily Discord report: `lib/daily-report-timer.ts`, started from `instrumentation.ts`, checks
  every 30 min and posts once per new day Roblox reports (about 2 days behind) to
  `DISCORD_WEBHOOK_URL`. Last posted day is kept in `AppState`. `/api/cron/daily-report`
  (Bearer `CRON_SECRET`) posts it again on demand.
- Creator Rewards: no Roblox API. Real days are saved in `AppState` key
  `gameops-dashboard-creator-rewards` (game id → day → Robux; never commit them, the repo is
  public). `lib/creator-rewards.ts` learns rewards as a share of sales from the nearest 14
  entered days and estimates other days. Revenue everywhere = sales + Creator Rewards.
  For games in `ROBUX_PER_HOUR`, days from `PLAYTIME_RATE_FROM` (2026-11-14) use playtime hours
  (DAU × avg minutes ÷ 60, from `/api/engagement`) × rate instead; earlier days and other games
  keep the share of sales. The dashboard keeps the last hours in localStorage and retries every
  30 s until every rated game has hours.
- `/api/discord`: `/revenue` slash command (Ed25519 signature check, only
  `DISCORD_ALLOWED_USER_IDS`, ephemeral replies, deferred via `after()`).
  Register with `npm run discord:register`.
- `/api/report?days=N[&universeIds=1,2]`: read-only JSON of the same numbers as the Discord
  report (`revenueReportData()` in `lib/report.ts`). The Clover Discord bot (report-bot repo)
  and the Telegram assistant read revenue from it.
- `lib/report.ts`: builds the Discord embed; games come from the DB `AppState` games or
  `ROBLOX_UNIVERSE_IDS`.
- `vercel-build` script runs `prisma db push` only if `DATABASE_URL` exists.

## Rules
- NEVER commit API keys, tokens, passwords or `.env*` files. The repo is public.
- Never use `.ROBLOSECURITY` cookies or unofficial Roblox endpoints. Official APIs only.
- Run `npm run build` before committing; fix TypeScript errors.
- The owner prefers simple, step-by-step explanations.

## Status
The real-revenue / Discord / password version builds cleanly (`npm run build`, no
TypeScript errors).
