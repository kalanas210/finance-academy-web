@AGENTS.md

# Lemon Learning

A paid client project. This repo started life as a polished single-tutor coaching
site and is being rebuilt, session by session, into a **multi-teacher tutoring
marketplace** for school-age students (13+) across New Zealand, Australia, Sri
Lanka and the rest of the world.

The pivot was signed off by the client on 27 August 2026 (plan v3). Everything
under "Locked decisions" below is client-approved. **Never contradict a locked
decision.** If one looks wrong, say so in your summary and build it as written.

## Stack

- Next.js 16 App Router, React 19, TypeScript strict, alias `@/*` -> `./src/*`.
- Tailwind v4, CSS-first `@theme` in `src/app/globals.css`. Motion for animation,
  Geist for type.
- **Plain self-hosted PostgreSQL 16 + Drizzle ORM.** No Supabase, no managed
  BaaS. Local dev runs Postgres from `docker-compose.yml` (`docker compose up -d`).
  The deploy target is a **self-managed OVHcloud VPS** running the same compose
  file behind Cloudflare, **not Vercel**.
- **Better Auth** (email/password, Drizzle adapter) for auth.
- Chat (S6) gets live delivery from **Server-Sent Events backed by Postgres
  LISTEN/NOTIFY**, not a third-party realtime service.
- Teacher documents (S3) use a **local-disk storage adapter behind authed
  routes**, swappable for S3-compatible object storage at deploy time.
- **Resend** for transactional email.

Every integration degrades gracefully when its key is missing: the app runs, and
the affected flow reports a clearly labelled simulated or demo mode rather than
crashing. `payhereConfigured()` in `src/lib/payhere.ts` and `dbConfigured()` in
`src/lib/db/index.ts` are the pattern to copy.

## Locked decisions

### Roles

Everyone registers as a **student**. Becoming a teacher is a separate
application (a `/teach` landing page plus an apply flow in the account menu,
S3), **never a role picker at signup**. One account can hold both roles. An
`admin` role gates `/admin`.

### Age gate

Signup collects date of birth.

- **Under 13:** refused.
- **13 to 15:** parent/guardian email required. A consent link is emailed,
  covering the account, data collection, and lesson recording. Until a parent
  approves it the account **can browse but cannot book, chat, or join lessons**.
- **16 to 17:** self-consent, parent contact still captured.
- **18+:** normal.

### Regions and currencies

`nz` = NZD, `au` = AUD, `lk` = LKR, `global` = USD.

The default region comes from the visitor's IP country, read from a country
header set by the front proxy. The header name comes from `GEO_COUNTRY_HEADER`
and defaults to `cf-ipcountry`, since the VPS sits behind Cloudflare; in dev
there is no header, so the fallback is `global`. The choice is stored in a
cookie and switchable from a nav control.

`/nz`, `/au`, `/lk` and `/global` are crawlable regional landing pages, and `/`
renders the visitor's region variant **without redirecting** (built in S2).

Every price on the site renders from the gig's price field for the active
region. **Never auto-convert FX.**

### Gigs

Title, description, subject, curriculum tags (NCEA, HSC/VCE/QCE, O/L, A/L,
Cambridge, IB), duration, type `one_on_one` or `group` (group carries a seat
capacity), and **four explicit teacher-set prices**: `price_lkr`, `price_nzd`,
`price_aud`, `price_usd`.

No FX auto-conversion. The gig editor shows live FX reference hints (indicative
only, never used for pricing). Per-currency min/max guardrails are
admin-configurable.

### Payments

- **20% platform commission.**
- The Sri Lanka region checks out through **PayHere in LKR** (the existing lib;
  real merchant credentials come from the client). If those credentials are
  absent, fall back to Stripe charging LKR.
- NZ, AU and global check out through **Stripe** (an NZ account) charging NZD,
  AUD or USD via PaymentIntents.
- From S4, **booking creation moves server-side behind payment webhooks and
  notify handlers**. This fixes the current lost-booking bug, where the calendar
  event is created from the browser success callback.
- **PayPal** is a second button for non-LK regions in a later session (Orders
  v2, business account).
- **Cancellation:** free reschedule or cancel 24 hours or more before start;
  under 24 hours forfeits (the teacher may waive); a **teacher no-show is a full
  refund or credit**.
- Booking references use the **`LL-` prefix**.

### Teacher verification

An application wizard collects an identity document and selfie, qualifications,
and safety documents by country:

- **New Zealand:** police vet, or a current Teaching Council practising
  certificate.
- **Australia:** the home-state Working With Children Check.
- **Sri Lanka and elsewhere:** a police clearance certificate.
- **Everyone:** a signed child-safety declaration.

Statuses: `draft` -> `submitted` -> `under_review` -> `needs_info` -> `approved`
or `rejected`.

The admin verifies manually, with a document viewer, notes, an audit trail, and
document expiry tracking. Approval simply flips the profile live; no external
accounts are needed. Mock teacher profiles are seeded for launch and must be
deletable from the admin panel.

### Lessons and recording

**Whereby Embedded.** Each paid booking creates a room via REST with cloud
recording `startTrigger: "automatic"` and an `endDate` of lesson end plus 15
minutes. The call is **embedded in an auth-gated lesson page** (iframe or web
component). **No external Meet or Zoom links anywhere.**

Whereby webhooks `room.client.joined` and `room.client.left` write attendance
rows; our user ids travel in the join metadata. Recording events store the
recording reference on the session row.

Recordings: **30-day retention, then automatic deletion.** A hold flag exempts
flagged sessions. Admins play recordings with **every view logged**. Alert the
admin when a finished lesson has no recording. The lesson UI shows a persistent
"this lesson is recorded" notice; consent is collected at signup, in the
parental consent, and in the teacher agreement.

### Chat and safety

In-house chat on Postgres, with live delivery from Server-Sent Events backed by
Postgres LISTEN/NOTIFY (S6).

A conversation opens **only when a booking exists or a student sends a custom
request**. There are no cold DMs to children.

Filters detect and soft-block phone numbers, emails, and off-platform links, and
log the matches. Report buttons on messages and lessons feed an admin report
queue with **HDCA workflow states**: notify the author within 48 hours, a
48-hour response window, then takedown. Every transition is timestamped.

Admins can search and read all conversations. This is disclosed in the privacy
policy.

### Custom offers

"Request a custom plan" on a teacher profile (subject, goals, preferred
schedule, sessions per week, optional budget) opens a chat thread. The teacher
replies with a structured offer card: number of sessions, duration, total price
in the student's currency, and an expiry. Accepting goes to checkout and creates
the bookings.

### Groups

Group gigs carry a seat capacity. The teacher schedules occurrences; each
student books a seat; **all seats share one session row and one room**.
Per-participant attendance comes from the webhooks.

### Payouts

Ledger rows per paid booking: gross, 20% commission, teacher net, currency.

Weekly payout batches. Sri Lankan teachers are paid in LKR by local transfer,
funded by PayHere settlement, with a Wise Business batch as the cross-currency
route. NZ teachers go through Stripe Connect Express, or manual bank transfer
initially. The admin exports a weekly batch CSV and marks batches paid.

### Admin panel (`/admin`)

Dashboard, teacher application queue, users (consent status, suspend), gig
moderation, sessions with roster plus recording player and hold toggle, chat
oversight, report queue, payments and refunds, payout batches, and an audit log
covering approvals, recording views, refunds and bans.

## Session plan

The rebuild runs as seven sessions. Stay inside the current session's scope; the
schema lands early, the UI arrives session by session.

| Session | Builds |
|---|---|
| **S1** | Local Postgres (Docker) + full schema, Better Auth, age gate + parental consent, this brief |
| **S2** | Regions, currency, four regional landing pages |
| **S3** | Teacher applications, admin verification, profiles, gigs (four prices), mock seeds |
| **S4** | Per-teacher availability, booking flow, Stripe + PayHere, cancellations |
| **S5** | Embedded Whereby lessons, auto-recording, attendance, retention |
| **S6** | Chat (SSE + LISTEN/NOTIFY), filters, reports (HDCA), custom offers |
| **S7** | Group classes, payouts + ledger, PayPal, QA sweep, `LAUNCH.md` including the OVH deploy |

## Guardrails

**Design.** Follow the design system in `src/app/globals.css`:

- Light theme only on the site. The canvas is warm paper (`--color-canvas`),
  **never grey**.
- Pine green and lemon accent tokens. In `globals.css` the lemon is the
  `accent-*` scale and the paper surfaces are `canvas` / `canvas-2`; there are
  no `lemon-*` or `paper-*` utilities.
- **One typeface** (Geist, already wired). Small radii.
- **No letter-spaced all-caps labels anywhere user-facing.** The client rejects
  them as robotic. The `.eyebrow` class (lemon diamond, normal-case semibold) is
  the kicker pattern.
- Primary buttons are **lemon fill with pine text**, via
  `src/components/ui/button.tsx`.
- Reuse `PageHero`, `SectionHeading`, `Reveal`, `Accordion` and the field styles
  in `src/components/booking/fields.tsx` instead of inventing parallels.
- Do not restyle or break the existing marketing pages.

**Copy.** No em dashes in user-visible site copy.

**Code.** Keep TypeScript strict and `next build` green. All database access is
server-side through Drizzle; there is no client-side database surface.

**Secrets.** Secrets live in `.env.local` only, documented as placeholders in
`.env.example`, never hardcoded.

**Next.js.** This Next version differs from training data (see `AGENTS.md`).
Read the relevant guide in `node_modules/next/dist/docs/` before proxy, route,
`cookies()` or `headers()` work. In particular `middleware.ts` is deprecated and
renamed to **`proxy.ts`**, with a named `proxy` export on the Node.js runtime
(`01-app/02-guides/upgrading/version-16.md` and
`01-app/03-api-reference/03-file-conventions/proxy.md`).

## What S1 built, and the four things later sessions must not undo

- **`lesson_sessions`, not `sessions`.** The playbook calls the lesson table
  `sessions`, but Better Auth already owns a table named `session` for auth
  sessions, and two tables one letter apart is a trap. The lesson table is
  `lesson_sessions` and its attendance table is `lesson_session_participants`.
  S5 and S7 should extend those, not create new ones.
- **The Better Auth HTTP sign-up endpoint is deliberately closed.**
  `POST /api/auth/sign-up/email` returns 404 from
  `src/app/api/auth/[...all]/route.ts`, because it creates an account from a
  name, an email and a password alone: no date of birth, no consent row, and a
  status that defaults to active. That is one HTTP call around the entire age
  gate. Accounts are created only by `signupAction`, which runs the gate and
  then calls `auth.api.signUpEmail()` in process, which does not pass through
  the route. Do not reopen it.
- **Marketplace columns on `user` are `input: false`.** Role flags, account
  status and consent state are declared to Better Auth as fields no request may
  set, and are written by the server with Drizzle after the gate has run. Keep
  any new privilege-bearing column the same way.
- **`canBook()` in `src/lib/session.ts` is the gate**, and it asks for approved
  consent positively rather than for restriction to be absent. S4 (checkout),
  S6 (chat) and S5 (joining a lesson) should call it rather than re-deriving
  the rule.

Two things S1 deliberately left for the client to confirm, both flagged in the
handover: the age computation is done in UTC, which around a birthday can read
a student as a day younger than they are locally (it only ever errs toward more
protection, never less); and signup tells a visitor when an email address is
already registered, which is friendlier but does disclose that the account
exists.

## What S2 built, and what it constrains

- **Never read `cookies()` or `headers()` in `src/app/layout.tsx`.** A dynamic
  API in the root layout opts the ENTIRE app out of static rendering, because
  every route is nested under it. That single rule is why `/` is the only
  dynamic marketing route and the four region landings stay prerendered.
  - Server components that need the region: `getRegion()` from
    `src/lib/region-server.ts`. It costs that one route its prerendering.
  - Client components: `useRegion()` from
    `src/components/regions/region-provider.tsx`. It reads the `ll_region`
    cookie through `useSyncExternalStore`, with a server snapshot of `global`,
    so a prerendered page shows global prices until hydration corrects them.
- **`src/app/[region]/page.tsx` catches every one-segment URL** that is not a
  real static route. `/consent` used to 404 and would have started rendering a
  landing page without a guard. Two guards are in place, deliberately both:
  `dynamicParams = false`, and `toRegion()` plus `notFound()` inside the page.
  The first silently stops working if anyone enables Cache Components in
  `next.config.ts`. Any NEW top-level route (S3's `/teach` and `/teachers`) is
  a static segment and outranks the dynamic one, so it is safe.
- **Prices.** `GigPrices` in `src/lib/money.ts` uses the gig's own column
  names (`price_lkr` and friends). `gigPrices(row)` adapts a Drizzle `gigs`
  row, whose properties are camelCase (`priceLkr`), so S3 should hand rows
  through it rather than spelling the mapping out at each call site. Nothing
  in this file converts currency, and nothing downstream should.
- **`PackageCard` takes an optional `region`** that pins the currency instead
  of following the reader. Pass it wherever the server already knows the
  answer, so the HTML a crawler sees carries the right currency. The booking
  wizard pins `"lk"` because that flow charges in rupees until S4.
- **The desktop nav breakpoint is 1120px**, not the 960px it was. The bar
  physically overflowed once it carried a region control beside the account
  link and the booking button. Below 1120 the drawer takes over, and the
  drawer holds the same things.
- **`/api/region` is how detection reaches the browser.** The server can see
  the country header, the browser cannot. On a first visit with no cookie the
  provider calls this route once; it resolves the region and writes the
  cookie, so the prerendered pages correct themselves on hydration. Without
  it, a visitor detected as New Zealand saw NZ$ on `/` and US$ on `/courses`.

## What S3 built, and what it constrains

- **The application state lives on `teacher_profiles`**, not in a separate
  `teacher_applications` table. A teacher has one profile, and approval is
  "flip this profile live", so a second table holding a second copy of the
  status would be two sources of truth for one fact. The history is in
  `teacher_application_events`, one immutable row per transition.
- **`publiclyVisible` in `src/lib/teacher-queries.ts` is the only definition
  of "a student can see this teacher"** (`approved` AND `isLive`). Every
  public read goes through it. Do not write a second one.
- **`profileForUser` deliberately does not select `adminNotes`.** That row is
  handed to client components, and everything a client component receives is
  serialised into the page's own payload where the applicant can read it. The
  admin path has `applicationDetail` for the full row. If you add a private
  column to `teacher_profiles`, keep it out of `profileForUser`.
- **`decideApplicationAction` has a transition table and approval
  preconditions.** A draft can never be approved, and approval refuses when
  the declarations are unsigned, a required document is missing, or a safety
  document has already expired. A reviewer still has to read the documents;
  what the code guarantees is that it will not publish somebody whose
  paperwork is not even there.
- **Verification documents have no URL.** They live under `web/var/uploads/`,
  which Next does not serve, and are readable only through
  `/api/teacher/documents/<id>`, which answers to the uploader and an admin.
  Uploads go through Route Handlers, not Server Actions, because an action
  caps the whole request body at 1MB. See INTEGRATION.md Part 3 for the backup
  point: a database backup alone does not include these files.
- **Seeded teachers never carry a verified badge.** `npm run seed:mock`
  leaves `verifiedAt` null and the public pages label them "Example profile",
  because /teachers tells a parent that every teacher shown has passed an
  identity and police check, and nobody has checked an invented person.

Three things S3 leaves for the client:

- **18 is a safe default, not a client decision.** Nothing in the locked
  decisions set a minimum teaching age. `MIN_TEACHER_AGE` in
  `src/lib/teachers.ts` is one line to change.
- **Nothing deletes a verification document, ever.** These are identity
  documents about real people. A retention rule (delete on rejection, delete
  N years after a teacher leaves) is a decision the client has to make, and
  INTEGRATION.md Part 3 states it as an open question rather than inventing
  one.
- **An expiring police check does not yet take a teacher down.** The admin
  sees an upcoming-expiry list and approval refuses an already-expired
  document, but no scheduled job clears `isLive` when one lapses in service.
  That belongs with the other cron work in S5.

Three things S2 leaves for the client:

- **The four-stage home slideshow is no longer mounted.** `/` now shows the
  regional hero. `src/components/home/hero.tsx` is kept, not deleted, because
  retiring approved design is the client's call. Ask whether they want it
  back on `/`.
- **`/lk` markets Grade 5 scholarship coaching, which the age gate refuses.**
  A Grade 5 student is about ten, and S1 refuses under-13s outright. The
  curriculum list came from the locked decisions, so it stays, but the client
  has to choose: drop Grade 5, or let a parent hold the account.
- **The NCEA subject list was corrected** to Commerce at Level 1 with
  Accounting, Economics and Business Studies at Levels 2 and 3, following the
  NCEA Change Programme. Worth a glance from someone who teaches it.

## What S4 built, and what it constrains

- **`fulfilPayment` in `src/lib/booking/fulfil.ts` is the only code in the repo
  that creates a booking, a lesson session, a ledger entry or a payment.** Four
  entry points call it and nothing else writes those four tables: the Stripe
  webhook, the PayHere notify handler, the simulated confirm endpoint and the
  free-booking path through the same endpoint. The legacy `POST /api/booking`,
  which took price, session time and payment status on the browser's word with
  no authentication at all, is deleted. Do not add a fifth writer, and never
  create a booking from a browser success callback again: that is the bug this
  session existed to close.
- **`booking_holds` is the only definition of "this teacher is not free then".**
  A unique index on `(teacher_profile_id, starts_at)` makes a double booking
  impossible in the database rather than merely unlikely in the code, and only
  `src/lib/booking/holds.ts` may read or write the table. The availability
  engine gets occupancy from `busyIntervals` and never joins `bookings`.
  **This is also the thing S7 has to change for group seats:** one teacher can
  hold at most one row per instant, which is right while only `one_on_one` gigs
  are bookable and wrong the moment several students share a session. Expect a
  partial unique index predicated on exclusivity, or occupancy moved onto
  `lesson_sessions` with seats held separately. It is a migration either way.
- **S7's weekly payout batch MUST exclude ledger rows whose payment provider is
  `simulated` or `manual`.** With no provider keys configured, checkout runs a
  clearly labelled simulated flow through the *same* server-side write path, so
  it writes a real `ledger_entries` row with a real gross, commission and net
  for money that never moved. Those rows carry `note = 'SIMULATED'` (and
  `'FREE'` for a zero-price manual booking), but `payments.provider` is the
  column a payout query should actually filter on. The dev database already
  contains one. Paying a teacher out of it is a real cash loss.
- **The refund queue is one query:
  `select * from payments where status = 'paid' and booking_id is null`.** A
  payment that arrived for a slot somebody else had already taken over is
  recorded rather than discarded, the handler answers 200 so the provider stops
  retrying a condition retrying cannot fix, and an `audit_log` row
  `payment.rejected` names the reference and the reason. Nothing automatically
  refunds these. Somebody has to run that query after go-live.
- **Money is derived server-side from the gig row, never from the request.**
  `toMinor` is `Math.round` and throws outside `[0, 2147483647]`; commission is
  20% of gross and **net is gross minus commission, never a second rounding**,
  so the three always reconcile. Cancellation writes a compensating
  `ledger_entries` row of type `refund` with all three numbers negated; it never
  mutates the original row. `payments.refunded_minor` records money actually
  returned and is set by the `charge.refunded` webhook, not by the cancel
  action, so a PayHere refund shows as a visible shortfall until an admin
  records it rather than silently looking settled.
- **`evaluateBookingChange` in `src/lib/booking/policy.ts` is the only
  definition of the 24-hour rule**, and `generateTeacherSlots` in
  `src/lib/booking/slots.ts` is the only definition of a bookable start. Both
  are pure, both are covered by `npm run check:slots` (142 assertions), and the
  checkout re-validation deliberately runs the same generator the student saw
  rather than a cheaper hand-rolled check. Do not re-derive either rule
  anywhere; the pages render their answers.
- **S4 creates no meeting room and the receipt carries no join line.** The
  `.ics` attachment has no `LOCATION` and `lesson_sessions.room_url` is left
  null, because Whereby is S5. When S5 adds the join link, both the email copy
  and the `.ics` need it, and `bookings.ics_sequence` must be bumped on any
  already-sent booking or every calendar will ignore the update.
- **Typecheck with `npm run typecheck`, not bare `tsc --noEmit`.** Route and
  page type helpers are generated into `.next`, so `next typegen` has to run
  first. A stale production `.next/types` sitting beside the dev server's live
  `.next/dev/types` is worse than no types at all: both declare a global
  `AppRoutes`, `skipLibCheck` hides the clash, and the compiler can pick the
  stale one and reject routes that exist. If route types look impossible, clear
  `.next/types` and run typegen again.

Three things S4 leaves for the client:

- **Simulated checkout stays reachable in production whenever no provider keys
  are set.** That is the locked keyless-degradation rule, and it is honest on
  screen ("no money moves"), but it writes real bookings and real ledger rows.
  Gating it behind an explicit `ALLOW_SIMULATED_PAYMENTS` flag is a one-line
  change in `src/app/api/checkout/[reference]/simulate/route.ts` if the client
  would rather it could not run on the live site at all.
- **The PayHere payload sends an empty phone, and a placeholder address.** S4
  collects no phone number anywhere and `user` has no column for one, so the
  alternative was inventing contact details for a child. PayHere lists phone
  among its parameters and may reject a blank one, which will only surface once
  real merchant credentials are in place. Decide whether checkout should ask.
- **The marketing copy still speaks for one tutor.** Every "Book a Session",
  "Meet your tutor" and "Free 30-min discovery call" now leads to a list of
  many teachers, none of whom offers a discovery call, and `site.tutor` is
  still rendered by `/about` and `/contact`. No booking code reads it any more.
  This is a copy pass, not a code fix, and it needs the client.

## Local development

```bash
docker compose up -d        # Postgres 16 on localhost:5432
npm run db:migrate          # apply migrations
npm run dev                 # the app
```

`DATABASE_URL` defaults to `postgres://postgres:postgres@localhost:5432/lemon`
locally. With no `DATABASE_URL` set the app still boots: `dbConfigured()`
returns false and the persistence paths become no-ops.
