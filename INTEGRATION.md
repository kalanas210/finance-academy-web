# Going live: every integration, one Part at a time

Everything on this site works with no keys at all. What changes when the keys go
in is that things become real rather than clearly labelled stand-ins: the payment
charges a card instead of simulating one, and a scheduled lesson gets a real
Google Calendar event with a Meet link instead of just the two confirmation
emails.

**S12 note:** this document used to have Parts for Whereby and PayPal, and a
Part 2 for PayHere. The pivot signed off 27 August 2026 (see `CLAUDE.md`)
retired the live teacher/slot-picker checkout those three served; PayHere,
PayPal and Whereby are gone from the codebase as of S12, and video moved from
an embedded Whereby room to Google Calendar/Meet. What follows now covers:
Google Calendar/Meet, the files verification documents live in, chat (nothing
to configure), Postgres, Stripe, and Resend. Read the ones you need; each one
says up front what it needs and what happens without it. For what changes
specifically when this goes into production, rather than how to obtain a key
in the first place, see `LAUNCH.md`.

Check what is currently wired up at any time:

```bash
curl http://localhost:3000/api/status
```

---

## Part 1 — Google Calendar / Meet (the lesson video)

An admin assigns a teacher and a time to a paid order's purchased hours from
`/admin/orders`. Once the platform's one Google account is connected, that
same action also creates a real Google Calendar event with a Meet link on that
account's calendar, with the student and the teacher added as attendees, and
that link is what both of them see on their order page and in the
confirmation email. There is no per-lesson room on this site: the event lives
on Google's own calendar and the Meet link comes back from Google's
`conferenceData`.

You need a Google Cloud OAuth client (a client id and secret) and an
encryption key this app generates for you; there is no per-lesson webhook to
register, because nothing calls back into this app - scheduling and
cancelling are the only two writes, both made when an admin acts.

**S13 note:** "an admin" below means an ADMINISTRATOR ACCOUNT, signed in at
`/admin/login`, and no longer a public account with a flag on it.
Administrators were moved out of the public `user` table into their own table
behind a second Better Auth instance, so an administrator password signs
nobody in to the main site and a student's session cannot reach
`/admin/settings/google` at all - each instance looks a token up in a table
the other never reads. The first administrator is created from a terminal
(`npm run admin -- create --email ... --name "..."`, `LAUNCH.md` sections 7.5
and 7.6); every one after that is added from `/admin/staff`. If nobody has
run that command yet on the deployment you are configuring, do it before
step 4 below, because there is otherwise nobody who can open the settings
page.

**The OAuth redirect URI is unchanged by that, and needs no re-registering.**
It is still `${NEXT_PUBLIC_SITE_URL}/api/admin/google/callback`, exactly as in
step 1.4 below. The panel's PAGES moved into a route group, which is
URL-transparent, and both Google routes deliberately did not move with them:
that string is typed by hand into the Google Cloud Console and compared there
character for character, so moving the route would have meant
`redirect_uri_mismatch` on every reconnect until somebody edited a console
this repository cannot reach. A connection made before S13 keeps working, and
a Google Cloud project set up before S13 needs no edit.

### 1. Create the OAuth client

1. Open <https://console.cloud.google.com>, in the project that should own the
   platform's one Calendar connection (a new, dedicated project is simplest).
2. **APIs & Services → Library**, enable the **Google Calendar API**.
3. **APIs & Services → Credentials → Create Credentials → OAuth client ID**,
   application type **Web application**.
4. Under **Authorized redirect URIs**, add
   `https://<your domain>/api/admin/google/callback` (and, for local testing,
   `http://localhost:3000/api/admin/google/callback`).
5. Copy the **Client ID** and **Client secret**.

If this project has never used OAuth consent before, the consent screen needs
a name and support email set once; internal/testing mode is fine, since only
one admin ever connects an account here.

### 2. Generate the token-encryption key

The stored OAuth refresh token is encrypted at rest (AES-256-GCM,
`src/lib/crypto/secrets.ts`), keyed by a value only this deployment knows:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 3. Put them in `.env.local`

```bash
GOOGLE_CLIENT_ID=...apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-...
GOOGLE_TOKEN_ENCRYPTION_KEY=<the 64 hex characters from step 2>
```

Restart the app. Environment variables are read at boot.

### 4. Connect the account

1. Sign in to the admin panel at `/admin/login`, with an administrator
   account (see the S13 note above - a public account, however senior the
   person, will not do it), and open **Admin → Google Calendar**
   (`/admin/settings/google`).
2. Click **Connect Google Calendar** and approve the consent screen with the
   Google account whose calendar should host every lesson event. The
   connection is recorded against the administrator who made it, which is why
   it has to be a real one rather than a shared login.
3. The settings page should now read "Connected as `<that account's email>`".

### 5. Test it

1. `curl https://<your domain>/api/status` reports every other integration's
   state, but not this one by design (see this file's own note on that
   route); the honest check is the settings page itself, plus a real
   schedule.
2. From `/admin/orders`, assign a teacher and a time against a real paid
   order's purchased hours.
3. Expect: the connected Google account's calendar gains a new event at that
   time with a Meet link, the student's and teacher's order pages show a
   "Join the lesson" line instead of the placeholder sentence, and both
   confirmation emails carry the same link.
4. Cancel that session from the admin scheduler and confirm the Calendar
   event is removed.

### 6. Without a connection

With no `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` set, or a connection that
has not been made yet, nothing breaks and nothing pretends: scheduling still
writes the `order_sessions` row and still sends both confirmation emails, the
emails just read "The lesson link will appear on your order page closer to
the time" instead of carrying a join button, and the settings page reads "not
connected". That is how local development runs, and it is safe to leave a
staging deployment in that state.

---

## Order of work

Stripe is the part that has to work before anything else here matters, since
nothing is scheduled against an order that was never paid for. Google
Calendar can stay disconnected for a demo without anything looking broken:
an admin can still assign a teacher and a time, the order page still shows
it, there is just no Meet link on it yet.

## Before taking real money

An order's payment is created **server side, from the payment webhook**, and
nowhere else: `/api/stripe/webhook` and the simulated confirm both call
`fulfilOrderPayment`, and the browser has no way to mark an order paid on its
own. A closed tab, an ad blocker or a dropped connection between the card
form and the success page can no longer lose a paid order.

One thing still needs a human before go-live:

- **Set `STRIPE_WEBHOOK_SECRET`.** The secret key alone can charge a card, and
  without the webhook secret nothing that comes back from Stripe is believed.
  `/api/status` reports the two separately for exactly this reason.

---

## Part 3 — Teacher verification files (backups that actually restore)

When a teacher applies, they upload identity documents: a passport or licence,
a photo of themselves holding it, their qualifications, and a police vet or
Working With Children Check. These are the most sensitive files the platform
holds, and unlike everything else on the site they do **not** live in the
database. They are files on the server's disk.

Nothing here needs configuring to work. It works now. What follows is what you
need to know to back it up, and one decision only you can make.

### 1. Know where the files are

Two directories, with deliberately different rules:

| What | Where | Public? |
| --- | --- | --- |
| Verification documents | `web/var/uploads/` | No, never |
| Profile photos | `web/var/public-uploads/` | Yes, served through a route |

Both sit under `web/var/`. Neither is inside `web/public/`, and `web/var/` is
listed in `.gitignore`, so none of it is ever committed to the repository.
That is intentional on both counts: files in `web/public/` are served to
anyone who guesses the filename, and files in git are copied to every machine
that clones the project.

### 2. Understand why the documents have no address

A verification document has **no public URL at all**. There is no link you
could paste into an email, and no filename anyone could guess. The only way to
read one is through:

```
/api/teacher/documents/<id>
```

That route checks who is asking before it sends a single byte. It serves the
file to the teacher who uploaded it, and to an admin. Everybody else gets a
404, including signed-in students and other teachers, and including anyone who
somehow learns the id. A 404 rather than a 403 is on purpose: a "forbidden"
reply would confirm the document exists.

Profile photos are different, because they are meant to be seen. They are
served through `/api/uploads/profiles/<key>` and need no permission.

### 3. Back up `web/var/` alongside the database

> **This is the part that matters.** A database backup does **not** include
> these files. `pg_dump` copies rows, and the rows only hold the file's name,
> its type and its size. The passport scan itself is on disk. Restore from a
> database backup alone and an admin will one day open an application, see the
> document row sitting there, and find the file gone.

So the nightly backup is two commands, not one:

```bash
# 1. the database
pg_dump -U postgres -d lemon -Fc -f /backups/lemon-$(date +%F).dump

# 2. the uploaded files, which the line above does not touch
tar -czf /backups/lemon-var-$(date +%F).tar.gz \
    -C /srv/lemon-learning/web var
```

Adjust `/srv/lemon-learning/web` to wherever the application is checked out on
the VPS. The `-C` puts the `var` directory at the root of the archive, so a
restore is:

```bash
tar -xzf /backups/lemon-var-2026-08-27.tar.gz -C /srv/lemon-learning/web
```

Two things worth doing once, rather than discovering later:

1. Copy both files off the VPS. A backup on the same disk as the thing it is
   backing up is not a backup.
2. Restore them onto a spare machine and open one teacher's application end to
   end. An untested backup is a guess.

### 4. Decide how long identity documents are kept

**This one is yours to answer, and we have not assumed anything.**

These are passports, driver licences and police checks belonging to real
people, many of whom will never teach a lesson on the platform. Keeping them
forever is a liability that grows every month. Deleting them too eagerly loses
the evidence that a teacher was checked before they were let near a child.

Nothing currently deletes them. The questions to settle are:

- When an application is **rejected**, how long do the documents stay? Long
  enough to handle an appeal, and then gone?
- When a teacher **leaves or is removed**, how long do you keep the proof they
  were verified? Your insurer or a regulator may have a view here, and their
  view outranks convenience.
- Does an **expired** police vet get deleted when it is replaced, or kept as
  history?

Once you decide, it becomes a scheduled job and an entry in the privacy policy.
Tell us the retention periods and we will build it. Until then the documents
accumulate, which is safe but not indefinitely sensible.

### 5. Swap to object storage at deploy time

Local disk is right for one VPS and wrong for two. When the platform outgrows a
single server, or when you would rather someone else worried about disk
failure, the files move to OVH Object Storage or any other S3-compatible
bucket.

That change is confined to **one file**:

```
web/src/lib/storage.ts
```

It exposes `put`, `open` and `remove`, and hands callers back an opaque key
rather than a filesystem path. Nothing that stores or reads a document knows
where the bytes actually are, so pointing that file at a bucket changes the
storage without touching the upload route, the admin viewer or the database.

Two things stay true after the move, and should be checked when it happens:
the document bucket is private with no public read access, and the documents
are still reached only through `/api/teacher/documents/<id>`. If a document
ever gains a URL a browser can open directly, something has gone wrong.

---

## Part 4 — Chat and moderation (no keys at all)

The whole of this part works out of the box. **There is nothing to sign up for
and no key to obtain.** Messaging runs on the same Postgres the rest of the app
uses, live delivery comes from Postgres itself, and the content filter is code
rather than a service. Everything below is either a thing to check once, or a
job for a person after go-live.

### 1. What is live

| Feature | Where |
| --- | --- |
| Messages, student side | `/account/messages` |
| Messages, teacher side | `/teacher/messages` |
| Message a teacher | the "Message your teacher" button on `/account/orders/[reference]`, once a session is assigned |
| Report queue | `/admin/reports` |
| Read every conversation | `/admin/conversations` |

A conversation can only exist once an admin has **assigned this student a
lesson with this teacher** (an `order_sessions` row that is not cancelled). A
teacher has no way to start one, and no search anywhere returns a student.
That is the "no cold messages to children" rule, and it is enforced in one
function on the server (`ensureConversation`, `src/lib/chat/access.ts`)
rather than by hiding a button.

An account aged 13 to 15 whose parent has not approved it can browse, and
cannot send a message. It is the same check that already gates checkout and
joining a lesson.

### 2. Live delivery, and what "no key" actually rests on

Messages appear without a refresh. The browser holds one long-lived connection
to `/api/chat/stream`, and the server pushes an "ask again" nudge down it the
moment a message commits. That nudge travels through Postgres itself
(`LISTEN` and `NOTIFY`), so it works across several app processes with nothing
else installed.

Two consequences worth knowing before a deploy:

- **The connection has to survive Cloudflare.** The response is an event stream
  and sends a heartbeat every 25 seconds, and it sets `X-Accel-Buffering: no` so
  a proxy does not hold the bytes back. If chat updates only on a refresh in
  production but works locally, a proxy is buffering the response, and that
  header plus the heartbeat is where to look.
- **It degrades rather than breaks.** If the stream cannot open at all, every
  open conversation quietly falls back to asking the server every ten seconds.
  Messages still arrive, a few seconds late, and nobody sees an error.

`GET /api/status` now has a `chat` block reporting exactly this: whether this
process is connected, how many conversations are open on it, and how many times
it has reconnected. Reconnects above zero are not a fault, they are the recovery
working.

### 3. The content filter, and what a soft block does

Every message is screened for **phone numbers, email addresses, and links or
handles for WhatsApp, Telegram, Discord, Skype, Zoom and Meet**. A message
containing one is **stored and never delivered**:

- the recipient never sees it and is never told it existed;
- it sends no email and moves no unread badge;
- the sender is told, in plain words, that contact details stay on the platform;
- an administrator can see it, marked as held back, with what matched.

**The tradeoff is deliberate and the client should know it.** The filter is
tuned to under-block rather than over-block. A student writing "call me on the
number my mum gave you" is not caught, because nothing in it is a number. The
filter is a speed bump against the easy case, not a wall, and the report queue
and the conversation viewer are what cover the rest.

### 4. The report queue, and the 48 hour clock

A report control sits on every message and on every lesson page. A report goes
to `/admin/reports` and moves through the workflow the brief names:

```
received  ->  author notified (within 48h)  ->  48h to respond  ->  taken down / kept / dismissed
```

Every transition is stamped, written to the audit log with the admin's own
identity, and shown in **UTC with the letters spelled out** so a review five
months later cannot read a deadline in the wrong zone. The person being reported
also sees a notice on their own account page, not only in an email, because an
email that goes astray would otherwise mean their content came down while they
believed nobody ever asked them.

**Nothing advances a report on its own.** There is no sweep that takes content
down at hour 48. A deadline passing makes the report shout on the queue and a
person decides. That is a choice, not an omission: taking a child's content down
automatically, on a timer, is not a decision a machine should make.

Two things a person has to do after go-live:

- **Someone has to watch `/admin/reports`.** The 48 hour promise is a promise
  about a human, and the queue does not email anybody when a report arrives.
  Decide who opens it and how often, before the first one lands.
- **A terminal report cannot be reopened.** Taken down, kept and dismissed are
  final by design, because a safeguarding record that can be walked backwards is
  not a record. An admin who changes their mind files a fresh note.

### 5. Reading conversations, and what that obliges

Administrators can search and read every conversation at `/admin/conversations`,
including messages the filter held back. **Every time an administrator opens
one, an audit row is written** naming them, exactly as playing a recording does.

`/privacy` states both of these facts in plain words, and the site footer links
to it. That page is **deliberately a stopgap and says so on its face**: it
carries only the two disclosures this build actually makes and invents no
retention periods, no lawful bases and no rights language. It needs replacing
with a real policy from a lawyer before launch, and it should be replaced rather
than extended.

### 6. Testing it locally

No keys needed for any of this.

1. `docker compose up -d`, `npm run db:migrate`, `npm run dev`.
2. Sign in as a student and buy a course (the simulated checkout is fine).
3. Sign in to the admin panel separately, at `/admin/login` - an
   administrator account is not a public account, and the student you signed
   in as in step 2 has no way into the panel (see Part 1's S13 note). On a
   fresh database there is no administrator at all yet, so make one first:

   ```bash
   npm run admin -- create --email you@example.com --name "You"
   ```

   The two session cookies have different names, so the same browser holds
   both sessions at once and you can alternate between the steps here without
   a second profile or a private window. Then assign a teacher and a time to
   that order from `/admin/orders`.
4. As the student, open `/account/orders/<reference>` and use "Message your
   teacher". The conversation opens.
5. Send a message with a phone number in it. It stays on your screen marked as
   held back, and it never reaches the teacher's side.
6. Open two browsers, one on each side, and send a message. It appears without
   a refresh.

With no `RESEND_API_KEY`, every email in this part prints to the terminal
instead of being sent, and reports itself as sent. That is the same keyless
behaviour as the rest of the app.

---

## Part 5 — Postgres (the database everything else sits on)

Every other Part in this document assumes a database is already there. This
one is out of order on purpose: Google Calendar and Stripe are the parts a
client actually configures by hand, and Postgres is the one piece of
infrastructure that already works the moment you run `docker compose up -d`,
so it never needed a Part of its own until a session added a second host to
compare it against in people's heads. It is not a sign anything was missing
before.

There is nothing to sign up for. This is plain, self-hosted **PostgreSQL 16**,
not a managed database service: no Supabase project, no connection-pooler
dashboard, no separate billing relationship with a database vendor. It runs
from the same `docker-compose.yml` the app itself deploys from, in one
service named `db`.

### 1. Start it locally

```bash
docker compose up -d          # postgres on localhost:5432, named volume lemon-pgdata
npm run db:migrate            # apply every migration under drizzle/
```

`DATABASE_URL` in `.env.local` already points at it:

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/lemon
```

Those credentials are development-only defaults baked into
`docker-compose.yml`, not a production password. See the callout below.

### 2. Know the four migration commands

| Command | Does |
| --- | --- |
| `npm run db:generate` | reads `src/lib/db/schema.ts`, writes a new file under `drizzle/` |
| `npm run db:migrate` | applies every migration not yet applied, in order |
| `npm run db:push` | pushes the schema straight at the database, skipping migration files. Development only, never against a database holding anything you would miss. |
| `npm run db:studio` | opens Drizzle's own browser UI against whatever `DATABASE_URL` points at |

Never hand-edit a file already committed under `drizzle/`. A migration that
has run against any database, including your own laptop's, is history; the
fix for a mistake in one is a new migration that corrects it, exactly like
any other schema change.

### 3. Test it

```bash
curl http://localhost:3000/api/status
```

The `database` block should read `configured: true` and `reachable: true`.
`reachable` runs a real `select 1` against the connection rather than only
checking that the environment variable exists, so a container that has not
finished starting yet reports `configured: true, reachable: false` instead of
a false all-clear.

### 4. Moving off a single VPS later

If the platform ever outgrows one server, or a managed Postgres becomes worth
the cost, only `DATABASE_URL` changes: point it at whatever host runs
Postgres 16 and run `npm run db:migrate` against it once. Nothing in the
application code addresses the database by hostname, port or credentials
anywhere except through that one connection string.

> **This is the same backup Part 3 above already covers for the teacher
> documents, not a separate thing to set up.** `pg_dump` is one half of that
> nightly pair, and Part 3's own callout already explains why a database dump
> alone is not enough: it copies rows, not the files those rows point at.
> `LAUNCH.md` turns this into the actual nightly cron entry on the VPS,
> alongside the `POSTGRES_PASSWORD` this compose file's own comments already
> flag as a default that must not reach production unchanged.

---

## Part 6 — Stripe (card payments, every region)

Stripe is the only card option, in every region: New Zealand, Australia and
the rest of the world check out in NZD, AUD or USD, and Sri Lanka checks out
in LKR through the same PaymentIntent flow. The only other way to pay is bank
transfer (an uploaded slip an admin approves, `/admin/payments/transfers`),
which needs no keys and is covered in the order-checkout code, not here.

You need three values: a secret key, a publishable key, and a webhook signing
secret.

### 1. Get the API keys

1. Open <https://dashboard.stripe.com> and sign in to, or create, the account
   that will take the payments. Stay in **test mode** while you set this up;
   the toggle lives in the left sidebar.
2. **Developers → API keys.**
3. Copy the **Secret key** (`sk_test_...`) and the **Publishable key**
   (`pk_test_...`).

The secret key is a server secret and never reaches the browser. The
publishable key is safe to publish, and this codebase never even reads it
from a client component directly: it travels inside the checkout intent
response the server already builds.

### 2. Register the webhook, and read this bit twice

An order is marked paid **only** by `/api/stripe/webhook`, never by the
browser's own success callback. That is what closes the lost-booking bug this
rebuild originally existed to fix, and it means a secret key with no webhook
secret can charge a real card and never turn it into a paid order.

1. **Developers → Webhooks → Add endpoint.**
2. URL: `https://<your domain>/api/stripe/webhook`
3. Subscribe it to, at minimum:
   - `payment_intent.succeeded`
   - `charge.refunded`
4. Copy the **Signing secret** (`whsec_...`).

### 3. Put them in `.env.local`

```bash
STRIPE_SECRET_KEY=sk_test_...
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
```

### 4. Test it locally, with Stripe's own CLI

Stripe's webhook cannot reach `localhost`, but Stripe ships a tool that
solves this with no tunnel at all:

```bash
stripe listen --forward-to localhost:3000/api/stripe/webhook
```

This prints its own `whsec_...` the moment it starts. Use that one locally
rather than the dashboard's, and leave the terminal running while you test.

1. `curl http://localhost:3000/api/status`. The `stripe` block should read
   `configured: true`, `webhookConfigured: true`.
2. Buy a course from `/courses` and pay with Stripe's own test card,
   `4242 4242 4242 4242`, any future expiry date, any 3-digit CVC.
3. Expect the `stripe listen` terminal to print the event, the order to show
   `Paid` at `/account/orders/<reference>`, and the server console to log the
   fulfilment.

### 5. Going live later

Toggle out of test mode in the dashboard, repeat steps 1 to 3 for the live
keys and a live webhook endpoint, and swap all three values. No code changes;
`stripeMode()` reports whichever pair is present.

> **The webhook secret is the whole ballgame, and this document already said
> so once, in "Before taking real money" above.** It is worth repeating in
> the Part someone actually reads while wiring Stripe up: `/api/status`
> reports the secret key and the webhook secret separately for exactly this
> reason, and the gap between the two being configured is the gap between
> "this works" and "this takes money and creates nothing."

---

## Part 7 — Resend (transactional email)

Every email this platform sends, the welcome message, parental consent,
order confirmations, lesson-scheduled notices and payout notices, goes
through Resend. Unset, nothing breaks: `sendEmail` prints the
message to the server console instead of sending it, and reports success,
which is how a parental consent link gets read in local development with no
real inbox involved at all.

### 1. Get the API key

1. Open <https://resend.com> and sign in, or create an account.
2. **API Keys → Create API Key.** Full access is fine for a single-app
   account; restrict it to sending only if the account will ever hold more
   than this one project's key.
3. Copy the key. It is shown once.

### 2. Verify the sending domain before `EMAIL_FROM` works

**This is the part that catches people.** Resend lets you send from its own
placeholder address, `onboarding@resend.dev`, the moment the key exists, with
no setup at all, and that address can reach real inboxes while you are
testing. The moment `EMAIL_FROM` names your own domain
(`hello@lemonlearning.co.nz`), Resend refuses to send from it until that
domain is verified:

1. **Domains → Add Domain**, enter the sending domain.
2. Add the DNS records it shows (SPF, DKIM, and a DMARC record if you want
   one) with whoever hosts that domain's DNS.
3. Wait for the dashboard to mark the domain verified. This can take minutes,
   or longer depending on the DNS host's propagation.

Until it verifies, leave `EMAIL_FROM` unset, or pointed at the `resend.dev`
address. A booking confirmation "sent" from an unverified domain does not
queue, retry, or wait: Resend's API call fails outright, and this codebase
logs that failure on the server rather than pretending the email went out.

### 3. Put them in `.env.local`

```bash
RESEND_API_KEY=re_...
EMAIL_FROM="Lemon Learning <hello@lemonlearning.co.nz>"
NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

`NEXT_PUBLIC_SITE_URL` is not a Resend setting, but every link an email
carries (a consent link, an order link, a payout notice) is built from it,
and a relative URL does nothing useful inside an email client.

### 4. Test it

`/api/status` does not carry a Resend block by name; the honest check is to
trigger one of the emails and watch what happens.

1. Sign up an account with a date of birth that lands between 13 and 15. The
   parental consent email should arrive at the address given at signup, from
   `EMAIL_FROM`, within a few seconds.
2. With `RESEND_API_KEY` unset, the same signup instead prints the whole
   email, consent link included, to the terminal running `npm run dev`. That
   is expected, not a failure: it is how local development reads a consent
   link with no inbox involved.

