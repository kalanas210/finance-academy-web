import type { Metadata } from "next";
import { desc, eq } from "drizzle-orm";
import { CircleAlert, CircleCheck, Clock3, GraduationCap, Mail, ShieldCheck } from "lucide-react";
import { PageHero } from "@/components/layout/page-hero";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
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
                  copy="Booking, messaging and lessons are closed while we look into it. Reply to any email from us and we will explain where things stand."
                />
              ) : restricted ? (
                <Notice
                  tone="warn"
                  icon={Clock3}
                  title="Waiting on a parent or guardian"
                  copy={
                    consent?.parentEmail
                      ? `We have emailed ${consent.parentEmail} a link to approve this account. Until they do, you can browse the site, but booking a lesson, messaging a teacher and joining a lesson stay switched off.`
                      : "We need a parent or guardian to approve this account before booking, messaging and lessons open up."
                  }
                />
              ) : canBook(user) ? (
                <Notice
                  tone="ok"
                  icon={CircleCheck}
                  title="Your account is active"
                  copy="You can book lessons, message teachers and join a lesson room."
                />
              ) : (
                /* Not a state signup can produce. It means a row reached the
                   database without a recorded consent, so say so plainly
                   rather than showing a green tick that is not earned. */
                <Notice
                  tone="warn"
                  icon={CircleAlert}
                  title="We still need to finish setting this up"
                  copy="Your consent details are not recorded, so booking, messaging and lessons stay switched off. Get in touch and we will sort it out."
                />
              )}

              <Panel title="Profile">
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
                      user.parentName ? `${user.parentName}, ${user.parentEmail}` : user.parentEmail
                    }
                  />
                ) : null}
              </Panel>

              <Panel title="Consent">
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
                  copy="Teaching is a separate application, opening soon."
                />
                {user.isAdmin ? (
                  <Role icon={ShieldCheck} label="Admin" active copy="Access to the admin panel." />
                ) : null}
              </Panel>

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

function Notice({
  tone,
  icon: Icon,
  title,
  copy,
}: {
  tone: "ok" | "warn";
  icon: IconType;
  title: string;
  copy: string;
}) {
  const warn = tone === "warn";
  return (
    <div
      className={
        warn
          ? "flex gap-4 rounded-2xl border border-accent-200 bg-accent-50 p-6"
          : "flex gap-4 rounded-2xl border border-brand-200 bg-brand-50 p-6"
      }
    >
      <Icon className={warn ? "mt-0.5 size-5 shrink-0 text-accent-600" : "mt-0.5 size-5 shrink-0 text-brand-600"} />
      <div>
        <h2 className="text-[1.0625rem] font-semibold text-ink-900">{title}</h2>
        <p className="mt-1.5 text-[0.9rem] leading-relaxed text-ink-700">{copy}</p>
      </div>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)] sm:p-8">
      <h2 className="text-[1.125rem]">{title}</h2>
      <div className="mt-5 divide-y divide-line">{children}</div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3 first:pt-0">
      <span className="text-[0.85rem] font-semibold text-ink-700">{label}</span>
      <span className="text-[0.9375rem] text-ink-900">{value}</span>
    </div>
  );
}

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
