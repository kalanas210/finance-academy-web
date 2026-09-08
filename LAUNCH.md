# Going live

This is the checklist for the day this stops being a development instance and
starts taking real students, real teachers and real money. `INTEGRATION.md`
explains how to obtain each key and what the app does without it; this
document assumes you already have working sandbox credentials for everything
and covers what changes on top of that: every environment variable in one
place, exactly which webhooks to register and against which URL, the specific
switches that move each provider from sandbox to live, what still needs a
human decision before launch, and the OVHcloud VPS deployment itself.

Nothing here is optional in the sense of "nice to have". A skipped step in
this document is either a lesson nobody can join, a payment nobody can turn
into a booking, or a document backup that silently does not restore.

---

## 1. Every environment variable

Everything below is copied from `.env.example`'s own comments, condensed to
one line each. Read that file directly for the reasoning behind any one of
them; this table exists so a go-live review can tick every key off in one
pass rather than reading the whole file top to bottom.

| Key | Required for | Unset behaviour |
| --- | --- | --- |
| `DATABASE_URL` | Everything that persists | Marketing pages render; nothing saves, nobody signs in |
| `GEO_COUNTRY_HEADER` | Region detection | Falls back to `cf-ipcountry`, the header Cloudflare sets |
| `BETTER_AUTH_SECRET` | Sessions | **Must be set in production.** Rotating it signs everyone out |
| `ADMIN_BETTER_AUTH_SECRET` | The admin panel's own sessions (section 7.5) | Falls back to `BETTER_AUTH_SECRET`. Genuinely optional - the two instances' cookies have different names and their tokens live in different tables - but a separate one is strictly stronger, and rotating one then does not sign the other out |
| `BETTER_AUTH_URL` | Auth routes' own origin | Falls back to `http://localhost:3000` |
| `RESEND_API_KEY` | Sending real email | Emails print to the server console instead of sending |
| `EMAIL_FROM` | The From address on every email | — |
| `NEXT_PUBLIC_SITE_URL` | Absolute links inside emails | Falls back to `http://localhost:3000` |
| `STRIPE_SECRET_KEY` | Card payments (server) | Checkout runs in simulated mode |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Card payments (client) | Same as above |
| `STRIPE_WEBHOOK_SECRET` | Turning a charge into a booking | **A secret key with no webhook secret can charge a card and never create a booking.** |
| `NEXT_PUBLIC_PAYPAL_CLIENT_ID` | The PayPal button (client) | No PayPal button renders anywhere; Stripe/PayHere unaffected |
| `PAYPAL_CLIENT_SECRET` | The PayPal button (server) | Same as above |
| `PAYPAL_MODE` | Sandbox vs. live | `sandbox` |
| `PAYPAL_WEBHOOK_ID` | The capture route's safety net | The webhook route answers 400 to everything; `/api/paypal/capture` (the primary path) still works |
| `PAYHERE_MERCHANT_ID` | Sri Lankan checkout | Falls back to Stripe in LKR, or simulated if Stripe is also absent |
| `PAYHERE_MERCHANT_SECRET` | Sri Lankan checkout | Same as above |
| `PAYHERE_MODE` | Sandbox vs. live | `sandbox` |
| `WHEREBY_API_KEY` | The lesson video room | Lessons show a labelled placeholder instead of a room |
| `WHEREBY_WEBHOOK_SECRET` | Attendance and recordings | Rooms work; nothing records who joined and no recording ever attaches |
| `CRON_SECRET` | The VPS cron fallback (section 6) | The three `/api/cron/*` routes answer 404 to everyone |
| `DISABLE_CRON` | Turning the in-process scheduler off | In-process scheduler runs |
| `ADMIN_ALERT_EMAIL` | Where "no recording" alerts go | Falls back to `EMAIL_FROM` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REFRESH_TOKEN` / `GOOGLE_CALENDAR_ID` / `GOOGLE_REDIRECT_URI` | **Nothing. Not used.** | Leave blank. See `.env.example`'s own note: nothing in the app reads these any more, kept only until the client confirms the keys can be retired |

Two more, set by the deployment rather than typed by a person:

| Key | Where it is actually set |
| --- | --- |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | `docker-compose.yml`'s `db` service reads these from the shell environment. **`POSTGRES_PASSWORD` MUST be set on the VPS** — the `:-postgres` fallback exists so a fresh clone runs with one command, and it is not a real password. |
| `NODE_ENV` / `PORT` / `HOSTNAME` | Baked into the production image by the Dockerfile (`production`, `3000`, `0.0.0.0`); nothing to set by hand |

---

## 2. Webhook registrations, exact URLs and events

Four providers call back to this app. Every URL below assumes the production
domain is already live behind TLS (section 7); none of these work against a
bare IP address or a self-signed certificate, because every provider requires
HTTPS to register an endpoint at all.

| Provider | Register at | Endpoint | Subscribe to |
| --- | --- | --- | --- |
| **Stripe** | Dashboard → Developers → Webhooks → Add endpoint | `https://<domain>/api/stripe/webhook` | `payment_intent.succeeded`, `charge.refunded` |
| **PayHere** | Sandbox/live dashboard → Settings → Domains & Credentials (the notify URL is not a separate registration screen — PayHere posts to whatever `notify_url` the checkout request itself carries, which this app already sets on every checkout) | `https://<domain>/api/payhere/notify` | Nothing to subscribe; PayHere posts once per payment attempt to the URL the request supplied |
| **Whereby** | Dashboard → Webhooks → Add endpoint | `https://<domain>/api/whereby/webhook` | `room.client.joined`, `room.client.left`, `recording.started`, `recording.ready` (also accepted: `recording.finished`, `recording.available`), `recording.failed` |
| **PayPal** | developer.paypal.com → your app → Webhooks → Add Webhook | `https://<domain>/api/paypal/webhook` | `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.REFUNDED` |

Two things worth knowing that are not obvious from the table:

- **PayHere has no dashboard webhook registration at all.** Its `notify_url`
  travels as a parameter on each checkout request (`src/lib/booking/checkout.ts`
  builds it from `siteUrl()`), so the only thing that has to be right is
  `NEXT_PUBLIC_SITE_URL` pointing at the real domain before the first live
  checkout runs, not a dashboard setting.
- **PayPal's capture route, not its webhook, is the primary path.** Unlike the
  other three providers, `/api/paypal/capture` is called directly by the
  browser's button the instant a buyer approves, and it is what normally
  creates the booking; `/api/paypal/webhook` exists as a safety net for the
  gap between "PayPal confirms the capture" and "this server finishes writing
  it" (a closed tab, a crashed process). Register it anyway — an unregistered
  webhook silently leaves that gap uncovered, which looks identical to a
  working install until the day it needed to matter.
- **`PAYMENT.CAPTURE.REFUNDED` closes a real loop, not a formality.** Without
  it, a PayPal refund (the automatic one this app issues when a class fills up
  in the seconds a payment was in flight, or any future manual one) never
  updates this platform's own `payments` row, and the refund queue
  (`select * from payments where status = 'paid' and booking_id is null`)
  keeps listing a payment that has already been refunded.

---

## 3. Production switches, provider by provider

Every provider in this app reads a mode value at request time, never at build
time (confirmed directly: nothing under `src/` reads a `NEXT_PUBLIC_` value
from a client component — see `paypal.ts`'s own comment on this — so the
production image does not need secrets baked in at `docker build` time, only
supplied to the running container). Flipping a provider from sandbox to live
is an environment change and a restart, never a code change.

- **Stripe.** Toggle out of test mode in the dashboard, generate a live
  `sk_live_...` / `pk_live_...` pair, register the live webhook (section 2)
  and copy its `whsec_...`. Swap all three values. `stripeMode()` reports
  whichever pair is present; there is nothing else to flip.
- **PayHere.** Set `PAYHERE_MODE=live`, and replace `PAYHERE_MERCHANT_ID` /
  `PAYHERE_MERCHANT_SECRET` with the values from a live (not sandbox) PayHere
  business account, authorised for the real domain under Settings → Domains &
  Credentials. A live PayHere account needs the client's own business
  verification completed first; that is PayHere's process, not a setting in
  this codebase.
- **PayPal.** Switch **Apps & Credentials** from Sandbox to Live, create or
  reuse a live app, copy its live client id and secret, register the live
  webhook (section 2) for its own webhook id, and set `PAYPAL_MODE=live`. A
  PayPal Live app additionally needs the receiving business account verified
  by PayPal before it can accept real payments — if the dashboard reports the
  account as not yet eligible, that is PayPal's own queue, not this app.
  **Run the PayPal sandbox QA pass below before flipping this one**, because
  it is the newest provider in the stack and the one with the fewest hours of
  real traffic behind it.
- **Whereby.** No sandbox/live distinction the way the payment providers have
  one: the same `WHEREBY_API_KEY` that works in development is the production
  key, and cloud recording has to be enabled on the Whereby plan itself before
  go-live or every finished lesson raises a "no recording" alert
  (`ADMIN_ALERT_EMAIL`). Confirm this with the client's Whereby plan directly.
- **Resend.** Verify the sending domain (`INTEGRATION.md` Part 7) before
  `EMAIL_FROM` delivers anywhere but the account owner's own inbox — this is
  the one provider here where "the key works" and "email actually arrives" are
  genuinely two different facts to confirm separately.

### PayPal sandbox QA, as a pre-launch step, not an afterthought

Do this once, in sandbox, with the real production checkout UI, before ever
setting `PAYPAL_MODE=live`:

1. Book a one-to-one lesson in a non-Sri-Lanka region. Confirm the PayPal
   button renders beside the Stripe card form, approve with a sandbox buyer
   account, and confirm the booking appears exactly as a Stripe test payment
   would (same confirmation page, same email, same `/lessons/<id>`).
2. Book a seat of a group class the same way, and confirm the PayPal button
   renders there too — this is a newly-closed integration gap from S7's
   assembly (`src/lib/booking/group-checkout.ts` did not originally build a
   `paypal` payload), so it is worth this line item on its own.
3. Force the occurrence-full case: schedule a one-seat group class, hold the
   checkout open in two tabs, pay in one with PayPal. Confirm the second tab's
   PayPal payment is captured and then **automatically refunded**, with the
   reader told plainly that the class filled up and no charge stands.
4. Confirm `lk` never shows a PayPal button, however the region cookie is set.
5. `curl https://<domain>/api/status` and read the `paypal` block's `effect`
   string; it should describe exactly the state you just tested.

---

## 4. Policy pages

**`/privacy` exists and says on its own face that it is a stopgap.** It
discloses only the two things this build actually does — administrators can
read every conversation and every open is logged, and messages are screened
for contact details with blocked ones visible to admins — and invents no
retention periods, no lawful basis, no sub-processor list and no rights
language. **There is no `/terms` page at all.**

Both need a lawyer's actual policy text before this goes live to real
students and real (mostly minor) users, not this codebase's prose. This is
named as a client decision as far back as CLAUDE.md's S6 section and is
repeated here because a launch checklist is the place it is most likely to be
caught if it is still outstanding. Two things that must change together with
whatever policy text replaces it:

- `RECORDING_RETENTION_DAYS` in `src/lib/whereby.ts` (currently 30) and
  `/privacy`'s own claim about how long recordings are kept must always agree.
- The age-gate, parental-consent and teacher-agreement copy already collects
  consent to recording; a real privacy policy replacing the current page
  should be linked from wherever that consent is collected, not just live at
  `/privacy` with nothing pointing at it.

---

## 5. Deleting seeded mock teachers

`npm run seed:mock` creates launch content: teacher profiles that look real
enough to populate `/teachers` before actual applications come in, each one
marked `is_mock = true` and never carrying a verified badge (`/teachers`
labels them "Example profile"). **Delete every one of these before real
students can find them**, or a parent is looking at an invented person
labelled as an example, which is a strange thing to discover after signing up.

1. Sign in as an admin and open `/admin/teachers`.
2. Every seeded profile carries a muted **Seeded** pill next to its status.
3. Each one has its own **Delete** button at the bottom of its row. This
   removes the profile, its user account, and every uploaded document and
   photo file on disk (`deleteMockTeacherAction` in `src/lib/teacher-actions.ts`)
   — there is no bulk action on purpose, so deleting one is a deliberate,
   individually-audited act (`teacher.mock.deleted`), not a script run once
   and forgotten.
4. Confirm with `select count(*) from teacher_profiles where is_mock = true;`
   once the queue looks empty; the admin dashboard's own "Seeded profiles"
   tile on `/admin` reports the same count without a database client.

---

## 6. The scheduled jobs on the VPS

Three jobs run **in process** by default, started from
`src/instrumentation.ts`: lesson reminders every five minutes, custom-offer
expiry every ten minutes, and the recording-retention sweep nightly at 03:17
UTC. This works correctly for exactly one running instance of the app. It
becomes wrong the moment there are two (a second container for zero-downtime
deploys, a process manager in cluster mode): every worker starts its own
scheduler, and several schedulers running the same job is the bug `DISABLE_CRON`
exists to stop, not a scaling feature.

**The VPS-safe fallback is a system crontab hitting the same work as HTTP
routes, guarded by `CRON_SECRET`:**

```bash
# 1. Generate a secret, once:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# 2. Put it in the app's .env on every worker:
CRON_SECRET=<the value above>
DISABLE_CRON=1

# 3. crontab -e on the VPS (one machine only — these routes are not
#    idempotent-safe against two crontabs firing the same minute the way the
#    in-process scheduler's single-process nature already was):
*/5 * * * *  curl -fsS -X POST -H "Authorization: Bearer <the value above>" https://<domain>/api/cron/reminders
*/10 * * * * curl -fsS -X POST -H "Authorization: Bearer <the value above>" https://<domain>/api/cron/offers
17 3 * * *   curl -fsS -X POST -H "Authorization: Bearer <the value above>" https://<domain>/api/cron/retention
```

`cronAuthorized()` (`src/lib/cron-auth.ts`) fails closed: with `CRON_SECRET`
unset, all three routes answer 404 to everyone, which is the safe default for
a fresh clone. `DISABLE_CRON=1` does **not** touch the chat LISTEN bridge —
that one has no off switch by design (`CLAUDE.md`'s S6 section explains why:
several workers each holding a listener is what lets a message written by one
reach a browser connected to another, the exact inverse of the cron case).

A single-container VPS deployment (this document's own section 7) can
legitimately skip this section entirely and run the in-process scheduler: it
only matters the day a second `app` container joins the compose file.

---

## 7. Deploying to the OVHcloud VPS

The target is a single VPS, not a platform that unpacks the repo itself:
Docker Compose running Postgres with a named volume, the Next.js app built as
a standalone-output image, and Caddy in front of it for TLS, with Cloudflare
proxying the domain and supplying the `cf-ipcountry` header the region
detection reads. This section was built and smoke-tested as part of S7, not
only written in prose: the image builds, boots, and answers `/` and
`/api/status` with `200`.

### 7.1 What is already in the repo

- **`Dockerfile`** — a three-stage build (`deps` → `builder` → `runner`)
  producing a small, non-root, Alpine-based production image from
  `next.config.ts`'s `output: "standalone"`.
- **`.dockerignore`** — keeps `node_modules`, `.next`, `var/` (uploaded
  documents — see the warning below) and any `.env*` file out of the build
  context and the image entirely.
- **`docker-compose.yml`** — the **same file** local development already
  uses, extended with `app` and `caddy` services behind
  `profiles: ["production"]`, and a `migrate` service behind its own
  `profiles: ["migrate"]`. A developer's `docker compose up -d` still starts
  only the database, exactly as it always has; the VPS runs
  `docker compose --profile production up -d --build` to bring up the app and
  Caddy, and `docker compose --profile migrate run --rm migrate` to apply
  migrations. `migrate` is deliberately a separate profile from `production`,
  not folded into it: it builds from the same Dockerfile but stops at the
  `builder` stage (see that service's own comment for why `app`'s pruned
  runtime image cannot run `drizzle-kit` itself), and it must never start as a
  standing container the way `app` and `caddy` do — a migration is a step a
  person runs once, never something `up -d` repeats on every restart.
- **`Caddyfile`** — a template with one line to edit (the domain) before the
  first production run.

> **One known, accepted trade-off in the image, not a bug to chase before
> launch.** The build already warns that `src/lib/storage.ts`'s dynamically
> constructed file paths (for teacher documents and profile photos) defeat
> Next's static tracing, which means the standalone output includes more of
> the project than a fully traceable app's would (the whole repo, rather than
> a pruned dependency subset). The server still runs correctly either way —
> confirmed by the smoke test below — it only means a larger image than the
> theoretical minimum. Fixing the tracing itself means restructuring how
> `storage.ts` resolves a path, which is outside what S7 touches.

### 7.2 First deploy

```bash
# On the VPS, as whatever user owns the deployment:
git clone <the repo> /srv/lemon-learning
cd /srv/lemon-learning/web

# The real secrets. Copy from .env.example and fill in every value from
# section 1 above; this file is never committed and never baked into the
# image (see .dockerignore).
cp .env.example .env
nano .env   # or your editor of choice

# Caddy needs the real domain before it can request a certificate.
nano Caddyfile   # replace your-domain.example

# Build the app image and start everything: Postgres, the app, Caddy.
docker compose --profile production up -d --build

# Apply every migration. This is a deploy STEP, run once by hand, never
# something a container repeats on every boot — a crash-looping container
# must never retry a half-applied migration. Note the DIFFERENT profile and
# service: `migrate` builds from this same Dockerfile but stops at the
# `builder` stage, because `app`'s own pruned production image does not carry
# `drizzle-kit` (a devDependency nothing at runtime imports) — running this
# against `app` itself fails with `drizzle-kit: not found`. Confirmed by
# actually running it against a live database during S7, not assumed.
docker compose --profile migrate run --rm migrate

# Seed launch content (optional, and delete before real traffic — section 5).
# Same reasoning: `tsx`, which this script runs under, is a devDependency
# too, so this also runs against `migrate`, overriding its default command.
docker compose --profile migrate run --rm migrate npm run seed:mock
```

Caddy requests and renews its own TLS certificate automatically the moment it
can reach the internet on ports 80 and 443 and DNS for the domain already
resolves to this box. Nothing else needs configuring for HTTPS: no certbot
container, no renewal cron.

**If Cloudflare proxies this domain (the orange cloud, not just DNS):** it
still sets `cf-ipcountry` on every request it forwards, whether or not the hop
between Cloudflare and this box is itself HTTPS, so `GEO_COUNTRY_HEADER`'s
default needs no change. Caddy's `reverse_proxy` forwards request headers
through to the app unmodified, so nothing between Cloudflare and `getRegion()`
touches the header in between.

### 7.3 Redeploying a code change

```bash
cd /srv/lemon-learning/web
git pull
docker compose --profile production up -d --build app
# Only if this deploy's commit added a migration:
docker compose --profile migrate run --rm migrate
```

Postgres and Caddy are untouched by this; only `app` rebuilds and restarts.
The named volume backing `var/uploads` and `var/public-uploads` survives the
rebuild, because it is a Docker volume, never a directory inside the image —
see the Dockerfile's own comment on exactly why that separation is load
bearing.

### 7.4 Nightly backups

**Two backups, not one**, for the same reason `INTEGRATION.md` Part 3 already
gives for a bare-metal deploy: a `pg_dump` copies rows, and a teacher
verification document's row only holds its name, type and size — the actual
file lives under `var/uploads`, in its own Docker volume, and a restore from
the database dump alone leaves an admin looking at a document row with
nothing behind it.

```bash
#!/usr/bin/env bash
# /etc/cron.daily/lemon-backup, or a system cron entry at whatever hour suits.
set -euo pipefail
cd /srv/lemon-learning/web
STAMP=$(date +%F)
BACKUP_DIR=/backups/lemon
mkdir -p "$BACKUP_DIR"

# 1. The database. Piped straight from the container to a host file, so
#    nothing has to be copied out of the container afterward.
docker compose exec -T db pg_dump -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-lemon}" -Fc \
  > "$BACKUP_DIR/lemon-$STAMP.dump"

# 2. The uploaded files. `var/uploads` and `var/public-uploads` live inside
#    the `lemon-app-var` named volume, not on the host filesystem directly
#    (docker-compose.yml's own comment explains why: a rebuild must never be
#    able to touch this), so a plain `tar -C` against a host path (as
#    INTEGRATION.md's bare-metal example does) will not find it. A short-lived
#    helper container mounts the same volume read-only instead:
docker run --rm \
  -v web_lemon-app-var:/data:ro \
  -v "$BACKUP_DIR":/backup \
  alpine tar -czf "/backup/lemon-var-$STAMP.tar.gz" -C /data .

# Keep 14 days locally; the copy-off-box step below is what actually makes
# this a backup rather than a second copy on the same disk.
find "$BACKUP_DIR" -type f -mtime +14 -delete
```

The volume name is `web_lemon-app-var` because Compose prefixes every volume
with the project name (the directory the compose file lives in, `web`, unless
overridden with `-p`); confirm the real prefix on this box with
`docker volume ls` before relying on the exact string above.

Two things worth doing once, matching `INTEGRATION.md`'s own advice for the
same two-backups principle:

1. **Copy both files off the VPS**, every night, to somewhere that is not
   this VPS. A cron job that writes to `/backups/lemon` on the same disk it is
   protecting is not a backup, it is a second copy of the same risk.
2. **Restore both onto a spare machine once**, and open one teacher's
   application end to end, documents and all. An untested backup is a guess.

### 7.5 The admin panel is a second application on one deployment

S13 moved administrators out of the public `user` table into their own
`admin_users` table behind a second Better Auth instance, and moved the panel
into its own route group with its own root layout. One repository, one image,
one container, one domain - and two applications inside it that share nothing
but the Postgres pool. Three consequences an operator has to know:

- **An administrator has no public account, and does not need one.** The
  password that opens `/admin` signs nobody in to the main site, and a
  student's session cannot open the panel: each instance looks a token up in a
  table the other never reads, so the separation is structural rather than a
  check somebody could forget to write. Promoting a person by setting a flag on
  their student account is not a thing that exists any more; `user.is_admin` is
  kept on the table as a record of who used to be one, and nothing reads it for
  authorisation. Section 7.6's first-administrator step exists because of this.
- **The panel has its own sign-in, at `/admin/login`, and its own session.**
  Signing out of the site does not sign an administrator out of the panel. That
  session lasts eight hours where the public one lasts thirty days,
  deliberately: the panel is used in sittings, at a desk, and a forgotten open
  tab is the realistic way an admin session gets used by somebody else. Because
  the two cookies have different names, one browser can hold both sessions at
  once, which is what makes `INTEGRATION.md` Part 4's "buy a course, then
  schedule it" pass workable without a second browser profile.
- **There is no admin auth endpoint on the internet to defend.** Sign-in and
  sign-out are Server Actions; the admin instance's `basePath`,
  `/api/admin-auth/...`, has no route handler mounted and answers 404. The only
  publicly reachable door into the panel is the login page itself, which
  throttles by address and by account.

#### Serving it on `admin.example.com`, if the client asks

The panel's URLs are `/admin/...` and stay that way. A route group is
URL-transparent, so nothing about S13 changed an address, and a subdomain is
therefore a convenience - a second site block in the `Caddyfile`, in front of
the same container, beside the one the template already has:

```caddyfile
admin.example.com {
	reverse_proxy app:3000

	log {
		output file /data/admin-access.log
	}
}
```

`your-domain.example`'s own block is unchanged, DNS for the subdomain has to
point at this box before Caddy can get a certificate for it (exactly as for
the apex), and no environment variable moves. What that block does **not** do
is the part worth being plain about:

- **It does not shorten the URLs.** The address is
  `https://admin.example.com/admin/orders`; there is no `/orders` at the root
  of that host. Rewriting the path in Caddy would put the app's own links,
  redirects and the `?next=` on the sign-in page out of step with the browser's
  address bar, so the honest version is the longer one.
- **It does not hide the panel.** `https://<domain>/admin/...` still answers on
  the main host. Making only one of the two serve it is a matcher in Caddy
  refusing `/admin*` on the apex, not a code change - and note that
  `/api/admin/google/callback` does not sit under `/admin` and must keep
  answering on `NEXT_PUBLIC_SITE_URL`'s own host, because that exact string is
  what is registered with Google (`INTEGRATION.md` Part 1).
- **It does not carry a session across.** Neither auth instance sets a cookie
  `domain`, so both cookies are host-scoped: an administrator signed in on
  `admin.example.com` is signed out on `<domain>/admin`, and signing in there
  is a second, independent session. That is tidy if the subdomain becomes the
  one door everybody uses, and a surprise if they alternate between the two.

### 7.6 A go-live checklist, in order

1. Every key in section 1 is set for the correct sandbox/live mode.
2. Every webhook in section 2 is registered against the real domain, not a
   tunnel or `localhost`.
3. `.env`'s `POSTGRES_PASSWORD` is a real password, not the local default.
4. `Caddyfile` names the real domain; `docker compose --profile production up
   -d --build` has run at least once and Caddy has a certificate (`docker
   compose logs caddy` shows no TLS errors).
5. `curl https://<domain>/api/status` reports every provider `configured` and
   `webhookConfigured` (or `true` where that field does not apply), and
   `database.reachable: true`.
6. Migrations are applied (`docker compose --profile migrate run --rm migrate`)
   and the row counts look sane (`docker compose exec db psql -U postgres -d
   lemon -c "select count(*) from teacher_profiles;"`).
7. **The first administrator exists.** Nothing creates one, and no public
   account opens the panel any more (section 7.5), so a freshly migrated
   deployment has an admin panel nobody can sign in to - and every step below
   this one that says "sign in as an admin" depends on it. Run it against the
   `migrate` service, for the same reason the migrations themselves do: `tsx`,
   which this script runs under, is a devDependency the pruned `app` image does
   not carry.

   ```bash
   docker compose --profile migrate run --rm migrate \
     npm run admin -- create --email you@example.com --name "Your Name"
   ```

   It prints a generated password once and never again. Sign in at
   `https://<domain>/admin/login`, then add every other administrator from
   `/admin/staff` rather than from a terminal; `npm run admin -- list` says who
   exists. An administrator adopted from the old `user.is_admin` flag by
   migration `0013_damp_selene.sql` is listed as `NO PASSWORD SET` and cannot
   sign in until `npm run admin -- password --email ...` gives them one, because
   no public password came across, on purpose.
8. Seeded mock teachers are deleted (section 5) once real applications exist,
   or clearly acceptable to leave up a little longer if launch content is
   still wanted.
9. `/privacy` and a real `/terms` reflect actual legal advice, not this
   codebase's placeholder text (section 4).
10. The PayPal sandbox QA pass (section 3) is complete before
    `PAYPAL_MODE=live`.
11. The nightly backup cron (section 7.4) is installed and has run at least
    once successfully, and the restore has been tested on a spare machine.
12. `CRON_SECRET` and the system crontab (section 6) are in place if this
    deployment ever runs more than one `app` container; a single-container
    VPS can skip this and rely on the in-process scheduler.
