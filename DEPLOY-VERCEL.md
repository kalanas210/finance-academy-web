# Deploying the client demo to Vercel

This is a **demonstration deployment**, and it is not the deployment this
project is built for. `LAUNCH.md` section 7 is: a self-managed OVHcloud VPS
running `docker-compose.yml` behind Cloudflare, one long-lived Node process,
a Postgres it owns, and a disk it can write to. `CLAUDE.md`'s stack section
says "not Vercel" and it still means it.

What this document is for is the one job Vercel is genuinely better at than
the VPS: putting a URL in front of the client so they can look at the UI
before go-live, without anybody provisioning a server first. Everything below
is arranged so that using it changes nothing about the VPS path — every
Vercel-specific behaviour in the code branches on `process.env.VERCEL`, which
only Vercel's own build and runtime set, or on an environment variable that
is unset everywhere else.

Read section 4 before showing anyone the link. Three flows behave differently
here, and it is better to say so first than to be asked.

---

## 1. What is already done

Nothing in the repository needs editing to deploy this. These are the four
places that already know about Vercel, listed so the next person does not go
looking for a missing config file.

- **`next.config.ts`** turns `output: "standalone"` off on Vercel. Standalone
  output changes how `.next/next-server.js.nft.json` is produced and Vercel's
  own build step fails without it. This predates this document.
- **`src/lib/db/index.ts`** takes the connection pool down to `max: 1` on
  Vercel, and turns prepared statements off when `DATABASE_URL` points at a
  transaction pooler (a `-pooler.` host, or `pgbouncer=true`). Both are wrong
  for one long-lived process and right for a hundred short-lived ones; off
  Vercel the numbers are exactly what they always were.
- **`src/lib/storage.ts`** reads `STORAGE_ROOT`, defaulting to `web/var/`.
- **`vercel.json`** gives the chat SSE route a 60 second `maxDuration`. The
  stream is meant to be long-lived, the platform will cut it, and the browser
  reconnects and polls in between — see section 4.

The git repository root is `web/`, so Vercel's **Root Directory** setting can
be left alone. This is worth checking rather than assuming if the repository
layout ever changes: the project root in this working tree is the parent
directory, and it is not the thing that is version controlled.

## 2. Deploy

1. **Push the branch.** The pivot lives on `pivot-v2-admin-booking` and has
   never been pushed. Push it and point the Vercel project's production
   branch at it, or merge to `main` first — either is fine, but decide which,
   because a Vercel project deploys its production branch and ignores the
   rest apart from preview builds.

2. **Import the repository** at vercel.com. Framework detection finds Next.js
   and the build command is the default `next build`. Do not override it.

3. **Add a Postgres.** Storage → Create → Neon (or Supabase). Both inject
   `DATABASE_URL` into every environment automatically, which is the only
   reason to add it through Vercel's own integration rather than pasting a
   connection string. Take the **pooled** endpoint if offered — `max: 1` per
   instance is still a connection per instance, and the free tiers are not
   generous. `src/lib/db/index.ts` detects a pooler from the URL and turns
   prepared statements off by itself.

4. **Set the environment variables** in Settings → Environment Variables:

   | Variable | Value |
   |---|---|
   | `BETTER_AUTH_SECRET` | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
   | `ADMIN_BETTER_AUTH_SECRET` | the same command, run again — a **different** value |
   | `BETTER_AUTH_URL` | the deployment's own origin, e.g. `https://lemon-learning.vercel.app` |
   | `NEXT_PUBLIC_SITE_URL` | the same origin |
   | `STORAGE_ROOT` | `/tmp/lemon-storage` |

   Leave `STRIPE_*`, `RESEND_API_KEY`, `GOOGLE_*` and `GEO_COUNTRY_HEADER`
   unset. Every integration in this app degrades to a clearly labelled
   simulated or unconfigured mode when its key is missing — that is a stack
   rule, not a demo hack — and for a demo that is what you want. Section 4
   says what each one looks like on screen.

   `BETTER_AUTH_URL` and `NEXT_PUBLIC_SITE_URL` are the two that will bite if
   they are wrong or missing: the first breaks sign-in on any origin but
   localhost, and the second puts `http://localhost:3000` inside the parental
   consent link, which is the one email a 13-15 signup cannot proceed without.
   A Vercel **preview** deployment gets a different hostname on every commit,
   so pin the demo to the production URL and give the client that link, not a
   preview one.

5. **Deploy**, then run the migrations from a local shell against the same
   database. Nothing on Vercel runs them — there is no `migrate` service here
   the way `docker-compose.yml` has one, and a build step that migrates would
   run on every preview commit against production data:

   ```bash
   # web/, with DATABASE_URL set to the Neon/Supabase connection string.
   # Use the DIRECT (non-pooled) endpoint if the provider gives you both:
   # DDL through a transaction pooler is asking for trouble.
   npm run db:migrate
   ```

6. **Create an administrator**, against that same database. There is no
   seeded admin password and the panel cannot make its own first account:

   ```bash
   npm run admin
   ```

7. **Optionally seed the shop window**, so `/teachers` is not empty:

   ```bash
   npm run seed:mock
   ```

   These six carry no password row, so none of them can be signed in as, and
   they are labelled "Example profile" on the public pages. `LAUNCH.md`
   section 5 is the reminder to delete them before a real launch.

## 3. Redeploying

Push to the production branch. That is the whole procedure; there is no
`LAUNCH.md` 7.3 equivalent here. Migrations are still the exception: a commit
that adds one needs `npm run db:migrate` run by hand against the demo
database, exactly as in step 5, and it is worth doing that **before** pushing
the code that expects it.

## 4. What behaves differently here, and what to say about it

None of the following is broken. Each is a documented degrade-gracefully path
that a keyless install takes anywhere, or a consequence of the platform
rather than of the code. They are listed because the client will click on at
least two of them.

- **Payments are simulated.** With no Stripe keys, checkout runs the labelled
  simulated path: it says on screen that no money moves, and it still creates
  a real order through the same server-side code a live payment uses. Bank
  transfer works fully, because it never involved a payment provider — the
  slip upload is the exception below.
- **Uploaded files do not persist.** Teacher documents, profile photos and
  bank transfer slips are written to `/tmp`, which belongs to one function
  instance and is discarded when it recycles. An upload succeeds and the
  admin queue shows the row; opening the file later may 404. The database row
  outlives the file, which the viewer route already handles because a backup
  restore can produce the same state. Demonstrate the upload, do not promise
  the file will be there tomorrow.
- **No email is sent.** With no `RESEND_API_KEY` the body is printed to the
  server log instead, which on Vercel means the deployment's Runtime Logs.
  The parental consent link for a 13-15 signup is in there, and reading it out
  of the logs is the only way to complete that flow on this deployment.
- **No Calendar event and no Meet link.** `/admin/settings/google` says "not
  connected" and scheduling a session leaves `google_event_id` null, which is
  the designed unconfigured behaviour and not an error. Connecting it for real
  needs a Google Cloud OAuth client whose authorised redirect URI is this
  deployment's own `/api/admin/google/callback`, so it is a decision about
  which URL is permanent, not a checkbox.
- **Region detection falls back to `global`, so prices show in USD.** The
  region comes from a country header set by the proxy in front of the app —
  `cf-ipcountry` on the VPS, because Cloudflare is there. Vercel sets
  `x-vercel-ip-country` instead, so setting `GEO_COUNTRY_HEADER` to that
  switches detection on if the client wants to see it work. Leaving it unset
  is also fine: the region switcher in the nav still works, and every regional
  landing page (`/nz`, `/au`, `/lk`, `/global`) is directly reachable.
- **Chat reconnects every minute.** The SSE stream is capped at 60 seconds by
  the platform. `use-chat-stream.ts` already polls whenever the stream is down
  and stops when it reopens, which is the same behaviour it has after any
  network blip, so messages arrive either way. Nothing to explain unless
  somebody is watching the network tab.

## 5. What must not be inferred from this working

A green demo on Vercel is not evidence the production deployment is ready,
and two of the things that make it easy here are the things `LAUNCH.md` spends
its length on: a database somebody backs up, and a disk that keeps files.
`INTEGRATION.md` Part 3's point still stands — a database backup alone does
not include uploaded documents — and on this deployment there is nothing to
back up in the first place.

The go-live path is still `LAUNCH.md`, and it is still owed its own pass: it
describes the Whereby/PayHere/PayPal-era deploy that S12 removed.
