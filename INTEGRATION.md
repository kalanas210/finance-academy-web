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
