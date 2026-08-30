# Lemon Learning

A multi-teacher tutoring marketplace for school-age students (13+) across New
Zealand, Australia, Sri Lanka and the rest of the world. Students find a
teacher, book a lesson (one-to-one or a seat in a group class), pay in their
own region's currency, and join the lesson in a video room embedded on this
site. Teachers apply, get verified, set their own prices and availability,
teach, and get paid out weekly.

This started life as a single-tutor coaching site and was rebuilt across seven
sessions into the marketplace described here. Nothing below documents the
original site; `CLAUDE.md` keeps that history if you need it.

```bash
npm install
docker compose up -d        # Postgres 16, on localhost:5432
npm run db:migrate          # apply the schema
npm run dev
```

The site runs with no other configuration at all. With no payment provider
keys, checkout falls back to a clearly labelled simulated payment that moves
no money and still creates a real booking through the same server-side path a
live payment uses. With no `WHEREBY_API_KEY`, the lesson page shows a labelled
placeholder instead of a video room. Every integration degrades this way
rather than crashing; see `INTEGRATION.md` for what changes once real keys go
in, and `LAUNCH.md` for what a production deploy needs on top of that.

---

## Stack

- **Next.js 16** (App Router), **React 19**, **TypeScript** strict, Tailwind
  v4 (`@theme` in `src/app/globals.css`), Motion for animation, Geist for
  type.
- **Plain self-hosted PostgreSQL 16 + Drizzle ORM.** No Supabase, no managed
  database service. The deploy target is a self-managed VPS behind
  Cloudflare, not a serverless platform; `src/instrumentation.ts` runs the
  scheduled jobs and the chat listener in process because of that.
- **Better Auth** for sign-in, with the age gate and parental consent built on
  top of it.
- **Stripe** (NZ, AU and the rest of the world) and **PayHere** (Sri Lanka,
  LKR) for card payments, with **PayPal** as a second button for non-LK
  regions. All three ultimately create a booking through the one function
  that is allowed to: `fulfilPayment` in `src/lib/booking/fulfil.ts`.
- **Whereby Embedded** for the lesson video room, with cloud recording and
  webhook-driven attendance.
- **Resend** for transactional email (welcome, parental consent, booking and
  lesson reminders, payout notices).
- In-house chat on Postgres, delivered live with Server-Sent Events backed by
  `LISTEN`/`NOTIFY`, not a third-party realtime service.

## What is built

| Area | Routes |
| --- | --- |
| Marketing | `/`, `/about`, `/courses`, `/testimonials`, `/resources`, `/contact`, plus crawlable regional variants at `/nz`, `/au`, `/lk`, `/global` |
| Finding a teacher | `/teach` (become a teacher), `/teachers` (directory), `/teachers/[slug]` (profile, gigs, reviews, request a custom plan) |
| Account | `/signup`, `/login`, `/consent/[token]` (parental consent), `/account`, `/account/bookings`, `/account/messages`, `/account/teach` (the application wizard) |
| Booking and payment | `/checkout/[gigId]` (one-to-one or a group occurrence), `/checkout/offer/[offerId]` (an accepted custom plan), `/checkout/confirmed/[reference]` |
| Lessons | `/lessons/[id]` (the embedded video room, roster and recording notice) |
| Teacher portal | `/teacher`, `/teacher/profile`, `/teacher/gigs`, `/teacher/availability`, `/teacher/bookings`, `/teacher/messages`, `/teacher/earnings` |
| Admin panel | `/admin`, `/admin/teachers` (applications), `/admin/sessions` (lessons, roster, recordings), `/admin/reports`, `/admin/conversations`, `/admin/guardrails` (price limits), `/admin/users` (accounts, suspension), `/admin/payouts` (weekly batches, CSV export) |

Every one of these is real, server-rendered, and backed by Postgres. There is
no client-side database access anywhere: every write goes through a Server
Action or a webhook/Route Handler that itself talks to Drizzle.

### Booking, in outline

A student picks a teacher and a gig, then a time (one-to-one) or an occurrence
with a free seat (group). Checkout re-derives the price and re-validates the
slot on the server, never trusting what the browser sent, takes an exclusivity
hold that makes a double-booking impossible at the database level, and only
creates the booking once a payment webhook (or notify handler, or the
keyless simulated-payment route) confirms the money actually moved. A booking
is never created from a browser success callback.

Cancelling or rescheduling 24 hours or more before the lesson is free;
inside 24 hours the booking is forfeited unless the teacher waives it. Every
paid booking gets its own row in the ledger (gross, 20% commission, teacher
net), and a weekly payout batch pays teachers out through a Wise Business CSV
(Sri Lanka) or a plain bank-transfer CSV (everywhere else), excluding anything
still inside its dispute window and anything paid through the keyless
simulated or free-manual path, since no real money moved for either of those.

### Lessons

A paid booking gets a Whereby room, created server-side after the payment
lands. The only address anyone is ever sent is `/lessons/<id>` on this domain;
there is no Meet link, no Zoom link, and no provider URL in any email. All
seats of a group occurrence share the same room. Recordings are kept 30 days
and then deleted automatically, playable only by an admin through an audited
link, and attendance is written from Whereby's own join/leave webhooks.

### Chat and safety

A conversation opens only when a booking exists or a student sends a custom
plan request; there is no way for a teacher to start a cold conversation with
a student. Messages are screened for phone numbers, emails and off-platform
links, which are stored but never delivered. A report button on messages and
lessons feeds an admin queue that runs a fixed notify-then-respond-then-decide
workflow, every step audited.

## Configuration

Copy `.env.example` to `.env.local`. Every value is optional; the file
explains what each one is for, where to get it, and exactly what happens if
it is left unset. For the full walkthrough of getting a real key for each
provider, see:

- **`INTEGRATION.md`** — a step-by-step runbook for Postgres, Stripe,
  PayHere, Whereby, Resend and PayPal, written for whoever is setting the
  keys up rather than reading the code.
- **`LAUNCH.md`** — everything specific to taking this deployment live:
  webhook registrations, switching every provider from sandbox to
  production, and the OVHcloud VPS deployment itself (Docker Compose,
  Caddy/nginx for TLS, Cloudflare in front, nightly backups, cron as the
  scheduler's VPS-safe fallback).
- **`CLAUDE.md`** — the product brief and, session by session, every locked
  decision and every constraint later work must not undo. Read this before
  changing anything load-bearing.

## Local development

```bash
docker compose up -d        # Postgres 16 on localhost:5432
npm run db:migrate          # apply migrations
npm run dev                 # the app, at http://localhost:3000
```

`DATABASE_URL` defaults to `postgres://postgres:postgres@localhost:5432/lemon`
locally. With no `DATABASE_URL` set the app still boots: `dbConfigured()`
returns false and every persistence path becomes a logged no-op, so the
marketing pages still render on a machine with no database at all.

Useful scripts:

```bash
npm run seed:mock       # seed launch-content teacher profiles (deletable from /admin)
npm run check:slots     # pure-function assertions over the availability engine
npm run typecheck       # next typegen, then tsc --noEmit (use this, not bare tsc)
npm run lint            # eslint
npm run build           # production build
```

`GET /api/status` reports, in plain language, which integrations are
currently configured and what is running in a simulated or degraded mode
instead. It is safe to hit from a browser while setting credentials up on a
fresh machine.

## Where things live

The codebase is organised by domain under `src/lib/`, not by layer. A few
starting points:

| Area | Where |
| --- | --- |
| Session, roles, the consent gate | `src/lib/session.ts` |
| Regions and currency | `src/lib/regions.ts`, `src/lib/region-server.ts`, `src/lib/money.ts` |
| Teacher applications, profiles, gigs | `src/lib/teacher-actions.ts`, `src/lib/teacher-queries.ts`, `src/lib/teachers.ts` |
| Availability and the booking engine | `src/lib/booking/slots.ts`, `src/lib/booking/policy.ts`, `src/lib/booking/holds.ts` |
| Payment and fulfilment | `src/lib/booking/checkout.ts`, `src/lib/booking/fulfil.ts`, `src/lib/stripe.ts`, `src/lib/payhere.ts`, `src/lib/paypal.ts` |
| Group classes | `src/lib/booking/groups.ts`, `src/lib/booking/group-checkout.ts` |
| Lessons and recordings | `src/lib/lessons/room.ts`, `src/lib/lessons/attendance.ts`, `src/lib/lessons/recordings.ts` |
| Chat and moderation | `src/lib/chat/access.ts`, `src/lib/content-filter.ts`, `src/lib/reports.ts` |
| Payouts | `src/lib/payouts.ts` |
| Scheduled jobs | `src/lib/jobs/scheduler.ts`, `src/instrumentation.ts` |

Design tokens (colour, type, radius, shadow) are Tailwind v4 `@theme`
variables in `src/app/globals.css`. The site is light-theme only, with a warm
paper canvas rather than grey, pine and lemon accents, and one typeface.

## Documentation map

- **`README.md`** (this file) — what the product is and how to run it.
- **`CLAUDE.md`** — the product brief, every locked decision, and what each
  build session added and constrained.
- **`INTEGRATION.md`** — how to set up every third-party integration for
  real, one provider at a time.
- **`LAUNCH.md`** — what going live actually requires: env keys, webhook
  registrations, production switches, and the VPS deployment.
