# Going live: Google Calendar + PayHere

Right now the booking flow finishes in **demo mode**: the payment is simulated and
the meeting link is a placeholder. Nothing in the code needs to change to make it
real, only the five environment variables below.

Check what is currently wired up at any time:

```bash
curl http://localhost:3000/api/status
```

---

## Part 1 — Google Calendar (real event, Meet link, invite email)

You need three values: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
`GOOGLE_REFRESH_TOKEN`. Do all of this while signed in as **the account whose
calendar the sessions should land on** (Jayanath's, or yours for testing).

### 1. Create the project

1. Open <https://console.cloud.google.com>
2. Project dropdown (top left) → **New Project**
3. Name it `Finance Academy Booking` → **Create**, then select it

### 2. Turn on the Calendar API

1. Left menu → **APIs & Services → Library**
2. Search `Google Calendar API` → open it → **Enable**

### 3. Configure the consent screen

1. **APIs & Services → OAuth consent screen**
2. User type: **External** → **Create**
3. Fill App name (`Finance Academy`), user support email, developer email → **Save and continue**
4. **Scopes** → *Add or remove scopes* → paste this in the filter box and tick it:
   ```
   https://www.googleapis.com/auth/calendar
   ```
   → **Update** → **Save and continue**
5. **Test users** → *Add users* → add the tutor's Google address → **Save and continue**

> **This step matters.** While the app sits in **Testing**, Google expires the
> refresh token after **7 days** and bookings silently fall back to demo mode.
> Once it works end to end, go back to **OAuth consent screen** and press
> **Publish app**. For a single-account internal tool you can stay unverified;
> the token then stops expiring.

### 4. Create the OAuth client

1. **APIs & Services → Credentials → Create Credentials → OAuth client ID**
2. Application type: **Web application**
3. Name: `Finance Academy Server`
4. Under **Authorised redirect URIs** → *Add URI*:
   ```
   https://developers.google.com/oauthplayground
   ```
5. **Create** → copy the **Client ID** and **Client secret**

### 5. Mint the refresh token

1. Open <https://developers.google.com/oauthplayground>
2. Click the **gear icon** (top right) → tick **Use your own OAuth credentials**
3. Paste the Client ID and Client secret → close the panel
4. In the left list, scroll to **Google Calendar API v3** and tick:
   ```
   https://www.googleapis.com/auth/calendar
   ```
5. **Authorise APIs** → sign in as the tutor → allow (click through the
   "Google hasn't verified this app" warning via *Advanced → Go to …*)
6. Back on the playground, click **Exchange authorisation code for tokens**
7. Copy the **Refresh token** (starts with `1//`)

### 6. Put them in `.env.local`

```bash
GOOGLE_CLIENT_ID=1234567890-abcdef.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-xxxxxxxxxxxxxxxx
GOOGLE_REFRESH_TOKEN=1//0gxxxxxxxxxxxxxxxxxxxx
GOOGLE_CALENDAR_ID=primary
GOOGLE_REDIRECT_URI=https://developers.google.com/oauthplayground
```

`GOOGLE_REDIRECT_URI` must match step 4 exactly, or the token exchange is
rejected.

### 7. Test it

1. Restart the dev server (env changes are only read at boot)
2. `curl http://localhost:3000/api/status` → `googleCalendar.configured: true`
3. Go to `/book`, complete a booking with a **real email address you can open**
4. Expect all four of these:
   - the confirmation screen shows a `meet.google.com/xxx-xxxx-xxx` link, and the
     badge reads **Confirmed** rather than **Confirmed · demo mode**
   - the event appears on the tutor's Google Calendar
   - an invite email arrives at the student's address
   - that time slot disappears from the calendar step on the next booking

**If it stays in demo mode**, the server console prints the reason. The usual
causes: `invalid_grant` (token expired because the app is still in Testing, or
the redirect URI does not match), or the Calendar API not enabled on the project.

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

Do Google first. It is the part that actually has to work in front of the client,
and it can be tested entirely on `localhost` with no tunnel. PayHere can stay in
simulated mode for the demo without anything looking broken.

## One thing to add before taking real money

`/api/payhere/notify` verifies PayHere's signature and logs the result, but there
is no database yet, so paid orders are not persisted. Right now the booking is
created from the browser's success callback. Before going live, store the order
in that route and create the calendar event from there, so a closed browser tab
cannot lose a paid booking.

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
