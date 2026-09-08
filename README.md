# Lemon Learning

A multi-teacher tutoring marketplace for school-age students (13+) across New
Zealand, Australia, Sri Lanka and the rest of the world. A student buys a
course and a number of hours, with no teacher or time chosen up front; an
admin then assigns a teacher and a time from that teacher's declared
availability, and the lesson is a Google Calendar event with a Meet link.
Teachers apply, get verified, and are assigned to the subjects they teach; an
admin schedules their lessons and they get paid out weekly.

This started life as a single-tutor coaching site, was rebuilt across seven
sessions into a live teacher/slot-picker marketplace, and was pivoted a
second time (signed off 27 August 2026) into the admin-scheduled model
described here. Nothing below documents either earlier shape; `CLAUDE.md` and
`BUILD-PLAYBOOK-V2.md` keep that history if you need it.

```bash
npm install
docker compose up -d        # Postgres 16, on localhost:5432
npm run db:migrate          # apply the schema
npm run dev
```

The site runs with no other configuration at all. With no Stripe keys,
checkout falls back to a clearly labelled simulated payment that moves no
money and still creates a real, paid order through the same server-side path
a live payment uses. With no Google Calendar connection, a scheduled lesson
still gets its two confirmation emails, they just carry no Meet link yet.
Every integration degrades this way rather than crashing; see
`INTEGRATION.md` for what changes once real keys go in, and `LAUNCH.md` for
what a production deploy needs on top of that.

---

## Stack

- **Next.js 16** (App Router), **React 19**, **TypeScript** strict, Tailwind
  v4 (`@theme` in `src/app/globals.css`), Motion for animation, Geist for
  type.
- **Plain self-hosted PostgreSQL 16 + Drizzle ORM.** No Supabase, no managed
  database service. The deploy target is a self-managed VPS behind
  Cloudflare, not a serverless platform; `src/instrumentation.ts` starts the
  chat `LISTEN`/`NOTIFY` bridge in process because of that.
- **Better Auth, twice.** One instance signs students and teachers in, with the
  age gate and parental consent built on top of it. A second
  (`src/lib/admin-auth.ts`) signs administrators in against their own
  `admin_users` table, with its own cookie prefix and an eight-hour session,
  and the two share nothing but the Postgres pool. An administrator used to be
  an `is_admin` flag on a row in the public `user` table, which left the whole
  panel one boolean away from every student conversation and every teacher's
  identity document; now an admin password cannot sign anyone in to the public
  site and a student session cannot open the panel, because each instance looks
  a token up in a table the other never reads.
- **Stripe** for card payments, in every region (NZD, AUD, USD or LKR), plus
  bank transfer (an uploaded slip an admin reviews) as the only other way to
  pay. Both create or update an order through the one function that is
  allowed to: `fulfilOrderPayment` in `src/lib/booking/order-fulfil.ts`.
- **Google Calendar / Meet**, connected once from `/admin/settings/google`.
  Scheduling a lesson from the admin panel creates a real Calendar event with
  a Meet link on that one connected account, sent to the student and teacher
  as attendees.
- **Resend** for transactional email (welcome, parental consent, order and
  lesson-scheduled notices, payout notices).
- In-house chat on Postgres, delivered live with Server-Sent Events backed by
  `LISTEN`/`NOTIFY`, not a third-party realtime service.

## What is built

| Area | Routes |
| --- | --- |
| Marketing | `/`, `/about`, `/courses`, `/testimonials`, `/resources`, `/contact`, plus crawlable regional variants at `/nz`, `/au`, `/lk`, `/global` |
| Finding a teacher | `/teach` (become a teacher), `/teachers` (directory), `/teachers/[slug]` (profile) |
| Account | `/signup`, `/login`, `/consent/[token]` (parental consent), `/account`, `/account/orders`, `/account/orders/[reference]`, `/account/messages`, `/account/teach` (the application wizard) |
| Buying a course | `/courses` (subject, hours, comment; Stripe or bank transfer) |
| Teacher portal | `/teacher`, `/teacher/profile`, `/teacher/availability`, `/teacher/orders`, `/teacher/orders/[reference]`, `/teacher/messages`, `/teacher/earnings` |
| Admin panel | `/admin`, `/admin/teachers` (applications), `/admin/subjects` (categories, courses, pricing), `/admin/orders` (assign a teacher and a time), `/admin/payments/transfers` (bank-transfer slip review), `/admin/payouts` (weekly batches, CSV export), `/admin/reports`, `/admin/conversations`, `/admin/users` (accounts, suspension), `/admin/staff` (administrators), `/admin/settings/google` (the Calendar connection), `/admin/login` |

Every one of these is real, server-rendered, and backed by Postgres. There is
no client-side database access anywhere: every write goes through a Server
Action or a webhook/Route Handler that itself talks to Drizzle.

### Buying and scheduling, in outline

A student picks a subject and a course and buys a number of hours, with no
teacher or time chosen up front; checkout re-derives the price on the server,
never trusting what the browser sent, and creates the order only once a
payment webhook (or the keyless simulated-payment route, or an admin
approving an uploaded bank-transfer slip) confirms the money actually moved.
An admin then assigns a teacher and a time from that teacher's declared
availability against the order's remaining hours, from `/admin/orders`.

Cancelling a scheduled session is an admin action. Every scheduled session
gets its own row in the ledger (gross, 20% commission, teacher net), pro-rated
from the order's total, and a weekly payout batch pays teachers out through a
Wise Business CSV (Sri Lanka) or a plain bank-transfer CSV (everywhere else),
excluding anything still inside its dispute window and anything paid through
the keyless simulated path, since no real money moved for that.

### Lessons

Scheduling a session creates a real Google Calendar event with a Meet link, on
the one Google account connected from `/admin/settings/google`, with the
student and the teacher as attendees. With no connection made, scheduling
still works and both confirmation emails still go out; they simply carry no
join link until an admin connects an account.

### Chat and safety

A conversation opens only once an admin has assigned a student a lesson with
a teacher; there is no way for a teacher to start a cold conversation with a
student. Messages are screened for phone numbers, emails and off-platform
links, which are stored but never delivered. A report button on every message
feeds an admin queue that runs a fixed notify-then-respond-then-decide
workflow, every step audited.

## Configuration

Copy `.env.example` to `.env.local`. Every value is optional; the file
explains what each one is for, where to get it, and exactly what happens if
it is left unset. For the full walkthrough of getting a real key for each
provider, see:

- **`INTEGRATION.md`** — a step-by-step runbook for Google Calendar/Meet,
  Postgres, Stripe and Resend, written for whoever is setting the keys up
  rather than reading the code.
- **`LAUNCH.md`** — everything specific to taking this deployment live:
  webhook registrations, switching every provider from sandbox to
  production, and the OVHcloud VPS deployment itself (Docker Compose,
  Caddy/nginx for TLS, Cloudflare in front, nightly backups). Note: this file
  has not yet had its own S12 go-live pass; see `CLAUDE.md`'s open items.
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

If something else already holds port 5432 - a machine with its own PostgreSQL
installed natively is the usual reason - the database container fails to start
rather than quietly moving elsewhere, because Docker cannot bind a port another
process owns. Set `POSTGRES_HOST_PORT` in `.env` (Compose's own env file, and
gitignored like every other one) and point `DATABASE_URL` in `.env.local` at
the same port. Only the host-side mapping moves: the container still listens on
5432, the named volume is untouched, and a machine that sets nothing - the VPS,
a fresh clone - gets exactly the 5432 it always had. Leave the image at
`postgres:16`; the volume was initialised by 16 and PostgreSQL refuses to start
on a data directory written by a different major version.

**A fresh clone has no administrator, and one cannot be made from a browser.**
`/admin/login` checks a password against `admin_accounts`, which nothing on the
public site can write to, so the panel stays shut until somebody with shell
access runs:

```bash
npm run admin -- create --email you@example.com --name "Your Name"
```

which prints a generated password once. Every administrator after that is added
from `/admin/staff` by one who is already signed in. This is the intended state
of a new checkout rather than a broken install: a panel that let an anonymous
visitor create the first administrator would be the broken one.

Useful scripts:

```bash
npm run admin -- list   # administrators; create, password, disable, enable too
npm run seed:mock       # seed launch-content teacher profiles (deletable from /admin)
npm run check:slots     # pure-function assertions over the teacher-availability engine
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
| Session, roles, the consent gate | `src/lib/session.ts` (students and teachers) |
| The administrator identity, separately | `src/lib/admin-auth.ts` (a second Better Auth instance over `admin_users`), `src/lib/admin-session.ts`, `src/lib/admin-staff-actions.ts`, `scripts/admin-account.ts` |
| Regions and currency | `src/lib/regions.ts`, `src/lib/region-server.ts`, `src/lib/money.ts` |
| Teacher applications, profiles | `src/lib/teacher-actions.ts`, `src/lib/teacher-queries.ts`, `src/lib/teachers.ts` |
| Subjects, courses, teacher-subject assignment | `src/lib/subjects-queries.ts`, `src/lib/subjects-actions.ts`, `src/lib/teacher-subjects-queries.ts`, `src/lib/teacher-subjects-actions.ts` |
| Teacher availability | `src/lib/booking/slots.ts` (the pure generator; used by the admin scheduler and the teacher's own editor) |
| Orders and payment | `src/lib/booking/order-checkout.ts`, `src/lib/booking/order-fulfil.ts`, `src/lib/booking/bank-transfer-order.ts`, `src/lib/stripe.ts` |
| Admin scheduling and the ledger | `src/lib/admin-scheduling-actions.ts`, `src/lib/admin-scheduling-queries.ts`, `src/lib/ledger/order-session-ledger.ts` |
| Google Calendar / Meet | `src/lib/calendar/google.ts`, `src/lib/crypto/secrets.ts` |
| Chat and moderation | `src/lib/chat/access.ts`, `src/lib/content-filter.ts`, `src/lib/reports.ts` |
| Payouts | `src/lib/payouts.ts` |
| Real-time chat delivery | `src/lib/chat/bus.ts`, `src/instrumentation.ts` |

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
