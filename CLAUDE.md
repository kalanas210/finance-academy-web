@AGENTS.md

# Lemon Learning

A paid client project. This repo started life as a polished single-tutor coaching
site and is being rebuilt, session by session, into a **multi-teacher tutoring
marketplace** for school-age students (13+) across New Zealand, Australia, Sri
Lanka and the rest of the world.

The pivot was signed off by the client on 27 August 2026 (plan v3). Everything
under "Locked decisions" below is client-approved. **Never contradict a locked
decision.** If one looks wrong, say so in your summary and build it as written.

**Second pivot, 4 September 2026 — read `BUILD-PLAYBOOK-V2.md` (project root,
sibling to this repo) before touching anything under "Gigs", "Payments",
"Lessons and recording", or the booking parts of "Chat and safety" below.**
The client replaced the live teacher/slot-picker checkout with an
admin-arranged model: a student buys a course + a number of hours with no
teacher or time chosen, an admin later assigns a teacher and time from that
teacher's declared availability, video moves from Whereby to Google Calendar/
Meet, and payment is Stripe-only plus bank transfer (PayHere and PayPal are
gone). `BUILD-PLAYBOOK-V2.md` is authoritative wherever it conflicts with this
file's S1-S7 sections; everything else in this file (auth, age gate, regions/
currency, teacher verification, chat transport, reports/audit) is unchanged.
Build runs as a second, continuing session sequence, S8 onward — S8, S9 and
S10 landed 2026-09-04 (below); S11-S12 are not built yet.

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
- **S4 created no meeting room and its receipts carried no join line.**
  Superseded by S5, which added both, but the consequence outlived it:
  `bookings.ics_sequence` must be bumped on any booking whose invitation was
  sent before the `.ics` gained a `LOCATION`, or every calendar will ignore the
  update. See the S5 section below.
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

## What S5 built, and what it constrains

- **`ensureLessonRoom` in `src/lib/lessons/room.ts` is the only code in the repo
  that creates a Whereby room**, and `src/lib/whereby.ts` is the only code that
  talks to Whereby at all. One room per `lesson_sessions` row, however many
  bookings sit on it, which is the shape S7's group seats need. Two callers:
  `fulfilPayment` after its transaction commits, and the lesson page on every
  render. The concurrency guard is a compare-and-set,
  `.where(and(eq(id), isNull(wherebyMeetingId)))`; the loser of a race deletes
  the room it just made rather than overwriting the winner's columns, because
  two rooms for one lesson is a teacher and a student sitting in separate calls.
- **Never call Whereby inside a database transaction.** Room creation is network
  IO with a ten second timeout, and the `lesson_sessions` row it belongs to can
  still be deleted by the transaction that created it. It happens after COMMIT,
  its failure is logged and swallowed (the money is already taken; throwing
  would only turn a good booking into a 500 and a provider retry), and the
  lesson page heals a missing room the next time anybody opens it. **That lazy
  heal is load bearing, not a nicety:** a replayed webhook returns
  `already_fulfilled`, which carries no `lessonSessionId` and therefore can
  never reach the post-commit hook.
- **`/lessons/<id>` is the only join address this platform issues.** No email,
  no `.ics` and no page ever carries a Whereby url. Rooms are released on
  cancellation and rebuilt on a reschedule (Whereby cannot move a meeting's
  `endDate`), so a provider url in somebody's inbox is a dead door within a
  week. `lessonPath` and `lessonUrl` in `src/lib/lessons/room.ts` are the two
  builders; both answer `""` for a null session id, and every caller reads that
  as "leave the link out" rather than emitting a `/lessons/` that goes nowhere.
- **The page decides which door each viewer gets, and an admin never gets one.**
  Teacher to `hostRoomUrl` and 60 minutes early, student to `roomUrl` and 15
  minutes early, admin to no join url at all: an adult silently entering a
  child's lesson is not a moderation feature. An admin's access to what happened
  is the recording, through the audited player.
- **A student blocked by the consent gate never has a room url computed**, let
  alone rendered. The three refusals are copied verbatim from
  `src/lib/booking/checkout.ts` so a 13-15 student reads the same sentence here
  as at checkout, and `canBook` asks for approval positively: do not simplify it
  to `!isRestricted`, because a null `consentStatus` must fail.
- **Recordings live in Whereby's store and we keep no copy.** An admin plays one
  through `/api/admin/recordings/<sessionId>`, which fetches a short-lived
  access link at the moment they press play, writes a `lesson.recording_viewed`
  audit row **before** redirecting, and never stores, caches or logs the url. A
  view that was not logged must not happen. `RECORDING_RETENTION_DAYS` in
  `src/lib/whereby.ts` is the single definition of the 30 days; `deleteAfter` is
  stamped when the room is created rather than waiting for a recording webhook
  that may never arrive.
- **The two scheduled jobs run in process, from `src/instrumentation.ts`.** This
  is a long-lived Node process on a VPS, not Vercel, so there is no platform
  cron: `node-cron` runs reminders every five minutes and the retention sweep at
  03:17 UTC. `/api/cron/reminders` and `/api/cron/retention` are the same work
  behind a `CRON_SECRET` bearer token, for the day the box runs more than one
  worker; both answer 404 when the secret is unset, and `DISABLE_CRON=1` turns
  the in-process scheduler off. **Reminders stamp before they send**, so a
  concurrent run loses the claim rather than sending twice. A lost reminder is
  the better failure.
- **Attendance is serialised by `pg_advisory_xact_lock` per session**, not by a
  unique index, and that is why S5 needed no migration at all. Joins and leaves
  arrive out of order and more than once; the lock is what stops a duplicate
  delivery and a genuine second interval interleaving into two half-written
  rows. Do not add a unique index on `(lesson_session_id, client_id)` without
  reading `src/lib/lessons/attendance.ts` first: the schema's own comment says
  one row per join interval, and a client id can legitimately repeat.
- **`isSimulatedRoom(wherebyMeetingId)` is how every surface detects the keyless
  fallback**, exactly like `payhereConfigured()`. With no `WHEREBY_API_KEY`,
  `createRoom` returns a labelled simulated room on the reserved `.invalid`
  domain, so it can never be framed or resolved. The lesson page renders a
  placeholder card, the admin list shows a muted "Simulated room" pill, and the
  `/lessons/<id>` link is still correct and still sent.
- **Every S5 audit call from a cron job, the webhook or `ensureLessonRoom`
  passes `request: "none"`.** `audit()` defaults to reading `headers()`, which
  throws outside a request scope and is swallowed by audit's own catch, so the
  row is silently lost. The one exception is the recording player route, which
  must capture the admin's ip and user agent and therefore uses the default.

Four things S5 leaves for the client:

- **Nothing ever sets `lesson_sessions.status` to `live`.** The retention sweep
  is the only writer of `completed`, derived from `ends_at` plus the 15 minute
  room grace. A live status would have to come from the attendance webhook, and
  a lesson reading "in progress" while `WHEREBY_WEBHOOK_SECRET` is missing is
  worse than no status at all.
- **`bookings.ics_sequence` must be bumped on every already-sent booking**
  before re-issuing a `.ics` that now carries a `LOCATION`. A calendar client
  treats a re-sent invitation with the same UID and the same sequence as a
  duplicate and ignores it, so existing bookings keep a calendar entry with no
  join line until somebody runs that update. New bookings and every reschedule
  are fine, because a reschedule already bumps it.
- **A keyless install treats a skipped email as sent and keeps the stamp**, for
  reminders and for the missing-recording alert. With no `RESEND_API_KEY`,
  `sendEmail` prints the body and reports success; not stamping would re-send
  the same reminder every five minutes forever. The same install also registers
  every finished lesson as "missing a recording", because a simulated room
  records nothing. Both states are visible on `/api/status`.
- **A reminder more than 30 minutes late is dropped rather than sent late.**
  `CATCH_UP_MINUTES` in `src/lib/lessons/reminders.ts`. After an outage that
  spanned a lesson's 24 hour mark, that reminder is simply not sent, which beats
  telling somebody at 09:50 about a lesson at 10:00 and calling it a day's
  notice. One constant to widen if the client would rather have it late than not
  at all.

## What S6 built, and what it constrains

- **`ensureConversation` in `src/lib/chat/access.ts` is the only code in the repo
  that inserts a `conversations` row**, and it derives the relationship itself
  rather than believing a form field. The student comes from the session and the
  teacher profile from the route; the function then finds the non-cancelled
  booking, or checks that the named custom request really belongs to that pair,
  and refuses `no_relationship` when neither holds. **A teacher can therefore
  never open a conversation**, because it takes the student from the caller and a
  teacher calling it would be opening a thread with themselves as the student.
  That is the "no cold DMs to children" rule written as code rather than as
  policy, and it is why no screen anywhere lets a teacher search for a student.
  One thread per `(student, teacher)` pair whatever opened it, serialised by
  `pg_advisory_xact_lock` rather than a unique index, the same device
  `src/lib/lessons/attendance.ts` uses.
- **A teacher who is taken down loses chat, in the same breath as the lesson
  room.** The only takedown this product has is moving an approved application to
  `rejected`, which sets `teacher_profiles.status`, clears `is_live` and
  `user.is_teacher`, and does not suspend the account, so `user.status` stays
  `active` and the consent gate waves them through. `participationFor` therefore
  carries the profile's status and `teacherTakenDown()` in
  `src/lib/chat/access.ts` is asked at all three doors: `sendMessage` refuses,
  `threadForViewer` answers null so `/api/chat/conversations/<id>` is a 404, and
  `conversationIdsForViewer` drops those threads so the stream carries nothing
  about them. The portal redirect is not the lock: **every export of a
  `"use server"` module is a network endpoint whether or not the page offering
  the button still renders**, and a replayed action id is exactly how an adult we
  have removed would otherwise reach a child.
- **A blocked message is stored and never delivered, and six things must not
  happen.** `src/lib/content-filter.ts` screens every message for phone numbers,
  email addresses and off-platform links or handles. On a hit the row is written
  with `blocked = true` and the matches in `filter_matches`, and from then on:
  the recipient never sees it (`threadForViewer` filters `blocked && !mine`), it
  sends no email (`sendMessage` skips `notifyNewMessage` entirely, so no throttle
  stamp is spent either), it moves no unread badge (the unread predicate carries
  `blocked = false`), it does not bump `last_message_at`, it emits no live event
  (`notifyMessage` is called only on the unblocked branch and is documented never
  to be called otherwise), and it never appears in a preview. Each of those has
  exactly one enforcement point and they are named in the comments. The sender is
  told; nobody else learns anything happened. **The filter under-blocks on
  purpose** and "call me on the number my mum gave you" is not caught: it is a
  speed bump against the easy case, and the report queue covers the rest.
- **The SSE stream is participant-scoped, and that is the whole security
  boundary.** `src/lib/chat/bus.ts` hands EVERY event in the process to every
  subscriber and does no filtering at all, deliberately: who may see a
  conversation is one question with one answer and it lives in
  `src/app/api/chat/stream/route.ts`, beside the session it reads. The route
  filters against `conversationIdsForViewer` and re-resolves that set every
  thirty seconds, because a conversation created after the stream opened would
  otherwise be invisible until a reload. **A stream any signed-in user can read
  is a critical defect**, so a bus that half-filtered would be a second, weaker
  copy of the rule and the weaker copy is the one that eventually gets it wrong.
- **A read marker is the newest message the reader could see, never `now()`.**
  Postgres's `now()` is TRANSACTION start and `messages.created_at` defaults to
  `now()` too, so a message whose transaction began at T0 and committed at T0+4ms
  carries `created_at = T0`. A marker stamped `now()` at T0+2ms is already past
  it, and the unread predicate (`created_at > marker`) would count that message
  as read for good: no badge, no email, nothing, for a message that had not been
  written when the reader marked the thread. `clock_timestamp()` makes it worse
  by moving the marker later still. So `markConversationRead` writes
  `max(created_at)` over the delivered messages it can actually see; a concurrent
  uncommitted insert is invisible to that snapshot and therefore stays unread,
  which is the whole point.
- **Two client-side conventions S6 established, both of which look like polish
  and are not.** React commits a real `form.reset()` when a `<form action>`
  settles, INCLUDING when the action refused. For a controlled `<input>` that is
  harmless because React also writes the value attribute; for a controlled
  `<select>` it is not, and the choice silently reverts to the first option. That
  is why `Select` in `src/components/booking/fields.tsx` re-asserts a controlled
  value after every commit, and why every form that can be refused holds its
  fields in state: the refusal a student meets most often is the content filter,
  and its message asks them to edit text an uncontrolled form has just deleted.
  And `Notice` takes an optional `role`: a box that APPEARS after a submit must
  be announced, `alert` where believing it worked would be wrong (a soft-blocked
  message is the only place on this platform where a message is accepted and not
  delivered) and `status` for a confirmation. `FormNotice` in
  `src/components/auth/auth-card.tsx` wrote that rule down first.
- **Pass the transaction to every `notify*` call.** Postgres holds a NOTIFY until
  COMMIT and discards it on rollback, which is the entire correctness argument:
  called with the `tx` that wrote the row, a subscriber can never be told about a
  message that has not committed or one that never will. Called with the pooled
  handle, both become possible. Every helper in `src/lib/chat/notify.ts` takes
  `DbOrTx` and never reaches for `requireDb()`, precisely so forgetting is a
  missing argument rather than a race that shows up once a month.
- **The chat LISTEN bridge has no `DISABLE_` flag and must never grow one.** It
  starts from `src/instrumentation.ts` beside the cron scheduler and is guarded
  the opposite way. Several processes each running a cron job is a race, which is
  what `DISABLE_CRON` exists for; several processes each holding a listener is
  the entire reason LISTEN/NOTIFY was chosen, because it is what lets a stream on
  worker B see a message written by worker A. There is also no `/api/cron/` twin
  for it, for the same reason. `startChatBridge()` does not await the connect, so
  it cannot delay boot, and `subscribeChat` still starts the listener lazily if
  the database was not up at boot. Every reconnect broadcasts a `resync`, because
  LISTEN/NOTIFY has no replay and a three second blip would otherwise drop a
  message silently.
- **`fulfilPayment` is still the only writer of a booking, a lesson session, a
  ledger entry or a payment.** S6 added an ORCHESTRATOR, not a fifth writer:
  `fulfilOfferPayment` in `src/lib/booking/offer-fulfil.ts` calls it once per
  session of an accepted plan, so every booking still gets its own transaction
  with the payments insert first, its own amount check against a frozen hold, and
  S5's post-commit room hook. Two things make it safe and neither is optional.
  Each call gets a DERIVED `providerPaymentId` of `` `${providerPaymentId}:${reference}` ``,
  deterministic so a replayed webhook recomputes the same N ids and comes back
  `already_fulfilled` N times; reusing the raw provider id would return
  `already_fulfilled` for calls 2..N and silently create exactly one booking out
  of five. And the capture is compared BEFORE anything is created against
  **`offers.total_minor`, never against the sum of the holds that are still
  there.** That distinction is load bearing: a hold whose slot lapsed and was
  taken over is rewritten in place and leaves the group, so summing what survives
  would turn a fully paid five session plan into an `amount_mismatch` and book
  nothing at all, throwing away the four sessions still legitimately the
  student's. A capture that genuinely does not match the plan's own total still
  refuses everything, through `fulfilPayment` once so it lands in the existing
  refund queue rather than being discarded.
  **Two consequences worth knowing before reconciling a statement.** One real
  charge is now N `payments` rows whose amounts sum to it:
  `select * from payments where status = 'paid' and booking_id is null` still
  works unchanged, reconciling one Stripe charge means matching a
  `providerPaymentId` prefix, and `payments.order_id` holds the per-booking
  reference. And a session whose hold was taken over has no reference left to
  write a `payments` row against, so it never reaches that refund queue at all;
  it is counted as `missing` on the result, shouted about in the log, and named
  in the `offer.accepted` audit row, which is the only record it happened.
- **`booking_holds.offer_id` is the only new column S6 added, and it is load
  bearing.** A provider echoes back exactly one reference; an accepted five
  session plan is five holds and five references. This foreign key is what gets a
  payment handler from the one to the other N-1. It deliberately is not a
  provider custom field: PayHere's `md5sig` covers only `merchant_id`,
  `order_id`, `payhere_amount`, `payhere_currency`, `status_code` and the secret,
  so such a field is unsigned, and letting an unsigned value choose which
  bookings to create would be a hole. `MAX_LIVE_HOLDS_PER_STUDENT` now counts
  CHECKOUTS rather than rows, grouping by `offer_id ?? id`, because one accepted
  offer is one act of reserving a calendar however many sessions it carries; the
  real guard on a huge plan is `MAX_OFFER_SESSIONS = 12` in
  `src/lib/chat/offers.ts`. **`takeHold`'s reuse branch still leaves `offer_id`
  and the amount alone**, exactly as it leaves the currency and the provider
  alone, because rewriting them would repoint an in-flight PaymentIntent at a
  different figure. **Both checkouts therefore refuse the crossed case before any
  money moves and neither tries to repair the row**: `startOfferCheckout` refuses
  when a reused hold is not one of its own sessions, and `startCheckout` refuses
  when the row it got back carries an `offer_id` at all. Without that second
  half, an ordinary single-lesson checkout on one of a plan's instants would
  charge the plan's per-session share and then be routed down the plan path by
  the webhook, and on a keyless install the simulated confirm would book the
  whole plan for the price of one lesson.
- **An offer becomes `accepted` in the payment handler, never on the accept
  click.** Accepting reserves N slots and starts one provider intent; a student
  who walks away leaves holds that lapse in fifteen minutes and an offer that is
  still `sent`, which is correct, because nothing was bought. Only one offer per
  conversation may be `sent`, and sending a new one withdraws the previous one in
  the same transaction. **Money that moved wins over a state something else set
  while it was moving**, and that takes two halves. `withdrawOffer`,
  `declineOffer` and the expiry sweep all refuse (or skip) an offer with a live
  `booking_holds` row against it, so a teacher cannot take a plan back from under
  a student on a card form. And `markOfferAccepted` is guarded on "not already
  accepted" rather than on "still sent", because `claimHold` deliberately still
  honours a hold that lapsed and was never taken over: a student finishing a slow
  bank redirect twenty minutes later must not end up with the lessons booked, in
  both calendars, under a card in the thread that reads "Expired". **Currency is frozen and never converted**: an offer is
  priced from `custom_requests.budget_currency`, which is stamped from the
  student's active region even when they give no budget amount, and a student who
  has since moved region is refused by name rather than given an exchange rate
  this codebase deliberately does not have. `offerCurrencyFor` and
  `offerComposerContext` are the single definitions; the teacher thread page
  reads them rather than deriving a second answer.
- **Reports are stamped, audited, and never advanced by a machine.** The HDCA
  states in `src/lib/reports.ts` run `received` -> `author_notified` ->
  `awaiting_response` -> `takedown` / `kept` / `dismissed`, every transition
  checked against `REPORT_TRANSITIONS` on the server, and written to `audit_log`
  with the admin's own ip. The UPDATE is guarded on the state that was READ and
  **its result is inspected**, which is the only reason the guard is worth
  anything: two admins deciding at once produce one transition and the loser is
  refused, rather than falling through to take the content down, email a child
  and write an audit row for a decision nobody made. Every side effect of a
  transition sits inside that conditional. **A terminal state is terminal**: a
  safeguarding record that can be walked backwards is not a record. There is no
  cron sweep and nothing takes content down at hour 48; a deadline passing makes
  the report shout and a person decides. A takedown of a message reuses
  `blocked = true` wholesale rather than inventing a second kind of hidden, and
  emits the one event that makes a thread shorter (`removed`), so a message an
  admin has just taken down leaves an already-open tab instead of sitting there.
- **`fileReport` resolves `target_user_id` itself** from the message's sender,
  the lesson's teacher or the profile's user, so a crafted request cannot hang a
  report on somebody who had nothing to do with it, and it re-checks that the
  reporter could actually see the thing they are reporting. It deduplicates on
  (reporter, target, still-open), so a double click files once. A suspended
  account may still file a report.
- **An admin may read every conversation and may write in none.** `sendMessage`
  refuses an admin `not_a_participant`, and `markConversationRead` is a silent
  no-op for one: reading is not participating and must not move a marker a court
  might later ask about. `adminConversation` passes a sentinel observer rather
  than the real admin id, because `participationFor` tests roles in order of
  closeness and an admin who is also the student in a thread would otherwise read
  as that participant and have the other side's held-back messages hidden from
  the oversight screen. Every admin opening a conversation writes a
  `conversation.viewed` audit row, and `/privacy` says so on a public page, so
  that promise has to stay true **on every path that serves an admin a thread,
  not only the oversight page**. `auditConversationView` in
  `src/lib/chat/admin-queries.ts` is that one write, and it has two callers:
  `/admin/conversations/<id>`, and `GET /api/chat/conversations/<id>`, which
  hands `getCurrentUser()` straight to `threadForViewer` and therefore returns a
  complete thread with every held-back body in it to any admin who asks. That is
  a plain GET with no page in front of it. The two participant PAGES send an
  admin to the oversight screen instead of rendering the student's or teacher's
  copy at them, so a `conversation.viewed` row is the only way an admin sees a
  thread they are not in.
- **New audit actions:** `offer.sent`, `offer.withdrawn`, `offer.declined`,
  `offer.expired`, `offer.accepted`, `report.received`, `report.author_notified`,
  `report.author_responded`, `report.takedown`, `report.kept`,
  `report.dismissed`, `conversation.viewed`. Everything an admin or a reporter
  does keeps the default request scope so their ip lands on the row; the two
  paths with no request scope of ours, the offer expiry sweep and
  `fulfilOfferPayment`, pass `request: "none"`, because `audit()` reads
  `headers()` by default and swallows the throw, so the default silently costs
  the row. S5 learned this and every such path now says it out loud.

Four things S6 leaves for the client:

- **`/privacy` is a stopgap and says so on its own face.** It carries only the
  two disclosures this build actually makes: administrators can read
  conversations and every open is logged, and messages are screened for contact
  details and off-platform links with blocked ones visible to admins. It invents
  no retention periods, no lawful bases, no sub-processor list and no rights
  language, because policy documents are a lawyer item. It needs replacing before
  launch, and replacing rather than extending. It also now states publicly that
  lessons are recorded and kept 30 days, which is true of S5 as built, so
  `RECORDING_RETENTION_DAYS` and that page have to change together.
- **Nobody is watching `/admin/reports` yet.** The 48 hour notify promise is a
  promise about a human and the queue emails nobody when a report arrives. The
  client has to decide who opens it and how often before the first one lands.
  Wiring an alert to `ADMIN_ALERT_EMAIL` is small if they would rather be pushed
  than pull.
- **A teacher can only send a plan on a thread that carries a custom request.**
  `canOffer` is `view.customRequest !== null`, not `source === "custom_request"`.
  The two look the same and are not: `source` records what FIRST opened the
  thread and is never rewritten, so a student who booked a lesson and later asked
  for a custom plan has a conversation reading `source = "booking"` with a real
  request attached, which is the ordinary sequence for any returning student.
  Reading `source` left that teacher looking at the whole brief with no way to
  answer it. Everything underneath already supports a plan on a plain booking
  thread too (`offerCurrencyFor` falls back to the newest booking's currency), so
  opening it up further is one condition, but that is a product decision rather
  than a code one.
- **Nothing rate limits how many reports one account can file**, and nothing
  bounds how many conversations a student can open. Both are bounded in practice
  by needing a booking or a custom request first, and `fileReport` refuses a
  duplicate while the previous one is open. If either becomes a problem it is a
  counter, not a redesign.

## What S7 built, and the state of the whole build

S7 was the closer: group classes, payouts, PayPal, an admin round-out, a QA
pass, and this document's own deployment runbook. It was built as four
parallel slices (groups, payouts, PayPal, admin/QA) against a contract one
agent wrote up front, then assembled by an integrator who patched the one
shared file the contract deliberately left untouched by any builder. What
follows is what that whole session constrains, written after assembly and
verification, not from the contract's plan alone.

- **`booking_holds_slot_uidx` is now partial, and every one-to-one row's
  behaviour is provably unchanged.** The double-booking guard S4 built stays a
  unique index, not a row lock, for one-to-one lessons: `exclusive boolean not
  null default true` on `booking_holds`, and the index now reads
  `UNIQUE (teacher_profile_id, starts_at) WHERE exclusive = true`. Every hold
  before S7 defaults to `exclusive = true`, so the index covers the exact same
  rows it always did (verified against the live dev database before and after
  migrating: identical row counts on `booking_holds`, `teacher_profiles` and
  `ledger_entries`). A group **seat** hold is taken with `exclusive: false`,
  which lifts it out of that index entirely and onto a second one,
  `UNIQUE (teacher_profile_id, starts_at, student_id) WHERE exclusive = false`,
  which stops the same student holding two seats of one occurrence but cannot
  by itself cap an occurrence at its seat capacity, because a unique index can
  only express "at most one", never "at most N". Do not add a third meaning to
  `exclusive` or a second column that also implies exclusivity; every reader of
  `booking_holds` (`busyIntervals`, `takeHold`, `fulfilPayment`) now has to
  agree on this one flag.
- **Seat capacity is a `SELECT ... FOR UPDATE` on `lesson_sessions` inside
  `fulfilPayment`, not a second unique index.** A group occurrence's
  `lesson_sessions` row is created up front, when the teacher schedules it
  (`scheduleGroupOccurrence` in `src/lib/booking/groups.ts`), **before any seat
  is sold**. That is what lets the capacity check be a plain row lock on a row
  that already exists, rather than an advisory lock keyed on a value that might
  not correspond to anything yet: lock the occurrence, count non-cancelled
  `bookings` against `gigs.seat_capacity`, and refuse `occurrence_full` before
  the row lock releases if the count has already reached capacity. Two webhook
  deliveries for two different seats of the same class therefore serialise on
  that one `SELECT`, which is the entire correctness argument and the reason
  this is provably safe under concurrent purchases rather than merely unlikely
  to fail: Postgres, not application code, is what makes the second delivery
  wait and then count a total that already includes the first.
- **`fulfilPayment` gained one branch, not a fifth writer.** A hold whose
  `lesson_session_id` is set (a group seat) reuses that pre-existing session
  under lock instead of inserting a fresh one; every other hold inserts a
  session exactly as it always has. **The one line in the whole patch that is
  easy to get backwards:** the replay branch that deletes an orphaned session
  when a webhook repeats (`bookings.reference` already exists) must delete the
  freshly-inserted session on a one-to-one replay, and **must never delete a
  group seat's session**, because that session is a pre-existing occurrence
  other students' bookings already depend on — deleting it would take down the
  Whereby room under every other seat sold on that class. The guard is
  `if (!hold.lessonSessionId) { delete ... }`, and it is the single most
  important line S7 added to this function.
- **A scheduled-but-unsold group occurrence is invisible to `busyIntervals`,
  and one line in `startCheckout` closes the gap.** A class with no seats sold
  yet has no `booking_holds` row, so the one-to-one availability engine cannot
  see it is there. `scheduleGroupOccurrence` checks both `busyIntervals` and a
  new `teacherHasGroupOccurrenceConflict` (`src/lib/booking/groups.ts`) before
  letting a teacher schedule a class, and `startCheckout` runs the same
  occurrence check, in the other direction, right after it finds a free slot
  and before it takes a hold — otherwise a one-to-one booking could still land
  on the same instant as an empty group class. Both checks are courtesy-level
  (a few seconds can make either stale, the same tolerance `slotsForGig`
  already lives with), and the row-locked count inside `fulfilPayment` is what
  is actually authoritative. Do not remove either check thinking the other one
  covers it; they run in opposite directions and neither implies the other.
- **`src/lib/payouts.ts` computes the 7-day dispute window from
  `bookings.starts_at`, and `fulfilPayment`'s existing `DISPUTE_WINDOW_MS`
  (still 24 hours) is deliberately untouched.** `ledger_entries.available_at`
  is stamped from that 24-hour constant and a refund's compensating row never
  stamps it at all, so a payout query trusting that column would use the wrong
  cutoff for every row and silently drop every refund from its arithmetic.
  `PAYOUT_DISPUTE_WINDOW_MS` in `payouts.ts` is the one place the 7 days lives;
  do not "fix" the fulfilment constant to 7 days thinking it helps this file,
  it has no reader that cares either way.
- **A payout batch excludes `simulated` and `manual` providers by construction,
  in three separate places that all have to agree:** `eligibleLedgerRows`
  (what a batch may claim), `ledgerTotalsForTeacher` (a teacher's own "you have
  earned" figure), and `revenueByCurrency` deliberately does **not** exclude
  them, because that panel answers "what has this platform sold", not "what is
  owed", and hiding a demo booking from it would be a second, quieter wrong
  number. `hasPayoutDetails(profile, currency)` in the same file is the one
  definition of "enough to pay this teacher" — LKR needs branch and SWIFT/BIC
  on top of name, bank and account number; everything else needs the three.
  Do not write a second definition anywhere a payout screen renders a
  teacher's readiness.
- **`teacher_profiles` carries eight new payout columns, all nullable, and
  `payout_notes` never reaches a teacher's own browser**, the same relationship
  `admin_notes` already has to `review_note`. `profileForUser` already selects
  a named column list rather than `select *`, so it excludes all eight by
  construction; nobody needed to touch it for this, and nobody should widen it
  to `select *` later without re-checking that fact.
- **Bans and suspensions did not exist before S7.** The schema columns
  (`suspended_at`, `suspended_reason`) and the read-side gate (`isSuspended()`)
  had been sitting unused since S1; nothing anywhere set `user.status =
  'suspended'`. `src/lib/user-actions.ts` is now that write, minimally:
  `suspendUserAction` refuses an admin target, self-suspension, and a missing
  reason; `reactivateUserAction` restores to `restricted` rather than `active`
  when `consentStatus === 'pending'`, so lifting a suspension can never
  accidentally wave through a 13-15 account whose parent has still never
  approved the consent link. Both are audited (`user.suspended`,
  `user.reactivated`). This is the one genuine audit-coverage gap the S7 scout
  found; every other action CLAUDE.md's admin panel section promises
  (approvals, recording views, refunds, payout-batch-paid) was already writing
  its row correctly and needed no change.
- **PayPal is a second way to pay the SAME hold Stripe's PaymentIntent is
  created for, never a fifth checkout surface.** `paypalAvailableFor(region)`
  in `src/lib/paypal.ts` is the one render-gating rule every surface calls —
  it refuses `lk` before it even checks configuration, and it is checked again
  server-side in `/api/paypal/create` as defence in depth beyond a button
  simply not rendering. With either env var unset, checkout looks and behaves
  exactly as it did before PayPal existed: confirmed by tracing the unset path
  by hand, not merely by inspection. Its capture route
  (`/api/paypal/capture`), not its webhook, is the primary path — a buyer's
  approval calls it directly — and the webhook is a safety net for the gap
  between "PayPal confirms the capture" and "this server finishes writing it".
  Both call the same `fulfilPayment` every other provider uses, with the same
  derived idempotency the offer-checkout path already established: nothing
  about PayPal is a parallel writer.
- **Refuse-vs-refund is decided per provider, not by one rule, because the
  providers do not offer the same choice.** Stripe and PayPal both capture
  automatically in the same call that reports success, so there is no
  "refuse before the money moves" available for either: an `occurrence_full`
  rejection triggers a synchronous, idempotency-keyed refund in the webhook
  handler (Stripe) or the capture route and its webhook (PayPal). PayHere has
  no refund API in this codebase at all, so its `occurrence_full` rejection
  joins the same standing manual queue every other PayHere rejection already
  does. Simulated and manual never move real money, so the question does not
  apply to them; their rejection simply never creates a booking. **PayPal's
  `PAYMENT.CAPTURE.REFUNDED` webhook event is handled and calls the same
  `recordRefund` Stripe's `charge.refunded` handler does** — this was a real
  gap found during assembly, not in the original plan: without it, a PayPal
  refund (automatic or, later, manual) never updated this platform's own
  `payments` row, so the refund queue
  (`select * from payments where status = 'paid' and booking_id is null`)
  would keep listing a payment already refunded.
- **The production deployment is real infrastructure now, not only a
  paragraph.** `next.config.ts` sets `output: "standalone"`; a three-stage
  `Dockerfile` builds a small, non-root production image from it; and
  `docker-compose.yml` — the SAME file local development already uses — grew
  `app`, `caddy` and `migrate` services, every one of them behind a Compose
  profile so a developer's plain `docker compose up -d` still means exactly
  what it always meant. **`migrate` exists as its own service, building only
  as far as the `builder` stage, because `app`'s pruned production image does
  not carry `drizzle-kit` or `tsx`** — both are devDependencies nothing at
  runtime imports, so Next's tracing correctly leaves them out of the
  standalone bundle, and `docker compose run --rm app npm run db:migrate`
  fails with `drizzle-kit: not found` if anyone tries it. All of this was
  built and actually run, not only written: the image builds, the container
  boots and answers `/api/status` with a real database connection over the
  compose network, and the `migrate` service applied (as a no-op, since
  already current) the live migration history against the real dev database.
  See `LAUNCH.md` for the full runbook.

Four things S7 leaves for the client:

- **`/privacy` is still the S6 stopgap, and there is no `/terms` at all.**
  Both need a lawyer's actual policy text before this goes live to real,
  mostly-underage users. `LAUNCH.md` names this as a go-live checklist item
  rather than inventing policy language here.
- **AUD and USD payouts use the same plain bank-transfer CSV format as NZD**,
  because the client has not named a separate route for either yet and
  inventing a third format nobody asked for would be a guess dressed up as a
  decision. `buildBankTransferCsv` in `src/lib/payouts.ts` is the one place
  this would change.
- **A live Whereby plan needs cloud recording confirmed enabled before
  go-live**, or every finished lesson raises a "no recording" alert from day
  one. This is a plan setting on Whereby's own dashboard, not a code change.
- **Seeded mock teachers are still on `/teachers` until an admin deletes
  them.** `LAUNCH.md` section 5 is the reminder and the exact steps; nothing
  automatic removes them, on purpose, so launch content stays up for exactly
  as long as someone deliberately wants it to.

## What the closing QA and fix pass changed

S7's four parallel slices were assembled and verified once already, but a
second, adversarial pass over the diff plus a real browser sweep found five
things worth a permanent note, because they were the kind of gap that only
shows up when a group class is actually booked to capacity rather than read
about in the code.

- **Cancelling or rescheduling one seat of a group class no longer cancels the
  class, or tears down the room, out from under the other seat-holders.**
  This was the review's most serious finding, and it was real: a stale S4-era
  comment in `cancelBookingAction` (`src/lib/booking-actions.ts`) had been
  flagging exactly this since before groups existed, and S7 never came back to
  it. Both actions now lock the shared `lesson_sessions` row
  (`SELECT ... FOR UPDATE`, the same lock-then-count shape `fulfilPayment`
  uses to sell seats) and count the OTHER live bookings on it before doing
  anything destructive. Cancelling only ends the session and releases the room
  when this was the last live seat; otherwise only this booking and its own
  seat hold are touched. Rescheduling refuses outright with a named reason
  ("shared class") whenever another confirmed seat exists, checked once as a
  courtesy before the grid is even built and once more, under lock, before
  `moveHold` is called - both reads happen before any write, so a refusal
  here costs nothing to roll back. Verified live: booking two seats, cancelling
  one, and confirming the survivor's lesson page still read "Scheduled" with
  an intact room; then confirming a reschedule attempt on the surviving seat
  was refused by name rather than silently moving the class.
- **A public, unauthenticated request to `/teachers/[slug]` was loading every
  teacher's bank details into the request.** `publicProfile` in
  `src/lib/teacher-queries.ts` did a bare `.select()` against
  `teacher_profiles`, which after S7 added eight payout columns meant an
  anonymous page load already had them in memory even though nothing in the
  template rendered them yet. It now selects a named, public-safe column list,
  the same discipline `profileForUser` already holds itself to on the same
  table.
- **A student whose group class filled up mid-payment saw a one-to-one
  "someone took that time" message**, and depending on the hold's exact state
  when the poll landed could instead see the checkout read "pending" forever
  or "expired" with a promise of a confirmation that will never come, because
  the terminal rejections `fulfilPayment` already had before S7 (amount
  mismatch, a vanished gig) reset the hold's status rather than deleting it,
  and the status endpoint had no way to tell "still deciding" apart from
  "decided, and it was no". `GET /api/checkout/[reference]/status` now checks
  for an orphaned `payments` row (money moved, `booking_id` still null) ahead
  of every hold-status branch, and reports it as "taken" - broadened to name
  a full seat as well as a taken instant - regardless of what the hold itself
  says. This fixes the ambiguity for every terminal rejection that resets a
  hold rather than deleting it, not only the group case.
- **The entire group-booking student journey S7 built was unreachable from
  the site's own navigation.** `GigCard` (`src/components/teachers/gig-card.tsx`),
  the call-to-action on every teacher's public profile, still carried an S4-era
  line - `bookable = gig.type === "one_on_one" && gig.status === "live"` - and
  a comment explicitly deferring group booking to "a later session". S7 built
  `GroupCheckoutFlow`, the occurrence picker, the seats-remaining count and the
  full-and-disabled state behind `/checkout/[gigId]`, and never noticed the
  front door to it had not been opened: every group gig showed a static "Group
  booking opens soon" pill forever, scheduled occurrences or not. Found only by
  actually clicking through a teacher's profile as a student. Fixed by letting
  any live gig through regardless of type; `GroupCheckoutFlow` already handles
  "nothing scheduled yet" and "full" on its own. Verified live end to end
  afterwards: two students booked the two seats of a scheduled class through
  the public profile page, a third was refused server-side even calling the
  API directly with the button's `disabled` attribute bypassed, and both the
  teacher's lesson page and the admin session detail page listed both seats.
- **Two stale comments were corrected** (`bookableGig` in
  `src/lib/teacher-queries.ts`, and the "`.s7-contract.md`" reference in
  `src/lib/booking/group-checkout.ts`, a scratch file the integrator deleted
  at the end of the session) so a future reader is not sent looking for
  something that no longer exists or no longer true.

None of this touched the migration, the partial unique indexes, the
simulated/manual payout exclusion, or the row-locked capacity count itself -
every one of those was re-read and re-traced, not modified, because the task
was to close gaps around them, not to relitigate a design that was already
correct.

## What S8 built, and what it constrains

S8 opens the second pivot (`BUILD-PLAYBOOK-V2.md`). Branch
`s8-schema-subjects-pricing`, off `main`. Scope: the schema for the whole
pivot, plus the first piece of admin-owned pricing — nothing about checkout,
Whereby, PayHere/PayPal, or the live teacher/slot picker changed yet, on
purpose. Built as three sequential slices in the same working tree (schema,
then the Subjects & pricing screen, then teacher_subjects + gig-authoring
removal) against a contract one agent wrote up front from the live repo, then
checked by three independent adversarial reviewers reading the actual `git
diff`, not the builders' self-reports.

- **`gig-card.tsx`, the `gigs` table, and everything under `src/app/checkout/`
  are deliberately untouched, even though `BUILD-PLAYBOOK-V2.md`'s own S8
  bullet list names some of them for removal.** That document's session split
  has S9 replacing checkout before anything that feeds it is removed; doing
  the removal a session early would have taken the live checkout flow, the
  home page's package section, and `/teachers/[slug]`'s booking CTA down
  with it. S8's real, safe scope is narrower than its own planning doc's S8
  bullet: only the places a teacher or admin **sets** a gig's price
  (`gig-editor.tsx`, `/admin/guardrails`) are gone; every place gigs are
  **read** for booking is untouched until S9.
- **All seven S8-onward tables exist now** (`subjectCategories`, `courses`,
  `teacherSubjects`, `orders`, `orderSessions`, `bankTransferSlips`,
  `googleCalendarConnections` in `src/lib/db/schema.ts`), even though this
  session's UI only reads/writes the first three. `orders`, `orderSessions`,
  `bankTransferSlips` and `googleCalendarConnections` are empty and have no
  reader or writer anywhere in the codebase yet — S9 through S12 build
  against them. Migrations: `drizzle/0006_third_randall.sql` (drops
  `price_guardrails` only) then `0007_unknown_spencer_smythe.sql` (the seven
  tables + `orderPaymentMethodEnum`/`orderStatusEnum`/`slipReviewStatusEnum`/
  `orderSessionStatusEnum`). `subjectCategories` is this schema's first
  self-referencing table (`parentId` needs the `AnyPgColumn` return-type
  annotation Drizzle requires to break the circular reference — copy that
  pattern, not a plain `uuid().references(() => subjectCategories.id)`, if a
  later table also self-references).
- **`price_guardrails` is dropped; nothing else is, yet.** Its only two
  readers (`guardrails()` in `teacher-queries.ts`, `saveGuardrailsAction` in
  `teacher-actions.ts`) are removed in this same session, so nothing is left
  pointing at it. `gigs`, `booking_holds`, `bookings`, `lesson_sessions`,
  `lesson_session_participants`, `custom_requests` and `offers` are all still
  live and still read by live code; `BUILD-PLAYBOOK-V2.md` §2.3 has the
  session each one actually drops in.
- **`subjects-actions.ts`/`subjects-queries.ts` and
  `teacher-subjects-actions.ts`/`teacher-subjects-queries.ts` are new files,
  not additions to `teacher-actions.ts`/`teacher-queries.ts`.** Deliberate,
  from the build contract: those two existing files stay reserved for
  teacher-application/profile/gig concerns, so two builders working the same
  session never had to touch the same file. Every new write path (category
  save, course save, subject assign/remove) calls `requireAdmin("/admin")` as
  its literal first line, validates every incoming id with `isUuid` from
  `teacher-queries.ts` before it reaches a query, and wraps every
  insert/update/delete in a `try/catch` that turns a constraint violation
  into a field error instead of an uncaught 500 - the same discipline
  `teacher-actions.ts` already held itself to.
- **A course's price is a flat per-hour rate** (`price_lkr`/`price_nzd`/
  `price_aud`/`price_usd` on `courses`, same shape gigs' price columns always
  had, same `money()` regex validation copied from `teacher-actions.ts`).
  Total charged is `price_<ccy> * hoursPurchased`, not built yet since nothing
  reads these columns until S9's checkout. This is `BUILD-PLAYBOOK-V2.md`'s
  OQ11 default, not a client confirmation - flagged there, not re-litigated
  here.
- **`teacher_subjects` is admin-only, with no teacher-facing view or approval
  workflow** (`BUILD-PLAYBOOK-V2.md` OQ4's default). A teacher cannot see or
  request their own subject list in S8; the only UI is the new panel on
  `/admin/teachers/[id]`, between "Documents" and "History". Assign is
  `onConflictDoNothing` on `(teacherProfileId, courseId)` so a repeat add is a
  silent no-op; remove is scoped by both `teacherSubjectId` and
  `teacherProfileId` together, defence in depth against a tampered form
  pointing one teacher's remove button at another teacher's row.
- **`/teacher/gigs` (the root listing page) is deleted outright, its
  teacher-portal nav link removed with it; `/teacher/gigs/[gigId]/occurrences`
  is untouched and now unreachable from any UI link.** The occurrences route
  belongs to group-class scheduling, out of scope until S11 removes group
  classes entirely (`BUILD-PLAYBOOK-V2.md` §4.6) - it was deliberately left
  as dead-but-present rather than deleted early, since deleting it was never
  in this session's contract and doing so would have been undocumented scope
  creep in the other direction.
- **`/admin/subjects` replaces `/admin/guardrails` in the nav at the same
  list position**, `admin-nav.tsx`'s `LINKS` array edited in place (icon
  `SlidersHorizontal` kept, label and href changed). No other entry moved.

Two things this session found and fixed that were not in its own build
contract, caught by the adversarial pass rather than assumed clean:
`assignTeacherSubjectAction`/`removeTeacherSubjectAction` and three spots in
`subjects-actions.ts` originally trusted a hidden-field id without validating
it as a UUID first, which a malformed id (edited in devtools) would have
turned into an uncaught 500 instead of a graceful no-op or field error - both
fixed before commit, verified by rereading the diff, not by trusting the fix
report.

Independently re-verified by me, not only self-reported: `npm run typecheck`,
`npm run lint` (0 errors, the same 10 pre-existing warnings in untouched
home/marketing files) and `npm run build` all clean from a shell I ran myself;
`git diff main` confirms `gig-card.tsx`, `src/app/checkout/**`,
`group-actions.ts` and the occurrences route carry zero changes; the live dev
database has all seven new tables and no `price_guardrails`; and a full
manual pass through the built UI (a fresh admin account promoted directly in
Postgres, since no seeded admin password exists) created a real category
tree (CIMA -> CIMA Level 1), a real course with distinct LKR/NZD/AUD/USD
prices, and a real `teacher_subjects` assignment against a seeded teacher,
each confirmed against the live database afterward and then cleaned up.

Nothing for the client to decide yet - S8 is pure foundation. The first real
product decisions from `BUILD-PLAYBOOK-V2.md`'s open-questions list (OQ1-OQ12)
start mattering from S9 onward.

## What S9 built, and what it constrains

The real student booking flow: `/courses` rebuilt (subject/hours/comment,
Stripe-only), `orders`, and the removal of the old teacher/slot-picker
checkout wherever it was safe to. Same branch, same three-lens-review-then-
fix discipline as S8.

- **The playbook's own S9 removal list was substantially unsafe as written,
  and the build contract caught this by tracing every call site rather than
  copying the list.** `gigs` is **not** dropped this session (deferred to
  S12): `fulfilPayment` still joins it and is still called by PayHere,
  PayPal and the simulate route, none of which are removed until S12.
  `checkout/[gigId]/page.tsx` is **gutted, not deleted**: it still renders
  `GroupCheckoutFlow` for a group gig (removed S11, not S9). `booking/
  checkout.ts` is **gutted, not deleted**: `group-checkout.ts` and
  `chat/offer-checkout.ts` still import `offeredSlot`/`planFor`/`providerFor`/
  `simulatedReason`/`splitName`/`toCheckoutProvider` from it. `availability-
  queries.ts`'s `slotsForGig`, `booking/slots.ts` in full, `api/gigs/[gigId]/
  availability`, `api/checkout/[reference]/status`, `api/checkout/[reference]/
  simulate`, and `checkout/confirmed/[reference]/page.tsx` are **all
  untouched** - each still has a live reader among group checkout, offer
  checkout, or (for `booking/slots.ts`) the teacher's own permanent
  availability editor, which has nothing to do with this pivot at all.
  `src/components/teachers/gig-card.tsx` got one small additive fix (its
  one-to-one "Book a time" href), the one change this session made outside
  its own new files to something otherwise on the untouched list - without
  it, a live teacher-profile page would have grown a dead link the moment
  this session shipped.
- **`payments.order_row_id`** (uuid, FK to `orders.id`, indexed as
  `payments_order_row_idx`) is additive, sitting beside the existing
  `booking_id` FK. `payments.order_id` (a pre-existing **text** column
  holding the `LL-` reference, unrelated to either FK) is untouched - the new
  FK needed a different name precisely to avoid colliding with it.
- **`fulfilOrderPayment` (`src/lib/booking/order-fulfil.ts`) is the order
  analog of `fulfilPayment`, not a branch bolted onto it.** Its whole job is
  "mark this order's payment row paid, flip `orders.status` to `paid`" - no
  slot, no lesson session, no Whereby room, no ledger entry yet (that starts
  in S11, once an `order_session` actually exists to attach one to). The one
  piece kept verbatim from `fulfilPayment` is the idempotency shape: the
  `payments` insert with `.onConflictDoNothing` on `(provider,
  provider_payment_id)` runs first, inside a transaction, so a replayed
  webhook is a no-op.
- **The Stripe webhook tells an order-shaped payment apart from a gig/group/
  offer one by `intent.metadata.kind === "order"`**, checked before the
  pre-existing `offerHoldsFor`/`fulfilPayment` branching, which is otherwise
  byte-for-byte unchanged below it.
- **`startOrderCheckout` (`src/lib/booking/order-checkout.ts`) never trusts
  the browser for price, currency or region.** It re-reads the course row,
  re-validates hours (1-50, half-hour steps - `MAX_HOURS`/`MIN_HOURS`/
  `HOURS_STEP`, BUILD-PLAYBOOK-V2.md's OQ11 default, not client-confirmed),
  and derives the region server-side from `getRegion()`, the same way
  `startCheckout` freezes it onto a hold. An `orders` row is inserted
  BEFORE the Stripe PaymentIntent is created, so a webhook landing before
  the HTTP response returns still has a row to find by reference.
- **`/courses` is deliberately public, not gated behind `requireUser()`.**
  It is still every top-of-funnel CTA's destination site-wide (nav, hero,
  every regional landing, the CTA band) and still listed in `sitemap.ts` as
  crawlable - the same class of page as `/teachers`, not `/checkout/
  [gigId]`. Only `POST /api/orders/intent` requires a signed-in student,
  independently of anything the page renders; an anonymous visitor can
  browse the whole catalogue and see prices, and submitting without an
  account gets back an inline "please sign in, nothing is lost" message
  rather than a redirect. **Do not add `requireUser()` to this page** - an
  earlier pass during this same session did exactly that and it was caught
  and reverted before commit, because it would have taken the entire
  catalogue out of the sitemap's own stated crawlable set and put a login
  wall in front of every homepage CTA.
- **The category tree is fetched once, whole, server-side, and handed to a
  client component that does the cascading selection in memory** - no
  `GET /api/courses/categories?parent=` round trip. `src/lib/courses-
  queries.ts` (`activeCategoryTree`/`activeCoursesForCategory`) is
  deliberately separate from S8's admin-only `subjects-queries.ts`, which
  returns inactive rows and is documented as admin-only; the public path
  filters to `isActive: true` at every level.
- **I found and fixed a real gap none of the three review lenses caught:
  the new order-checkout path had no simulated-mode fallback.** As built,
  `startOrderCheckout` refused outright ("Card payments are not finished
  being set up here") whenever Stripe was unconfigured, instead of
  degrading into the labelled simulated mode CLAUDE.md's stack-wide rule
  and the client's own "build every session against the keyless/simulated
  paths first" decision both require - the same fallback `providerFor`/
  `planFor` already give the gig/group/offer flows. Since this dev
  environment has no real Stripe keys, this would have made it impossible
  to create a real paid order (and therefore to test S11/S12) without either
  wiring live Stripe test keys early or hand-writing rows into Postgres
  every time. Fixed after S9's own review/fix pass had already completed,
  found during my own independent verification, not the workflow's:
  - `fulfilOrderPayment` now takes `provider: "stripe" | "simulated"` as a
    parameter (it no longer hardcodes `"stripe"`), so a simulated order's
    `payments` row is honestly marked and therefore correctly excluded from
    a future payout query the same way a simulated `bookings` payment
    always has been.
  - `startOrderCheckout` returns `{ ok: true, reference, provider:
    "simulated" }` (no Stripe intent created) when `stripeConfigured()` or
    the publishable key is missing, instead of refusing.
  - New route `POST /api/orders/[reference]/simulate` - the order analog of
    `/api/checkout/[reference]/simulate` for the one case that route was
    never built to cover (an order has no `booking_holds` row to read a
    frozen provider off, since nothing is held before payment in this
    flow). Re-checks `stripeConfigured()` itself before confirming, exactly
    like the old route re-checks `providerFor`, so a key added between the
    intent call and this click cannot be silently skipped.
  - `course-order-form.tsx` calls this new route directly (skipping
    `<StripePayment>` entirely) when `/api/orders/intent` answers
    `provider: "simulated"`, shows a labelled "running in simulated mode,
    no money moves" notice while it does, then routes to `/account/orders/
    <reference>`.
  - The order detail page now reads `payments.provider` honestly
    (`PAYMENT_METHOD_LABEL`) instead of hardcoding "Card, via Stripe", with
    an explicit note on a simulated row that no money moved.
  - Verified live, end to end, after the fix: an anonymous visitor sees the
    public catalogue; a signed-in student picks CIMA -> CIMA Level 1 ->
    Accounting, 4 hours, sees "US$64" recalculate live; submitting runs the
    simulated path to a real `orders` row (`status: paid`) and a real
    `payments` row (`provider: simulated`, correctly linked via
    `order_row_id`); the order detail page shows both honestly. Cleaned up
    after.

Independently re-verified by me: `npm run typecheck`/`lint`/`build` all
clean from a fresh shell (8 pre-existing warnings, down from S8's 10 since
`packages-preview.tsx`'s two carried none of their own); every file on the
standing non-goals list (`fulfil.ts`, `payhere.ts`, `paypal.ts`, their
routes, `offer-checkout.ts`, `holds.ts`, `availability-queries.ts`,
`booking/slots.ts`) confirmed at zero diff against the prior commit; the
live database confirms `gigs` still has its rows and `payments.order_row_id`
exists with its FK and index.

## What S10 built, and what it constrains

Bank-transfer slip upload plus the admin approval queue. Purely additive, one
sequential pass, same branch as S8/S9. Nothing from S8/S9's own scope was
touched beyond the four small additive edits named below.

- **The one schema gap the build contract found by reading `schema.ts`
  directly was real: `bank_transfer_slips_order_idx` was a plain index, not
  the unique one the upsert-by-`order_id` pattern needs.** Fixed with a
  one-line schema change (`index` → `uniqueIndex`,
  `bank_transfer_slips_order_uidx`) plus migration
  `drizzle/0009_flaky_unicorn.sql`, applied to the live database and
  confirmed there (`\d bank_transfer_slips` shows the UNIQUE constraint).
  Zero-risk: the table had no reader or writer anywhere before this session.
- **No `payments` row is ever written for a bank-transfer order**, at
  submission or at admin approval. `orders.status` alone is the payment
  record for this path (`pending_slip_review` → `paid` or `slip_rejected`).
  `order-fulfil.ts` and `order-checkout.ts` are untouched, at zero diff:
  `src/lib/booking/bank-transfer-order.ts` duplicates rather than imports
  `order-checkout.ts`'s private `validHours`, reference-mint-with-retry and
  price computation, a deliberate ~30-line duplication in exchange for a
  provably unchanged Stripe path. Only `MIN_HOURS`/`MAX_HOURS`/`HOURS_STEP`
  are imported, since those are already public exports.
- **Re-upload is built now, not deferred.** BUILD-PLAYBOOK-V2.md's OQ6-slip
  flagged "can the student re-upload" as undecided, but its own schema note
  already committed to the buildable default: yes, restricted to orders
  currently `slip_rejected`, upserted against the new unique index, no new
  order and no refund logic (none is possible - no money ever moved through
  the platform for a bank transfer).
- **`decideSlipAction` (`src/lib/bank-transfer-actions.ts`) holds the same
  guarded-update-then-inspect-the-result discipline `reports.ts`'s
  transitions do.** The `bank_transfer_slips` UPDATE is scoped to
  `review_status = 'pending'`; zero rows back means someone else already
  decided it, and nothing else runs. A rejection requires a note, an
  approval does not, matching `decideApplicationAction`'s own reasoning.
- **New audit actions:** `order.slip_approved`, `order.slip_rejected`.
- **`src/app/api/orders/bank-transfer/route.ts` and
  `src/app/api/bank-transfer-slips/[id]/route.ts` mirror
  `api/teacher/documents/route.ts` and its `[id]` viewer byte-for-byte** -
  same Route-Handler-not-Server-Action reasoning (a slip photo routinely
  exceeds a Server Action's 1MB body cap), same `checkUpload`/`put`/`open`/
  `remove` calls into `storage.ts` (entirely unchanged), same
  `Content-Disposition`/CSP-sandbox/`Cache-Control`/`Vary: Cookie` header
  set, same 404-not-403 discipline so the viewer route never confirms which
  slip ids exist.
- **The one real gap this session found in its own draft, on
  re-verification: `course-order-form.tsx`'s payment-method choice was
  wired into state (`paymentMethod`/`setPaymentMethod`) and checked inside
  `onSubmit`, but no radio control and no `<BankTransferPayment>` mount ever
  reached the JSX.** The whole bank-transfer path was unreachable from the
  student-facing UI even though every server-side piece behind it worked.
  Fixed: a two-option radio fieldset (Card / Bank transfer, default Card,
  the same `has-[:checked]` card styling `DecisionForm`/`ReportDecisionForm`
  already use) now sits below the price, and choosing Bank transfer swaps
  the submit button for `<BankTransferPayment mode="new" courseId hours
  comment>`, which posts straight to `/api/orders/bank-transfer` and never
  calls `/api/orders/intent` or `startOrderCheckout` at all. Verified with a
  fresh `npm run typecheck`, `npm run lint` (0 errors, the same 8
  pre-existing warnings in untouched home/marketing files) and `npm run
  build`, all clean, after the fix.
- **`admin-nav.tsx` gained one entry** (`Bank transfers`, `Landmark` icon,
  `/admin/payments/transfers`), placed beside Payouts and before Accounts -
  the other money-adjacent operational screen, the same reasoning the
  existing comment above `LINKS` gives for Payouts' own position. This was
  the other piece the contract called for that had not actually landed yet
  when this session picked the work back up.
- **`order-queries.ts`'s `orderByReference` calls `latestSlipForOrder` only
  when `paymentMethod === "bank_transfer"`**, so a Stripe order's detail page
  spends no extra query finding out it has no slip. `OrderDetail` gained one
  field (`slip: BankTransferSlip | null`); nothing else in the function's
  existing behaviour changed.
- **The account order-detail page's existing Payment panel gained a new
  branch, not a rewrite.** `order.paymentMethod === "bank_transfer"` renders
  the slip's review status as a `Pill`, its rejection note when rejected,
  and mounts `<BankTransferPayment mode="reupload">` only while
  `order.status === "slip_rejected"`; the Stripe/simulated rendering stayed
  exactly as S9 left it.

Files created: `src/lib/booking/bank-transfer-order.ts`,
`src/lib/bank-transfer-queries.ts`, `src/lib/bank-transfer-actions.ts`,
`src/app/api/orders/bank-transfer/route.ts`,
`src/app/api/bank-transfer-slips/[id]/route.ts`,
`src/components/checkout/bank-transfer-payment.tsx`,
`src/components/admin/slip-decision-form.tsx`,
`src/app/admin/payments/transfers/page.tsx`,
`src/app/admin/payments/transfers/[id]/page.tsx`,
`drizzle/0009_flaky_unicorn.sql`. Files edited: `src/lib/db/schema.ts` (the
unique index), `src/lib/order-queries.ts`, `src/app/account/orders/
[reference]/page.tsx`, `src/components/checkout/course-order-form.tsx`,
`src/components/admin/admin-nav.tsx`.

Nothing for the client to decide from this session - the one open question
BUILD-PLAYBOOK-V2.md raised (OQ6-slip) was already answered by its own
schema note, as above.

I independently re-verified this session live in the browser end to end, not
just via typecheck/lint/build: a fresh student uploaded a slip against a new
bank-transfer order, an admin viewed it through the authed serve route
(headers confirmed), approved it (order flipped to `paid`, confirmed live in
Postgres), and a second order was rejected with a required note, then
successfully re-uploaded against the SAME order (confirmed via `bank_transfer_
slips` staying at one row, `review_status` resetting to `pending`, the old
file's row replaced in place) - the full happy path and the full reject-then-
retry path both work exactly as designed. All test data and the two uploaded
files were cleaned up afterward.

**One pre-existing papercut found during that live testing, not an S10
regression:** `SlipDecisionForm` is a faithful, deliberate copy of the
existing `DecisionForm`/`ReportDecisionForm` pattern (uncontrolled radio
group, uncontrolled `TextArea`) - and that existing pattern has a real, minor
UX gotcha, inherited rather than introduced: selecting "Reject" and clicking
Save with no note yet typed triggers the server's field-validation refusal,
and the refusal's `form.reset()` (the same mechanism CLAUDE.md's S6 section
already documents for controlled `<select>`s) clears the just-made radio
selection along with the empty note field. The admin then has to re-select
"Reject" AND retype the note together in one attempt rather than just adding
the note to what was already selected. Confirmed this is not S10-specific by
reading `decision-form.tsx` (S3): identical uncontrolled structure, same
exposure. Not fixed here - fixing it well means touching all three decision
forms for consistency, which is outside a single "purely additive" session's
scope. Worth a small follow-up session if it becomes an actual annoyance in
practice; low severity, since a native "please select one" prompt makes the
lost selection obvious rather than silently wrong.

## What S11 built, and what it constrains

The actual scheduling capability: an admin's teacher-availability calendar,
the "assign a teacher and a time" action against a paid order's purchased
hours, ledger entries retimed to fire at scheduling rather than at checkout,
and the real held/booked/completed/available ring on all three surfaces.
Same branch.

- **`bookings` and `booking_holds` are NOT dropped this session, matching the
  now-established pattern from S8/S9.** Traced precisely, not assumed: the
  live `checkout/[gigId]/page.tsx` still renders `GroupCheckoutFlow` for a
  group gig; `group-checkout.ts`/`chat/offer-checkout.ts` still route real
  Stripe/PayPal/PayHere payments into `fulfilPayment`, the only writer of
  `bookings`/`lesson_sessions`; `booking/holds.ts` has 12 live importers
  including both of those; `conversations.bookingId` is still written by
  `ensureConversation` for every group booking's chat thread; the account/
  teacher bookings pages are still the only UI for a still-sellable group
  class. All of it - `booking-actions.ts`, `booking-queries.ts`,
  `booking/holds.ts`, `booking/policy.ts`, `booking/api-types.ts`, the
  account/teacher bookings pages, every group-class file - defers to S12
  alongside `gigs`. **S11 ended up almost entirely additive**, exactly as
  expected once this pattern repeated a third time.
- **Schema is purely additive**: `ledger_entries` gains a nullable
  `order_session_id` FK (+ index); `conversations` gains nullable `orderId`/
  `orderSessionId` FKs and an `"order"` value on its source enum, added
  **inert** - nothing writes it this session, since wiring an actual
  order-sourced conversation thread was explicitly out of scope. Three chat
  files (`chat/access.ts`, `chat/admin-queries.ts`, `chat/queries.ts`)
  needed their `source` type widened to `"booking" | "custom_request" |
  "order"` purely so the read side typechecks against the wider enum -
  zero behavioural change. `fulfil.ts`'s `DISPUTE_WINDOW_MS` constant was
  exported (was `const`, now `export const`) so the new ledger module
  imports the existing 24-hour figure rather than redefining it - the only
  touch to that otherwise-untouched file.
- **`createLedgerEntryForOrderSession`** (`src/lib/ledger/order-session-
  ledger.ts`) is the order-session analog of what `fulfilPayment` used to do
  at checkout time: one ledger row per scheduled session, gross/commission/
  net pro-rated from the order's total via the existing `splitCommission`,
  with the **remainder rule applied to all three figures independently**
  (not gross alone) on whichever session is last to complete an order's
  purchased hours, so the sum across an order's sessions always reconciles
  exactly to the order's own total and its 20/80 split. Cancelling a
  `booked` session writes a compensating `refund`-type row with all three
  figures negated, the original `booking` row untouched - verified live:
  scheduling 4 hours in one session wrote gross/commission/net of
  6400/1280/5120 exactly, cancelling it wrote -6400/-1280/-5120 exactly, and
  the order's hours ring correctly returned to 4 available.
- **`payouts.ts` needed a real fix, not just a "no change needed" note**:
  `eligibleLedgerRows`/`ledgerRowsForTeacher` originally joined only through
  `bookings` to find a row's currency/teacher context, which would have
  silently excluded every order-session-sourced ledger row from a payout
  batch. Fixed to `LEFT JOIN` both `bookings` and `order_sessions` so a
  payout batch actually pays out order-sourced earnings too - confirmed
  byte-identical for existing booking-sourced rows.
- **The adversarial review caught a genuine concurrency bug, not a
  theoretical one**: the admin scheduler's overlap check ran as a plain,
  unlocked `SELECT` *before* the write transaction opened, and the new
  `order_sessions_teacher_starts_uidx` partial unique index only rejects an
  identical `starts_at`, never an overlapping range - so two admins
  scheduling the same teacher for overlapping-but-different-start-time
  windows could both read "free" and both commit, double-booking the
  teacher with no error to either admin. Fixed with two `pg_advisory_xact_
  lock` calls (the same idiom `chat/access.ts` and `lessons/attendance.ts`
  already use), acquired teacher-then-order inside the transaction, around
  the re-validation and insert - the same reasoning CLAUDE.md's own S7
  section gives for moving group-seat capacity off a unique index and onto
  a row lock ("a unique index can only express 'at most one', never" a
  richer constraint), applied here for the first time to `order_sessions`.
  This also closed a second, narrower issue the same lock naturally fixes:
  the ledger's "is this the last session" sum could otherwise be evaluated
  by two concurrent transactions before either committed.
- **The teacher's own view (`/teacher/orders`, `/teacher/orders/
  [reference]`) shows the full order-level ring**, not narrowed to their own
  sessions, per BUILD-PLAYBOOK-V2.md section 5.4's explicit requirement that
  student, teacher and admin all see the same breakdown - `orderDetailForTeacher`
  gates access with a real ownership check (a session on this order must
  belong to this teacher) but then returns the unfiltered order aggregate.
  `HoursRing` (`src/components/orders/`) is one shared presentation
  component, reused unmodified by the admin, student and teacher surfaces.
- **Google Calendar/Meet integration is genuinely absent from this
  session**, confirmed by grep: `order_sessions.googleEventId`/
  `googleMeetLink` are set and stay null. That is S12.

Independently re-verified by me, live, not just via typecheck/lint/build
(which are clean: 0 errors, same 8 pre-existing warnings): created a real
4-hour paid order (simulated Stripe), seeded a teacher's weekly availability
and a `teacher_subjects` link, scheduled the full 4 hours as one session
through the actual admin UI (teacher picker correctly filtered to qualified
teachers only, calendar correctly built from `availabilityFor`), confirmed
the ledger row's exact numbers and the notification-sent timestamps in
Postgres, cancelled the session through the UI and confirmed the compensating
ledger row and the hours ring flipping back to "4 available" on both the
admin and the student's own order page. `bookings`/`booking_holds`/`gigs`
row counts confirmed unchanged (6/3/18) before and after. All test data
cleaned up after.

## What S12 built, and the state of the whole pivot

The closing session. Google Calendar/Meet integration, then the full removal
of everything deferred across S8-S11: Whereby, PayHere, PayPal, custom
offers, group classes, and the old gig-checkout scaffolding, ending in the
actual `DROP TABLE` migration for the seven tables kept alive this entire
pivot specifically because something still depended on them. 131 files
changed, net -24,808 lines. Same branch, `pivot-v2-admin-booking`.

- **The plan's own six-slice order was wrong in position 3, traced and
  fixed before any code was touched.** Every file PayHere/PayPal removal was
  told to delete (`payhere.ts`, `paypal.ts`, both types, both payment
  components) had a live importer in `booking/checkout.ts`,
  `group-checkout.ts`, or `offer-checkout.ts` - none of which are gone until
  slices 4/5/6. Deleting them at position 3 would have 500'd a still-live,
  still-real-money `GroupCheckoutFlow`/`OfferCheckoutFlow` purchase mid-
  checkout, worse than a compile error. Resequenced to
  `1 (Calendar) -> 2 (Whereby) -> 4 (Offers) -> 5 (Groups) -> [3 + 6 combined]`,
  folding PayHere/PayPal's actual removal into the closing slice alongside
  `booking/checkout.ts` and `booking-actions.ts`, its real last callers.
- **Three FK columns pointing at dropped tables were not named anywhere in
  BUILD-PLAYBOOK-V2.md or found by any earlier session**: `reports.
  lessonSessionId`, `payments.bookingId`, `ledgerEntries.bookingId`. Unlike
  `conversations.bookingId`/`customRequestId` (fully dropped, per §2.2),
  these three are **permanent financial/safeguarding records** - the FK
  *constraint* was dropped (via `CASCADE` in the migration) but the column
  itself was kept as a plain, non-referencing `uuid`, preserving which
  historical booking a payment/ledger row/report was originally about
  without Postgres enforcing a reference to a table that no longer exists.
- **`chat/access.ts`'s `ensureConversation` derived its entire "does a
  relationship exist" rule from `bookings`/`custom_requests`** - the single
  most consequential thing found this session, since leaving it would have
  permanently broken new-conversation creation the moment those tables
  dropped. Re-pointed at `order_sessions`: a conversation now opens against
  the newest non-cancelled session for a (student, teacher) pair.
- **A real regression was caught by the adversarial review, not by any
  build slice's own report: after all six slices, nothing anywhere in the
  UI could open a new conversation.** `MessageTeacherButton`/
  `openConversationAction` were correctly rebuilt against the new
  `order_sessions` rule but never mounted anywhere - their only home,
  `account/bookings/[reference]/page.tsx`, was deleted in the same session
  that rebuilt them. Fixed: mounted on `account/orders/[reference]/page.tsx`,
  gated on the order's newest non-cancelled session existing (never on the
  teacher's side - `chat/access.ts`'s own rule is that a teacher can never
  initiate a conversation). Verified live: a real message sent from a
  student's order page to their assigned teacher, delivered and displayed.
- **Google Calendar/Meet** (`src/lib/calendar/google.ts`, `src/lib/crypto/
  secrets.ts`): single-admin OAuth connection (not a service account,
  matching client decision A), CSRF-protected via a random state cookie,
  tokens encrypted at rest with AES-256-GCM keyed by
  `GOOGLE_TOKEN_ENCRYPTION_KEY` (never plaintext, never falls back to
  plaintext if the key is missing - it simply doesn't store). Wired into
  `admin-scheduling-actions.ts` post-commit (never inside the scheduling
  transaction, matching `ensureLessonRoom`'s own established rule): a
  `booked` session gets a real Calendar event + Meet link when Google is
  connected, and silently stays `google_event_id: null` when it is not -
  verified live, scheduling a session with no Google credentials configured
  produced no error and a null event id, exactly as designed. The admin
  settings screen (`/admin/settings/google`) shows a plain "set these three
  env vars" message rather than a broken button when unconfigured.
- **The content filter's Google Meet detection was updated** per
  BUILD-PLAYBOOK-V2.md §6.4, since Meet is now the platform's own sanctioned
  tool rather than an evasion signal.
- **Removed entirely, each once every other slice's own removal made it
  safe**: Whereby (`whereby.ts`, all of `lessons/*`, `/lessons/[id]`,
  `/admin/sessions`, both crons); PayHere and PayPal (both libs, all
  routes/components, the `/api/status` flags); custom offers (`chat/
  offers.ts`, `offer-fulfil.ts`, `offer-checkout.ts`, the offer composer/
  card UI, the offer-expiry cron, the chat-file trims); group classes
  (`group-actions.ts`, `booking/groups.ts`, `group-checkout.ts`, the
  occurrences UI); and finally `checkout/[gigId]/page.tsx`, `booking/
  checkout.ts`, `booking/holds.ts`, `booking-actions.ts`, `booking-
  queries.ts`, the account/teacher bookings pages, `booking/api-types.ts`,
  `fulfilPayment` itself, and `gig-card.tsx`. `payouts.ts` needed a real fix
  here too: `eligibleLedgerRows`/`ledgerRowsForTeacher` joined only through
  `bookings`, which would have silently excluded every order-sourced ledger
  row - now joins through `order_sessions` too.
- **The final migration** (`drizzle/0011_chubby_meltdown.sql`) drops `gigs`,
  `bookings`, `booking_holds`, `lesson_sessions`,
  `lesson_session_participants`, `custom_requests`, `offers`, and 8
  associated enums, plus `conversations.bookingId`/`customRequestId`.
  Verified directly against the live database (not taken on any report's
  word): 24 tables remain, all seven target tables and all eight enums are
  gone, `pg_constraint` scanned in full across all 43 remaining FKs with
  zero referencing a dropped table, and the three plain-column FKs (above)
  confirmed present with no constraint.
- **Stale project documentation was found and fixed, not just code**:
  `.env.example`, `README.md` and `INTEGRATION.md` all still described
  Whereby/PayHere/PayPal as live and had no Google Calendar section;
  rewritten. Three now-dead npm dependencies removed (`googleapis` - the
  integration is hand-rolled `fetch`, not that library; `@paypal/
  react-paypal-js`; `node-cron`). `src/lib/cron-auth.ts`, orphaned once both
  crons that used it were deleted, was found independently and deleted too.
  `LAUNCH.md` was deliberately left alone - it's the client's own tracked
  "go-live pass," a separate, dedicated session, not this one's job.

Independently re-verified by me, live, not just via typecheck/lint/build
(clean: 0 errors, same 8 pre-existing warnings, full build with the exact
expected route table - no `/checkout`, no `/lessons`, no `/admin/sessions`,
no `/api/payhere`, no `/api/paypal`, no `/teacher/gigs`, no `/api/cron`):
browsed the public site anonymously (home, teacher directory, a teacher
profile - the old gig-card "Book a time" button is correctly replaced by an
honest "an admin arranges the teacher and time" card pointing at `/courses`);
bought a real course as a fresh student (simulated Stripe); scheduled it as
admin through the real UI (Google Calendar fields stayed correctly null with
no credentials configured); signed back in as the student and used the
restored "Message [teacher]" button to open a real conversation and send a
real message, confirmed delivered. Queried the live database directly for
every claim above rather than trusting any builder's or reviewer's report.
All test data cleaned up after.

## The pivot (S8-S12) is DONE

Every session in `BUILD-PLAYBOOK-V2.md`'s plan has landed: S8 (schema pivot,
subjects & pricing), S9 (student booking flow, Stripe-only checkout), S10
(bank transfer + admin approval), S11 (admin scheduling, ledger retiming,
hours tracking), S12 (Google Calendar/Meet, final removal sweep). The
architecture described at the top of this file (buy hours -> admin assigns
teacher and time -> Google Meet, Stripe + bank transfer only) is now what the
code actually does, live tested end to end, not just planned.

Still on branch `pivot-v2-admin-booking`, not merged to `main`, not pushed.
Remaining before this can replace the live site: merge/push this branch;
real Google OAuth credentials and consent-screen verification; a real Stripe
test charge in LKR to resolve OQ12 (Stripe's Sri-Lanka card support was
never actually confirmed, only assumed - bank transfer is the fallback
either way); the pre-existing stale marketing copy that still speaks to one
tutor in places (`site.tutor`, the CTA band's "Book a discovery session");
`LAUNCH.md`'s own go-live pass (now doubly overdue - it still describes the
Whereby/PayHere/PayPal-era deploy); and a decision on whether any of the
open questions OQ1-OQ11 need the client's explicit sign-off before this goes
live, versus shipping on the stated defaults.

## What S13 built, and what it constrains

A separate admin panel. Not a section of the site with a flag in front of it: a
second application, with its own identity table, its own Better Auth instance,
its own session cookie, its own root layout and its own front door. An
administrator password cannot sign anybody in to the public site, and a student
or teacher session cannot open the panel, and neither of those is a check
somebody can forget to write - each instance looks a token up in a table the
other one never reads. Same branch, `pivot-v2-admin-booking`.

The ask was one sentence from the client: a separate dashboard, admin only, and
admin credentials must not work on the main site. What made it a session rather
than an afternoon is that `user.is_admin` had reached into eleven foreign keys
and two of them could not be re-pointed at all.

- **`admin_users` / `admin_sessions` / `admin_accounts` / `admin_verifications`
  are a second, complete set of the Better Auth four**, mapped in
  `src/lib/admin-auth.ts` by remapping the adapter's `schema` keys (which must
  stay `user`/`session`/`account`/`verification` - the SQL table names come from
  the `pgTable()` calls, so the plural names are free). That table mapping is
  half of the isolation. The other half is `advanced.cookiePrefix`, and it is
  **not optional**: better-auth's own JSDoc claims the prefix defaults to
  `appName` and the code is `options.advanced?.cookiePrefix || "better-auth"`,
  so two instances left alone would both write `better-auth.session_token` at
  path `/` and the last sign-in would silently end the other session. Both
  prefixes live in `src/lib/auth-cookies.ts`, which is deliberately a plain
  module with no `server-only`, no database and no better-auth import, because
  `src/proxy.ts` reads it on every matched request. **Never add a cookie prefix
  to the PUBLIC instance** - it has never had one, and adding it would sign out
  every student and teacher at once.
- **No HTTP route handler is mounted for the admin instance.** `basePath` is set
  to `/api/admin-auth` so the instance's own URL building is coherent, and
  nothing serves it: the path answers 404. The public instance mounts a handler
  because the site header asks it for a session over HTTP; nothing in the panel
  does. Mounting one anyway would publish sign-in, forget-password and
  update-user against administrator accounts to the open internet in exchange for
  nothing, and better-auth's own rate limiter is per-process and in memory.
  Sign-in and sign-out are Server Actions calling `adminAuth.api.*` in process,
  which is what `nextCookies()` exists for. `emailAndPassword.disableSignUp` is
  on as well, so there is no request anywhere that can mint an administrator.
- **`requireAdmin` is in `src/lib/admin-session.ts` now, and the one in
  `src/lib/session.ts` is gone with a comment in its place saying why.** The old
  one was `requireUser()` plus `user.isAdmin`, which meant the whole panel hung
  off a boolean on a public account. A helper in that module reads the PUBLIC
  session, so an admin gate written there is the door this session closed. The
  new one also refuses a session whose `admin_users.status` is not `active`,
  which is belt to the braces of disabling deleting the sessions - a session
  issued a moment before an account was turned off must not survive on its own
  expiry.
- **The app moved into route groups, and that was forced rather than chosen.**
  App Router allows two root layouts only when the app root itself has no
  `layout.tsx` and no `page.tsx`, so the public tree is now `src/app/(site)/`
  and the panel is `src/app/(admin)/`, with `globals.css`, `icon.svg`,
  `robots.ts`, `sitemap.ts` and `api/` left at the true root where both groups
  inherit them. Route groups are URL-transparent: `/about` is still `/about` and
  `/admin/teachers` is still `/admin/teachers`, which is why **not one of the 33
  `revalidatePath("/admin/...")` calls needed touching**, and why the Google
  OAuth redirect URI registered in Google Cloud Console is still correct. The
  visible cost is that moving between the two groups is a full page load; they
  are two applications wearing one design system, so that is the honest
  behaviour.
- **The panel's root layout renders no SiteHeader, and that is a security
  decision as much as a visual one.** `SiteHeader` is a client component that
  fetches `/api/auth/get-session` on every navigation and polls
  `/api/chat/unread`, both against the PUBLIC instance. Rendering it inside the
  panel would have an administrator's screen asking the student session endpoint
  who they are and painting a public avatar over an admin page. The `/admin`
  entry in its `SIGNED_IN_PREFIXES` array is gone for the same reason. The old
  `pt-[96px] lg:pt-[116px]` offsets on the admin pages existed only to clear that
  fixed header and went with it.
- **`/admin/login` sits in its own route group beside the gate, not behind it.**
  `(admin)/admin/(auth)/login` and `(admin)/admin/(panel)/*` - the grouping does
  not appear in the URL and exists only to say which pages are behind the gate
  and which one is the door. `src/proxy.ts` lets that one path through by name,
  branches on the prefix for everything else, and bounces an admin to
  `/admin/login` rather than to `/login`, which is a page that by design refuses
  their credentials. Before this it checked one cookie name for both prefixes,
  which meant an ordinary student's cookie satisfied the proxy for `/admin`.
- **Nine foreign keys were re-pointed and two could not be.**
  `teacher_profiles.verified_by`, three `reviewed_by` columns,
  `reports.handled_by`, `payout_batches.paid_by`, `order_sessions.created_by`
  and `.cancelled_by`, and `google_calendar_connections.connected_by` now
  reference `admin_users.id`. `audit_log.actor_id` and
  `teacher_application_events.actor_id` are POLYMORPHIC in practice - one
  nullable column holding an administrator's id, a student's or teacher's id, or
  nothing at all when a webhook wrote the row - so their foreign keys were
  dropped and an `actor_kind` discriminator added beside them. This is the single
  most consequential thing in the session and it is not visible from the column
  names: re-pointing either one would have orphaned every non-admin row, and
  leaving either pointed at `user` would have made every new admin write raise a
  foreign-key violation. `reports.handled_by` would have failed loudly inside a
  transaction; `audit_log` would have failed SILENTLY, because `audit()` catches
  and only logs - and `/privacy` promises on a public page that every admin
  opening a conversation is recorded.
- **`AuditInput.actorId` became `actor: { kind, id } | null`, and the type noise
  is the point.** A default would have been worse than the churn: an admin
  decision filed as a student action is a wrong answer to the only question that
  table exists to answer. Every one of the ~30 call sites was read and decided
  individually. New actions: `admin.signed_in`, `admin.signed_out`,
  `admin.created`, `admin.disabled`, `admin.enabled`, `admin.password_changed`.
- **`drizzle/0013_damp_selene.sql` carries hand-written data statements, which no
  migration in this repo had done before.** Structure and data could not be
  separated here: the nine re-pointed keys would reject every historical row
  unless the administrators they name already existed in `admin_users`, and
  `actor_kind` could only be worked out while `user.is_admin` still said who was
  an administrator. Splitting it into "generate, then remember to run a script"
  would have made a half-applied deploy the default outcome. So the file adopts
  every pre-S13 administrator into `admin_users` **keeping their id string
  exactly**, which is what lets every historical `verified_by` / `handled_by` /
  `actor_id` row stay valid without a single UPDATE touching it, and then
  backfills the discriminator. Applied against the live dev database it adopted
  3 administrators and stamped 11 `admin` / 34 `user` rows on `audit_log` and
  4 / 5 on `teacher_application_events`, matching what was predicted from
  `is_admin` beforehand. **No password comes across**: an adopted administrator
  has no `admin_accounts` row at all and cannot sign in until somebody runs
  `npm run admin -- password --email ...`. That is the whole point, in the
  direction nobody asks about - the public password must not open the panel
  either.
- **`user.is_admin` is kept, not dropped, and nothing reads it.** It is the only
  record of who was an administrator before the split, and it was the input to
  the backfill. It is no longer declared to Better Auth, so it is not even on the
  public session type, which is what made the compiler produce the migration
  checklist: 81 errors, each one a real call site. `src/lib/user-queries.ts` no
  longer selects it either, because a column sitting in a row type is an
  invitation to paint a badge with it. Re-adding a read of it would quietly
  recreate the door.
- **Chat oversight needed no admin identity at all, which was the one pleasant
  surprise.** Every branch in `src/lib/chat/**` turns on a boolean, never on an
  id, and `admin-queries.ts`'s sentinel observer `{ id: "", isAdmin: true }`
  deliberately matches no row anywhere - which is more true now, not less. The
  `Pick<AuthUser, "id" | "isAdmin">` signatures became `ChatViewer` / `ChatAuthor`
  in `src/lib/chat/access.ts`, and public callers pass `asViewer(user)`. The two
  `redirect("/admin/conversations/...")` branches on the participant pages are
  deleted: a public session can no longer produce the role that fired them, and
  what they enforced is now structural.
- **Two display joins had to learn the polymorphism**, and both would have failed
  quietly rather than loudly. `teacher-queries.ts`'s application timeline and
  `chat/admin-queries.ts`'s report transition history both resolved an actor id
  to `user.name` through a LEFT JOIN, so an administrator's name would simply
  have gone blank on records whose entire purpose is answering who decided and
  when. Both now join both tables. They took slightly different shapes -
  `admin-queries.ts` narrows by `actor_kind`, `teacher-queries.ts` does not - and
  the comments in each say so and point at the other, deliberately, because
  making one match the other would be a change with no defect behind it.
- **`/admin/staff` and `scripts/admin-account.ts` exist because otherwise nobody
  could get in.** Before this, an administrator was made with a hand-written
  `UPDATE "user" SET is_admin = true`, documented nowhere but this file, and
  `/admin/users` literally printed "Admin accounts are managed directly". The CLI
  is the bootstrap and the recovery path - the first administrator cannot be
  created from inside the panel, because opening the panel needs one - and the
  screen is everything after that: add a colleague (password generated
  server-side and shown once, because there is no email delivery path for an
  invite and an admin inventing one in a form field is worse), disable and
  re-enable, change your own password. Disabling deletes that administrator's
  sessions and never deletes their row; nine foreign keys point at it and the
  reason those columns exist is answering who did what. It refuses to disable the
  last active administrator, and refuses to disable you.
- **`docker-compose.yml`'s db service publishes
  `127.0.0.1:${POSTGRES_HOST_PORT:-5432}:5432` now.** Unrelated to auth, found
  because this machine runs two native PostgreSQL installs of its own on 5432 and
  5433 and the container could not bind its port. The default is the old value,
  so the VPS and a fresh clone are unchanged; a machine that needs a different
  one sets `POSTGRES_HOST_PORT` in a gitignored `.env` beside the compose file
  and makes `DATABASE_URL` agree. **The image stays `postgres:16`**: the
  `lemon-pgdata` volume was initialised by 16, and PostgreSQL refuses to start on
  a data directory written by a different major version, so bumping that line is
  a dump-and-restore rather than an edit.

**Two locked decisions are now out of date, flagged rather than rewritten**, per
this file's own rule that a locked decision must never be contradicted silently.
The `### Roles` block says "An `admin` role gates `/admin`", which is no longer
how it works - there is no admin role on a public account any more. The
`### Admin panel (/admin)` block still describes gig moderation, sessions with a
recording player and a hold toggle, all of which S12 removed, and it now also
under-describes the panel by omitting `/admin/staff` and its own sign-in. Both
need the client's word before being rewritten.

Independently re-verified by me, live, not just via typecheck/lint/build (clean:
0 errors, 5 pre-existing warnings in untouched home/marketing files, down from 8;
the built route table carries `/admin/login` and `/admin/staff` and every other
`/admin` URL unchanged): signed out, `/admin` bounced to `/admin/login?next=`;
with a live PUBLIC session belonging to `admin@lemonlearning.local` - the very
account whose `is_admin` is still true in the database - `/admin` bounced to the
same place, and that session's user object came back from
`/api/auth/get-session` with no `isAdmin` property on it at all; the
administrator password was refused by the public instance over HTTP
(`POST /api/auth/sign-in/email` -> 401 `INVALID_EMAIL_OR_PASSWORD`) and
`POST /api/admin-auth/sign-in/email` answered 404; signing in on `/admin/login`
opened the dashboard and wrote both an `admin_sessions` row expiring in eight
hours and an `admin.signed_in` audit row with `actor_kind = 'admin'`; all ten
panel pages answered 200 with their own `<h1>`; `/admin/staff` created a real
administrator (an `admin_users` row, an `admin_accounts` credential row with
`issuer = 'local:credential'`, an `admin.created` audit row, `created_by` set to
the acting admin), then disabled it, which deleted its session row and wrote
`admin.disabled`; signing out cleared `admin_sessions` and left all 22 public
sessions untouched, and `/account` still answered 200 through it; `robots.txt`
disallows `/admin` and `/account`; the account page no longer offers the
"Administrator" role tile; and every public route - `/`, `/courses`,
`/teachers`, `/about`, `/contact`, `/teach`, `/privacy`, `/nz`, `/lk`,
`/account`, `/teacher`, `/login`, `/signup`, `/robots.txt`, `/sitemap.xml` -
answered correctly after the route-group move. Re-verified again after the
compose port change: 29 tables, the three administrators and the backfilled
`actor_kind` counts all intact, and admin sign-in working on the new port. All
test data cleaned up after.

Four things S13 leaves for the client:

- **Two of the three adopted administrators have no password yet** and therefore
  cannot sign in. `/admin/staff` says so on each row, with the command. Decide
  who should actually have access before go-live and give only those accounts a
  password; the rest can simply be disabled.
- **`ADMIN_BETTER_AUTH_SECRET` is optional and currently unset**, so both
  instances share `BETTER_AUTH_SECRET`. That is safe - the cookies have different
  names and the tokens live in different tables - but a separate one is strictly
  stronger, because then a leaked public secret cannot even produce a
  well-signed admin cookie and rotating one does not sign the other out.
- **The panel is subdomain-ready but not on a subdomain.** Every URL is still
  `/admin/...`, which is what kept the Google callback and 33 revalidate paths
  working. `LAUNCH.md` carries the commented Caddy block if the client wants
  `admin.<domain>` later; note a session cookie is host-scoped, so signing in on
  one hostname is not signing in on the other.
- **The three pre-split `user.is_admin = true` values are still true**, kept as
  the historical record. Nothing reads them. If the client would rather the
  column were zeroed once the migration is safely behind them, that is one
  UPDATE, and it should happen only after nobody needs to ask who used to be an
  administrator.

## Local development

```bash
docker compose up -d        # Postgres 16 on localhost:5432
npm run db:migrate          # apply migrations
npm run dev                 # the app
```

`DATABASE_URL` defaults to `postgres://postgres:postgres@localhost:5432/lemon`
locally. With no `DATABASE_URL` set the app still boots: `dbConfigured()`
returns false and the persistence paths become no-ops.
