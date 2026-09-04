import type { Metadata } from "next";
import { desc, eq } from "drizzle-orm";
import {
  BookOpen,
  CalendarDays,
  CircleAlert,
  CircleCheck,
  Clock3,
  GraduationCap,
  Mail,
  MessageSquare,
  ShieldCheck,
} from "lucide-react";
import { ReportedContentNotice } from "@/components/chat/reported-content-notice";
import { UnreadBadge } from "@/components/chat/unread-badge";
import { PageHero } from "@/components/layout/page-hero";
import { Button, ButtonLink } from "@/components/ui/button";
import { Notice, Panel, Row, Rows } from "@/components/ui/panel";
import { bookingCountsForStudent } from "@/lib/booking-queries";
import { unreadTotalForStudent } from "@/lib/chat/queries";
import { getDb } from "@/lib/db";
import { ordersForStudent } from "@/lib/order-queries";
import { consents } from "@/lib/db/schema";
import { ageInYears, parseDateOfBirth } from "@/lib/age";
import { logoutAction } from "@/lib/auth-actions";
import { canBook, requireUser } from "@/lib/session";

export const metadata: Metadata = {
  title: "Your account",
  robots: { index: false, follow: false },
};

export default async function AccountPage() {
  const user = await requireUser("/account");

  const db = getDb();
  const consent = db
    ? (
        await db
          .select()
          .from(consents)
          .where(eq(consents.userId, user.id))
          .orderBy(desc(consents.createdAt))
          .limit(1)
      )[0]
    : undefined;

  const bookings = await bookingCountsForStudent(user.id);
  const unread = await unreadTotalForStudent(user.id);
  const orders = await ordersForStudent(user.id);

  const dob = user.dateOfBirth ? parseDateOfBirth(user.dateOfBirth) : null;
  const age = dob ? ageInYears(dob) : null;
  const restricted = user.status === "restricted";
  const suspended = user.status === "suspended";

  return (
    <>
      <PageHero
        eyebrow="Your account"
        title={`Hello, ${user.name.split(/\s+/)[0]}`}
        copy="Your profile, what your account can do today, and the roles it holds."
        breadcrumb="Account"
      />

      <section className="py-16 lg:py-20">
        <div className="container-site">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="grid gap-6">
              {suspended ? (
                <Notice
                  tone="warn"
                  icon={CircleAlert}
                  title="This account is suspended"
                >
                  Booking, messaging and lessons are closed while we look into it. Reply to any email from us and we will explain where things stand.
                </Notice>
              ) : restricted ? (
                <Notice
                  tone="warn"
                  icon={Clock3}
                  title="Waiting on a parent or guardian"
                >
                  {consent?.parentEmail
                      ? `We have emailed ${consent.parentEmail} a link to approve this account. Until they do, you can browse the site, but booking a lesson, messaging a teacher and joining a lesson stay switched off.`
                      : "We need a parent or guardian to approve this account before booking, messaging and lessons open up."}
                </Notice>
              ) : canBook(user) ? (
                <Notice
                  tone="ok"
                  icon={CircleCheck}
                  title="Your account is active"
                >
                  You can book lessons, message teachers and join a lesson room.
                </Notice>
              ) : (
                /* Not a state signup can produce. It means a row reached the
                   database without a recorded consent, so say so plainly
                   rather than showing a green tick that is not earned. */
                <Notice
                  tone="warn"
                  icon={CircleAlert}
                  title="We still need to finish setting this up"
                >
                  Your consent details are not recorded, so booking, messaging and lessons stay switched off. Get in touch and we will sort it out.
                </Notice>
              )}

              {/* The in-app half of the HDCA notify step. Renders nothing when
                  there is nothing to say, so it is mounted unconditionally and
                  directly under the account-state notice, which is where a
                  reader already looks for "is anything wrong". */}
              <ReportedContentNotice userId={user.id} />

              <Panel title="Profile">
                <Rows>
                  <Row label="Name" value={user.name} />
                  <Row label="Email" value={user.email} />
                  <Row
                    label="Date of birth"
                    value={
                      user.dateOfBirth
                        ? `${formatDate(user.dateOfBirth)}${age !== null ? `, age ${age}` : ""}`
                        : "Not recorded"
                    }
                  />
                  {user.parentEmail ? (
                    <Row
                      label="Parent or guardian"
                      value={
                        user.parentName
                          ? `${user.parentName}, ${user.parentEmail}`
                          : user.parentEmail
                      }
                    />
                  ) : null}
                </Rows>
              </Panel>

              <Panel title="Consent">
                <Rows>
                  <Row
                    label="Type"
                    value={
                      consent?.kind === "parental"
                        ? "Parent or guardian approval"
                        : consent
                          ? "Self consent"
                          : "Not recorded"
                    }
                  />
                  <Row label="Status" value={consentLabel(user.consentStatus ?? consent?.status)} />
                  {consent?.respondedAt ? (
                    <Row label="Given" value={formatDateTime(consent.respondedAt)} />
                  ) : null}
                </Rows>
                <p className="pt-4 text-[0.85rem] leading-relaxed text-ink-500">
                  Consent covers the account itself, the information we collect to run it, and
                  lesson recording. Every lesson is recorded automatically for safety, kept for 30
                  days, then deleted.
                </p>
              </Panel>
            </div>

            <aside className="grid content-start gap-6">
              <Panel title="Roles">
                <Role
                  icon={GraduationCap}
                  label="Student"
                  active={user.isStudent !== false}
                  copy="Book lessons and message your teachers."
                />
                <Role
                  icon={ShieldCheck}
                  label="Teacher"
                  active={Boolean(user.isTeacher)}
                  copy={
                    user.isTeacher
                      ? "Set your lessons and prices, and be found by students."
                      : "Teaching is a separate application, open to anyone 18 or over."
                  }
                />
                {user.isAdmin ? (
                  <Role icon={ShieldCheck} label="Admin" active copy="Access to the admin panel." />
                ) : null}
              </Panel>

              {/* The way into the bookings pages. It has to live here: the site
                  header is a client component and the session cookie is
                  httpOnly, so the header cannot tell whether anybody is signed
                  in, and a permanent "Your bookings" link would send signed-out
                  visitors to a login screen for no stated reason. */}
              <div className="rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)]">
                <p className="flex items-center gap-2 text-[0.9rem] font-semibold text-ink-900">
                  <CalendarDays className="size-4 text-brand-600" />
                  Your bookings
                </p>
                <p className="mt-2 text-[0.85rem] leading-relaxed text-ink-500">
                  {bookings.upcoming > 0
                    ? `${bookings.upcoming} ${bookings.upcoming === 1 ? "lesson" : "lessons"} coming up. Change a time or cancel from here.`
                    : bookings.past > 0
                      ? "Nothing coming up. Your earlier lessons are still here."
                      : "Nothing booked yet. Find a teacher and pick a time that suits you."}
                </p>
                <ButtonLink
                  /* An empty bookings page is a dead end, so somebody with
                     nothing booked is sent where they can do something. */
                  href={bookings.upcoming + bookings.past > 0 ? "/account/bookings" : "/teachers"}
                  variant="outline"
                  size="sm"
                  className="mt-4 w-full"
                >
                  {bookings.upcoming + bookings.past > 0 ? "See your bookings" : "Find a teacher"}
                </ButtonLink>
              </div>

              {/* S9. Same reasoning as the bookings card above: the header
                  cannot tell whether anybody is signed in, so this is the
                  only place a permanent "Your orders" link can honestly go. */}
              <div className="rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)]">
                <p className="flex items-center gap-2 text-[0.9rem] font-semibold text-ink-900">
                  <BookOpen className="size-4 text-brand-600" />
                  Your orders
                </p>
                <p className="mt-2 text-[0.85rem] leading-relaxed text-ink-500">
                  {orders.length > 0
                    ? `${orders.length} ${orders.length === 1 ? "course" : "courses"} bought so far.`
                    : "Nothing bought yet. Choose a course and how many hours you would like."}
                </p>
                <ButtonLink
                  href={orders.length > 0 ? "/account/orders" : "/courses"}
                  variant="outline"
                  size="sm"
                  className="mt-4 w-full"
                >
                  {orders.length > 0 ? "See your orders" : "Browse courses"}
                </ButtonLink>
              </div>

              {/* Messages sit beside bookings for the same reason bookings sit
                  here at all: the header cannot tell whether anybody is signed
                  in, so this aside is the only honest place to put a way into
                  something that only exists for people who are. */}
              <div className="rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)]">
                <p className="flex items-center gap-2 text-[0.9rem] font-semibold text-ink-900">
                  <MessageSquare className="size-4 text-brand-600" />
                  Your messages
                  <UnreadBadge count={unread} className="ml-auto" />
                </p>
                <p className="mt-2 text-[0.85rem] leading-relaxed text-ink-500">
                  {unread > 0
                    ? `${unread} ${unread === 1 ? "message is" : "messages are"} waiting for you.`
                    : "Talk to a teacher about a lesson you have booked, or about a plan you have asked them for."}
                </p>
                <ButtonLink
                  href="/account/messages"
                  variant="outline"
                  size="sm"
                  className="mt-4 w-full"
                >
                  {unread > 0 ? "Read your messages" : "Open your messages"}
                </ButtonLink>
              </div>

              {/* The way into the teaching application. It lives here rather
                  than in the main nav, which speaks to students and the
                  parents paying for lessons. */}
              <div className="rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)]">
                <p className="flex items-center gap-2 text-[0.9rem] font-semibold text-ink-900">
                  <GraduationCap className="size-4 text-brand-600" />
                  {user.isTeacher ? "Your teaching" : "Teach with us"}
                </p>
                <p className="mt-2 text-[0.85rem] leading-relaxed text-ink-500">
                  {user.isTeacher
                    ? "Your profile, your lessons and what students can see."
                    : "Qualified in Commerce, Accounting or Economics? Apply to teach on Lemon Learning."}
                </p>
                <ButtonLink
                  href={user.isTeacher ? "/teacher" : "/account/teach"}
                  variant="outline"
                  size="sm"
                  className="mt-4 w-full"
                >
                  {user.isTeacher ? "Open the teaching area" : "See what is involved"}
                </ButtonLink>
              </div>

              <div className="rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)]">
                <p className="flex items-center gap-2 text-[0.9rem] font-semibold text-ink-900">
                  <Mail className="size-4 text-brand-600" /> Need a hand?
                </p>
                <p className="mt-2 text-[0.85rem] leading-relaxed text-ink-500">
                  Reply to any email from us, or use the contact page and we will pick it up.
                </p>
              </div>

              <form action={logoutAction}>
                <Button type="submit" variant="outline" size="md" className="w-full">
                  Sign out
                </Button>
              </form>
            </aside>
          </div>
        </div>
      </section>
    </>
  );
}

/* ── Small pieces, local to this page ───────────────────────────────────── */

type IconType = typeof CircleCheck;

function Role({
  icon: Icon,
  label,
  active,
  copy,
}: {
  icon: IconType;
  label: string;
  active: boolean;
  copy: string;
}) {
  return (
    <div className="flex gap-3 py-3 first:pt-0">
      <Icon className={active ? "mt-0.5 size-4 shrink-0 text-brand-600" : "mt-0.5 size-4 shrink-0 text-ink-300"} />
      <div>
        <p className={active ? "text-[0.9rem] font-semibold text-ink-900" : "text-[0.9rem] font-semibold text-ink-400"}>
          {label}
          {active ? "" : ", not yet"}
        </p>
        <p className="mt-1 text-[0.82rem] leading-relaxed text-ink-500">{copy}</p>
      </div>
    </div>
  );
}

function consentLabel(status: string | null | undefined) {
  switch (status) {
    case "approved":
      return "Approved";
    case "pending":
      return "Waiting for a parent or guardian";
    case "declined":
      return "Declined";
    case "expired":
      return "Expired";
    default:
      return "Not recorded";
  }
}

function formatDate(iso: string) {
  const date = parseDateOfBirth(iso);
  if (!date) return iso;
  return date.toLocaleDateString("en-NZ", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

function formatDateTime(value: Date) {
  return value.toLocaleString("en-NZ", { dateStyle: "medium", timeStyle: "short" });
}
