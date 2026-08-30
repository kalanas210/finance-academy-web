# Finance Academy by Jayanath Perera

Marketing site + appointment booking for a one-to-one Commerce / Accounting /
Finance / CIMA coaching practice serving New Zealand, Australia and Sri Lanka.

Next.js 16 (App Router) · React 19 · Tailwind v4 · Motion · TypeScript.

```bash
npm install
npm run dev
```

Nothing needs configuring to run — with no environment variables the site works
end to end, including the full booking flow (simulated sandbox payment,
placeholder meeting link). Add credentials when you want the real thing.

---

## What is built

| Route            | Notes                                                                     |
| ---------------- | ------------------------------------------------------------------------- |
| `/`              | Hero carousel, credentials, about, course tabs, method, journey, packages, testimonials carousel, FAQ |
| `/about`         | Tutor bio, qualifications, areas of expertise, what students value        |
| `/courses`       | University / CIMA / Professional Development in full, pricing, FAQ        |
| `/testimonials`  | Featured quote, filterable grid, success stories, consent-first submission form |
| `/resources`     | Study-material library                                                     |
| `/contact`       | Contact details + enquiry form + FAQ                                       |
| `/book`          | Six-step booking wizard (see below)                                        |

### Booking flow

`Package → Date → Time → Details → Payment → Confirmation`

1. **Package** — the free 30-minute discovery session, four hour-blocks and four
   focused programmes. Prices live in [`src/lib/packages.ts`](src/lib/packages.ts)
   and are **placeholders** — edit that one file.
2. **Date** — a custom month calendar. Only days with genuine open slots are
   selectable; a dot marks availability.
3. **Time** — slots grouped Morning / Afternoon / Evening, already converted into
   the student's chosen time zone.
4. **Details** — name, email, phone, country, focus subject, notes, consent.
5. **Payment** — PayHere checkout (sandbox). With no merchant keys the step runs
   a simulated payment so the flow is always demonstrable.
6. **Confirmation** — booking reference, meeting link (copyable), *Add to Google
   Calendar* and a downloadable `.ics`.

### Where availability comes from

[`src/lib/availability.ts`](src/lib/availability.ts) is the single source of
truth. It declares the tutor's working hours **in the tutor's own time zone**,
plus minimum notice and how far ahead students may book:

```ts
export const TUTOR_TIMEZONE = "Pacific/Auckland";
export const workingHours = {
  0: [],                                    // Sunday closed
  1: [{ start: "17:00", end: "21:00" }],    // Mon–Thu evenings
  …
  6: [{ start: "09:00", end: "12:00" }, { start: "14:00", end: "18:00" }],
};
export const MIN_NOTICE_HOURS = 12;
export const BOOKING_HORIZON_DAYS = 60;
```

Candidate slots are generated from that, then anything already busy on the
tutor's Google Calendar is removed (when Google credentials are present).

---

## Configuration

Copy [`.env.example`](.env.example) to `.env.local`. Every value is optional.

### PayHere (sandbox → live)

```
PAYHERE_MERCHANT_ID=
PAYHERE_MERCHANT_SECRET=
PAYHERE_MODE=sandbox
```

Register the domain under **Settings → Domains & Credentials** in the PayHere
merchant portal first, or the checkout is rejected. The merchant secret never
reaches the browser — `/api/payhere/checkout` signs the order server-side and
returns only the hash. `/api/payhere/notify` verifies PayHere's `md5sig` before
trusting any payment; that route is the only trustworthy confirmation of
payment, so persist paid orders there once a database is added.

> On `localhost`, PayHere cannot reach `notify_url`. Local runs use the
> simulated-payment path — that is expected.

### Whereby (the lesson room)

```
WHEREBY_API_KEY=
WHEREBY_WEBHOOK_SECRET=
```

Setup steps are in `INTEGRATION.md` Part 1. Lessons run in a Whereby room
embedded in an auth-gated page on this site, and the only address anyone is ever
sent is `/lessons/<id>` on this domain. **There is no Google Meet link and no
Zoom link anywhere**; the `GOOGLE_*` variables are dead and nothing reads them.

Once the key is set, a paid booking:

- gets its own room, created after the payment is committed and healed on first
  view if that ever fails,
- records automatically, kept 30 days and then deleted, playable only by an
  admin and only through an audited link,
- writes attendance from the `room.client.joined` and `room.client.left`
  webhooks.

Until then the lesson page renders a clearly labelled placeholder saying no video
provider is configured, so nobody mistakes a stand-in for a real room.

---

## Editing content

Marketing copy is centralised — components hold no prose.

| File                        | Holds                                                                  |
| --------------------------- | ---------------------------------------------------------------------- |
| `src/lib/content.ts`        | Hero slides, credentials, courses, journey, testimonials, FAQ, resources |
| `src/lib/packages.ts`       | Packages, prices, session lengths                                       |
| `src/lib/site.ts`           | Name, email, phone, socials, navigation                                 |
| `src/lib/availability.ts`   | Working hours, notice period, booking horizon, time-zone options        |

Design tokens (colour, type, radius, shadow) are Tailwind v4 `@theme` variables
in `src/app/globals.css`.

---

## Still to wire up

- Contact and testimonial forms are UI-complete but do not send email yet — point
  them at a route handler using Resend or SendGrid.
- Testimonials are static; a CMS or database can replace `src/lib/content.ts`.
- Paid orders are not persisted — add that in `/api/payhere/notify`.
- Replace the placeholder email, phone and social URLs in `src/lib/site.ts`.
