# Going live: Whereby, PayHere, and the files on disk

Everything on this site works with no keys at all. What changes when the keys go
in is that things become real rather than clearly labelled stand-ins: the payment
charges a card instead of simulating one, and the lesson opens a video room
instead of a placeholder card that says there is no video provider configured.

Check what is currently wired up at any time:

```bash
curl http://localhost:3000/api/status
```

---

## Part 1 — Whereby (the lesson room, recording, attendance)

Every lesson runs inside this site. A student or a teacher is only ever sent to
`https://<your domain>/lessons/<id>`, and that page checks who they are, works
out the current room, and hands the teacher the host door and the student the
guest door. **There is no Meet link and no Zoom link anywhere**, and no Whereby
url is ever put in an email or a calendar file: rooms are created per lesson,
deleted when a lesson is cancelled and rebuilt when one is moved, so a provider
url sitting in somebody's inbox would be a dead door within a week.

You need two values: `WHEREBY_API_KEY` and `WHEREBY_WEBHOOK_SECRET`.

### 1. Get the API key

1. Open <https://whereby.com> and sign in to the account that will own the rooms.
2. Go to **Embedded** in the dashboard, then **API keys**.
3. Create a key and copy it. It is a long JWT, and it is a **server secret**: it
   never goes in `NEXT_PUBLIC_` anything, and nothing in the browser ever sees it.

Cloud recording has to be enabled on the Whereby plan, or rooms are created
without it and every finished lesson raises a "no recording" alert. If the plan
does not include recording, say so and we will turn the alert off rather than
letting it email every night.

### 2. Register the webhook

Whereby tells us who joined, who left, and when a recording is ready. Without
this, rooms still work and **nothing else does**: no attendance, no recording id,
nothing for an admin to play.

1. Dashboard → **Webhooks** → add an endpoint.
2. URL: `https://<your domain>/api/whereby/webhook`
3. Subscribe it to, at minimum:
   - `room.client.joined`
   - `room.client.left`
   - `recording.started`
   - `recording.ready` (also accepted: `recording.finished`, `recording.available`)
   - `recording.failed`
4. Copy the **signing secret** it shows you.

The endpoint verifies that signature over the raw request body and refuses
anything that does not match, anything older than five minutes, and everything at
all while the secret is unset. That last one answers `503`, deliberately: a
webhook that silently accepted unsigned messages would let anyone on the internet
write attendance rows about a child.

### 3. Put them in `.env.local`

```bash
WHEREBY_API_KEY=eyJhbGciOi...
WHEREBY_WEBHOOK_SECRET=whsec_or_whatever_they_give_you
```

Restart the app. Environment variables are read at boot.

### 4. Test it

1. `curl https://<your domain>/api/status` → the `whereby` block should read
   `configured: true` and `webhookConfigured: true`. If the second is false, stop
   and fix it; that is the state where everything looks fine and nothing is
   recorded.
2. Book a lesson end to end and open `/lessons/<id>` from the confirmation page.
3. Expect: a "This lesson is recorded" notice in every state of the page, a join
   card that only loads the video once you press it, and the teacher and the
   student landing in the same room from the same link.
4. After the lesson, open **Admin → Lessons**. The lesson should show the people
   who joined and left, and a recording once Whereby has finished processing it
   (which lags the lesson by a few minutes).

**Recordings are kept for 30 days and then deleted automatically.** They stay in
Whereby's storage; we keep no copy. An admin plays one through a short-lived link
that is fetched at the moment they press play and never stored, and **every view
is written to the audit log** against that admin's account. A hold flag on a
lesson exempts its recording from the 30-day sweep, for a complaint or an
investigation.

### 5. The three scheduled jobs

Three jobs keep all of the above honest:

| Job | When | What it does |
| --- | --- | --- |
| Reminders | every 5 minutes | emails each student and the teacher 24 hours and 1 hour before a lesson |
| Offer expiry | every 10 minutes | closes custom plans whose expiry date has passed, and emails the teacher |
| Retention | 03:17 UTC nightly | marks finished lessons, deletes recordings past 30 days, alerts on a finished lesson with no recording |

**They run inside the app process and need no configuration.** This deployment is
a long-lived Node process on the VPS, not a serverless platform, so
`src/instrumentation.ts` starts them when the server boots. Nothing to install,
no crontab to write, and nothing to do after a deploy except restart the app.

There is one situation where that stops being true: **the moment the box runs
more than one worker.** PM2 in cluster mode, or two containers behind the proxy,
means two schedulers both waking at the same minute. The jobs are written so that
even then nobody gets two emails, but the right answer is to have one driver
rather than a race that is merely survivable.

The supported alternative is a system cron hitting the same work over HTTP:

```bash
# 1. a secret, once
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# 2. in .env.local on every worker
CRON_SECRET=<that value>
DISABLE_CRON=1

# 3. in the VPS crontab (crontab -e), one machine only
*/5  * * * * curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://<your domain>/api/cron/reminders  > /dev/null
*/10 * * * * curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://<your domain>/api/cron/offers     > /dev/null
17 3  * * * curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://<your domain>/api/cron/retention  > /dev/null
```

`DISABLE_CRON=1` is what stops the in-process scheduler, so exactly one of the
two arrangements is live. Without `CRON_SECRET` all three routes answer `404` to
everybody, which is the safe default: a scheduled job is not something a browser
should be able to set off by visiting a url.

**`DISABLE_CRON` does not switch off live chat, and nothing should.** The
Postgres listener that makes messages appear instantly is started from the same
place as these jobs and deliberately has no off switch. Several workers each
holding a listener is not a race, it is the thing that lets a message written by
one worker reach a browser connected to another. See Part 4.

`ADMIN_ALERT_EMAIL` is where "a finished lesson has no recording" is sent. It
falls back to `EMAIL_FROM`. That alert is a safeguarding gap rather than a bug,
so it should reach a person who will act on it.

### 6. Without the key

With `WHEREBY_API_KEY` unset, nothing breaks and nothing pretends. Bookings are
created, emails go out with the same `/lessons/<id>` link, and the lesson page
renders a labelled placeholder where the video would be, saying in plain words
that no video provider is configured. No fake url is ever put in a link or a
video frame. That is how local development runs, and it is safe to leave a
staging deployment in that state.

---

## Part 2 — PayHere sandbox (real checkout)

### 1. Create a sandbox merchant account

1. Open <https://sandbox.payhere.lk> and register. This is **separate** from a
   live payhere.lk account, and no real money moves.
2. Note the **Merchant ID** on the dashboard (a 6-digit number like `1221234`).

### 2. Authorise the domain and get the secret

1. **Settings → Domains & Credentials**
2. *Add Domain/App* → enter the domain the checkout will run on → **Request to Allow**
3. Once approved, the row shows a **Merchant Secret**. Copy it.

> PayHere validates the checkout against the domain it was opened from, so
> `localhost` is rejected. See step 4 for how to test locally.

### 3. Put them in `.env.local`

```bash
PAYHERE_MERCHANT_ID=1221234
PAYHERE_MERCHANT_SECRET=MzI0NDU2Nzg5MDEyMzQ1Njc4OTA...
PAYHERE_MODE=sandbox
```

### 4. Test locally through a tunnel

PayHere posts the payment confirmation server-to-server to `notify_url`, which
must be publicly reachable. Expose the dev server:

```bash
npx cloudflared tunnel --url http://localhost:3000
```

Register the `https://xxxx.trycloudflare.com` hostname it prints as the domain in
step 2, then open the booking page through that URL rather than through
`localhost`.

### 5. Pay with a sandbox test card

PayHere's documented sandbox cards (confirm the current list at
<https://support.payhere.lk/api-&-mobile-sdk/sandbox-testing>):

| Card | Number |
| --- | --- |
| Visa | `4916217501611292` |
| MasterCard | `5307732125531191` |

Any future expiry date, any 3-digit CVV. If an OTP is requested, use `123456`.

Expect: the PayHere window opens, the payment succeeds, the wizard advances to
the confirmation screen, and the server console logs
`[payhere] payment success <order id>`.

### 6. Going live later

Create a live account at <https://payhere.lk>, complete their business
verification, authorise the production domain, then swap the two values and set
`PAYHERE_MODE=live`. No code changes.

---

## Order of work

Do Whereby first. It is the part that has to work in front of the client, it can
be tested end to end on a tunnel with no money involved, and its webhook is the
one integration where a half-finished setup looks completely fine and quietly
records nothing. PayHere can stay in simulated mode for a demo without anything
looking broken.

## Before taking real money

The booking is created **server side, from the payment webhook**, and nowhere
else: `/api/stripe/webhook`, `/api/payhere/notify` and the simulated confirm all
call one function, and the browser has no way to create a booking at all. A
closed tab, an ad blocker or a dropped connection between the card form and the
success page can no longer lose a paid lesson.

Two things still need a human before go-live:

- **Set `STRIPE_WEBHOOK_SECRET` and `WHEREBY_WEBHOOK_SECRET`.** Both are the same
  shape of trap: the api key alone charges cards and creates rooms, and without
  the webhook secret nothing that comes back is believed. `/api/status` reports
  each pair separately for exactly this reason.
- **Run the refund queue after go-live.** A payment that arrived for a slot
  somebody else had already taken is recorded rather than discarded, and nothing
  refunds it automatically:
  `select * from payments where status = 'paid' and booking_id is null`.
  A custom plan can now put a *part* of one charge in that queue, when one
  session of several lost its slot, and there is one plan case this query cannot
  see at all. See Part 4, section 6.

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

## Part 4 — Chat, moderation and custom plans (no keys at all)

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
| Report queue | `/admin/reports` |
| Read every conversation | `/admin/conversations` |
| Request a custom plan | any public teacher profile |
| Pay for a plan | the accept button on the plan card |

A conversation can only exist when the student has **booked a lesson with that
teacher, or sent them a request for a custom plan**. A teacher has no way to
start one, and no search anywhere returns a student. That is the "no cold
messages to children" rule, and it is enforced in one function on the server
rather than by hiding a button.

An account aged 13 to 15 whose parent has not approved it can browse, and cannot
message, request a plan or accept one. It is the same check that already gates
booking and joining a lesson.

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

The same screening runs on a custom plan request, where it **refuses** rather
than soft-blocks: a teacher reads that text as a brief rather than as a message,
so silently hiding it would leave a request nobody could answer.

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

### 6. Custom plans and money

A teacher answers a request with a plan: a number of sessions, a duration, the
concrete date and times, a total, and an expiry. Accepting it goes through **the
same checkout as any other lesson**, and the same webhook creates the bookings.

Three things about the money are worth knowing:

- **One charge, several lessons.** A five-session plan is one payment and five
  bookings, and each booking gets its own lesson room. In Stripe it is a single
  charge; in this platform it is five `payments` rows whose amounts add up to
  it. Reconciling a statement means matching the Stripe payment id as a
  **prefix**, and each row's order id names its own lesson.
- **Currency is never converted.** A plan is priced in the currency the student
  was browsing in when they asked, and it is frozen there. A student who has
  since moved region is told so by name and asked to switch back or get a fresh
  plan, rather than being quietly given an exchange rate this platform does not
  have.
- **The refund queue matters more now, and it does not catch everything.** If one
  session of a plan was refused at fulfilment, the other sessions are booked and
  that one is recorded as a payment with no lesson, so it appears in the same
  query as every other orphaned payment:
  `select * from payments where status = 'paid' and booking_id is null`.
  Nothing refunds it automatically.

  There is one case that query cannot show you. If a session's slot lapsed and
  another student took it over while the payment was in flight, that hold is
  rewritten in place: its reference and its share no longer exist, so no
  `payments` row is ever written for it and there is nothing for the query to
  return. The plan's other sessions are still booked, deliberately, because the
  student paid for them and wants them. The missing one is counted as `missing`
  on the fulfilment result, shouted about in the server log, and named in the
  `offer.accepted` audit row. To find them:

  ```sql
  select entity_id, created_at, detail
    from audit_log
   where action = 'offer.accepted'
     and (detail ->> 'missing')::int > 0
   order by created_at desc;
  ```

  This should be rare (it needs a slow redirect past the fifteen minute hold AND
  somebody else taking that exact slot in the gap), but it is money owed and it
  will not surface on its own.

### 7. Testing it locally

No keys needed for any of this.

1. `docker compose up -d`, `npm run db:migrate`, `npm run dev`.
2. Sign in as a student, book a lesson (the simulated checkout is fine), then
   open `/account/messages`. The conversation is there.
3. Send a message with a phone number in it. It stays on your screen marked as
   held back, and it never reaches the teacher's side.
4. Open two browsers, one on each side, and send a message. It appears without a
   refresh.
5. From a teacher profile, use "Request a custom plan". Answer it from
   `/teacher/messages` with a plan, then accept and confirm it as the student.
   Check `/account/bookings`: there is one booking per session, each with its own
   lesson page.

With no `RESEND_API_KEY`, every email in this part prints to the terminal
instead of being sent, and reports itself as sent. That is the same keyless
behaviour as the rest of the app.
