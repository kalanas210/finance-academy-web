import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { desc, eq } from "drizzle-orm";
import {
  ArrowRight,
  BookOpen,
  BookOpenCheck,
  CalendarDays,
  CircleAlert,
  CircleCheck,
  Clock3,
  FileCheck2,
  GraduationCap,
  Headphones,
  LockKeyhole,
  Mail,
  MessageSquare,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { ReportedContentNotice } from "@/components/chat/reported-content-notice";
import { Button, ButtonLink } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import { unreadTotalForStudent } from "@/lib/chat/queries";
import { getDb } from "@/lib/db";
import { ordersForStudent } from "@/lib/order-queries";
import { consents } from "@/lib/db/schema";
import { ageInYears, parseDateOfBirth } from "@/lib/age";
import { logoutAction } from "@/lib/auth-actions";
import { canBook, requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";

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

  const unread = await unreadTotalForStudent(user.id);
  const orders = await ordersForStudent(user.id);

  const dob = user.dateOfBirth ? parseDateOfBirth(user.dateOfBirth) : null;
  const age = dob ? ageInYears(dob) : null;
  const restricted = user.status === "restricted";
  const suspended = user.status === "suspended";
  const accountReady = canBook(user);
  const firstName = user.name.trim().split(/\s+/)[0] || "there";
  const initials =
    user.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "LL";
  /* Two roles, not three. A public account is a student, a teacher, or both, and
     since S13 it cannot be an administrator at all: administrators are rows in
     `admin_users` behind their own Better Auth instance, with no `user` row and
     nothing on this page to count. Leaving `user.isAdmin` in this sum would have
     counted a column that no longer answers a question about privileges - the
     `user.is_admin` column still exists, but it is historical and nothing reads
     it for authorisation. The tile it used to add is gone with it, below. */
  const roleCount = [user.isStudent !== false, user.isTeacher].filter(Boolean).length;
  const accountState = suspended
    ? { label: "Suspended", detail: "Action required", tone: "warn" as const }
    : restricted
      ? { label: "Awaiting approval", detail: "Guardian consent", tone: "warn" as const }
      : accountReady
        ? { label: "Active account", detail: "Everything is ready", tone: "ok" as const }
        : { label: "Setup incomplete", detail: "Contact support", tone: "warn" as const };

  return (
    <main className="min-h-screen bg-canvas">
      <section className="relative overflow-hidden bg-pine-950 pb-24 pt-[112px] text-white lg:pb-28 lg:pt-[132px]">
        <div className="bg-grid absolute inset-0 opacity-35" />
        <div className="absolute -right-28 -top-32 size-[32rem] rounded-full border-[5rem] border-white/[0.025]" />
        <div className="absolute bottom-0 left-[8%] h-48 w-48 rounded-full bg-brand-500/15 blur-3xl" />
        <div className="absolute right-[14%] top-20 h-40 w-40 rounded-full bg-accent-400/10 blur-3xl" />

        <div className="container-site relative">
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[0.78rem] text-white/55">
            <Link href="/" className="transition-colors hover:text-white">
              Home
            </Link>
            <span aria-hidden="true">/</span>
            <span className="text-white/85">Account</span>
          </nav>

          <div className="mt-9 flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
            <div className="flex min-w-0 items-center gap-5 sm:gap-7">
              <div className="relative shrink-0">
                <div className="flex size-20 items-center justify-center rounded-2xl border border-white/15 bg-white/10 text-2xl font-semibold tracking-[-0.04em] text-white shadow-2xl backdrop-blur-sm sm:size-24 sm:text-3xl">
                  {initials}
                </div>
                <span
                  className={cn(
                    "absolute -bottom-1 -right-1 flex size-7 items-center justify-center rounded-full border-[3px] border-pine-950",
                    accountState.tone === "ok" ? "bg-brand-400" : "bg-accent-400",
                  )}
                >
                  {accountState.tone === "ok" ? (
                    <CircleCheck className="size-3.5 text-white" aria-hidden="true" />
                  ) : (
                    <Clock3 className="size-3.5 text-pine-950" aria-hidden="true" />
                  )}
                </span>
              </div>

              <div className="min-w-0">
                <p className="flex items-center gap-2 text-[0.76rem] font-semibold uppercase tracking-[0.14em] text-accent-300">
                  <span className="h-px w-5 bg-accent-300" />
                  Personal workspace
                </p>
                <h1 className="mt-3 text-[clamp(1.85rem,7.5vw,3.5rem)] font-semibold leading-[1.04] tracking-[-0.045em] text-white">
                  Welcome back, {firstName}
                </h1>
                <p className="mt-3 max-w-2xl text-[0.95rem] leading-relaxed text-white/65 sm:text-base">
                  Manage your learning, conversations and account information in one place.
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-3 rounded-xl border border-white/10 bg-white/[0.07] px-4 py-3.5 backdrop-blur-sm">
              <span
                className={cn(
                  "size-2.5 rounded-full",
                  accountState.tone === "ok" ? "bg-brand-300 shadow-[0_0_0_4px_rgba(131,192,150,.12)]" : "bg-accent-300",
                )}
              />
              <div>
                <p className="text-[0.82rem] font-semibold text-white">{accountState.label}</p>
                <p className="mt-0.5 text-[0.72rem] text-white/50">{accountState.detail}</p>
              </div>
            </div>
          </div>

          <div className="mt-10 grid grid-cols-2 overflow-hidden rounded-xl border border-white/10 bg-white/[0.055] backdrop-blur-sm lg:grid-cols-4">
            <DashboardMetric icon={BookOpenCheck} label="Courses purchased" value={String(orders.length)} />
            <DashboardMetric icon={MessageSquare} label="Unread messages" value={String(unread)} highlight={unread > 0} />
            <DashboardMetric icon={ShieldCheck} label="Active roles" value={String(roleCount)} />
            <DashboardMetric icon={FileCheck2} label="Consent status" value={consentLabel(user.consentStatus ?? consent?.status)} />
          </div>
        </div>
      </section>

      <section className="relative z-10 -mt-12 pb-20 lg:-mt-14 lg:pb-28">
        <div className="container-site">
          <div className="mb-6 grid gap-4">
            {suspended ? (
              <Notice tone="warn" icon={CircleAlert} title="This account is suspended">
                Booking, messaging and lessons are closed while we look into it. Reply to any email
                from us and we will explain where things stand.
              </Notice>
            ) : restricted ? (
              <Notice tone="warn" icon={Clock3} title="Waiting on a parent or guardian">
                {consent?.parentEmail
                  ? `We have emailed ${consent.parentEmail} a link to approve this account. Until they do, booking, messaging and lessons stay switched off.`
                  : "We need a parent or guardian to approve this account before booking, messaging and lessons open up."}
              </Notice>
            ) : accountReady ? (
              <Notice tone="ok" icon={CircleCheck} title="Your account is ready">
                You can book lessons, message teachers and join your lesson room.
              </Notice>
            ) : (
              <Notice tone="warn" icon={CircleAlert} title="We still need to finish setting this up">
                Your consent details are not recorded, so booking, messaging and lessons stay
                switched off. Get in touch and we will sort it out.
              </Notice>
            )}
            <ReportedContentNotice userId={user.id} />
          </div>

          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_370px]">
            <div className="grid gap-6">
              <AccountCard
                icon={UserRound}
                eyebrow="Personal details"
                title="Your profile"
                copy="The information connected to your Lemon Learning account."
              >
                <dl className="grid gap-3 sm:grid-cols-2">
                  <ProfileField label="Full name" value={user.name} />
                  <ProfileField label="Email address" value={user.email} icon={Mail} />
                  <ProfileField
                    label="Date of birth"
                    value={
                      user.dateOfBirth
                        ? `${formatDate(user.dateOfBirth)}${age !== null ? ` · Age ${age}` : ""}`
                        : "Not recorded"
                    }
                    icon={CalendarDays}
                  />
                  {user.parentEmail ? (
                    <ProfileField
                      label="Parent or guardian"
                      value={user.parentName ? `${user.parentName} · ${user.parentEmail}` : user.parentEmail}
                      icon={ShieldCheck}
                    />
                  ) : (
                    <ProfileField label="Account type" value="Independent learner" icon={GraduationCap} />
                  )}
                </dl>
              </AccountCard>

              <AccountCard
                icon={FileCheck2}
                eyebrow="Privacy and safety"
                title="Consent"
                copy="A clear record of the permission attached to this account."
              >
                <dl className="grid gap-3 sm:grid-cols-3">
                  <ProfileField
                    label="Consent type"
                    value={
                      consent?.kind === "parental"
                        ? "Parent or guardian"
                        : consent
                          ? "Self consent"
                          : "Not recorded"
                    }
                  />
                  <ProfileField
                    label="Status"
                    value={consentLabel(user.consentStatus ?? consent?.status)}
                    state={(user.consentStatus ?? consent?.status) === "approved" ? "ok" : "neutral"}
                  />
                  <ProfileField
                    label="Date given"
                    value={consent?.respondedAt ? formatDateTime(consent.respondedAt) : "Not recorded"}
                  />
                </dl>

                <div className="mt-5 flex gap-3 rounded-xl border border-line bg-canvas-2 p-4 sm:p-5">
                  <LockKeyhole className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden="true" />
                  <p className="text-[0.82rem] leading-relaxed text-ink-500">
                    Consent covers your account, the information needed to run it, and lesson
                    recording. Recordings are kept securely for 30 days, then deleted.
                  </p>
                </div>
              </AccountCard>

              <AccountCard
                icon={ShieldCheck}
                eyebrow="Permissions"
                title="Account roles"
                copy="The areas and tools currently available to you."
              >
                <div className="grid gap-3 md:grid-cols-2">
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
                        ? "Manage your profile, lessons and pricing."
                        : "Apply separately to teach with Lemon Learning."
                    }
                  />
                  {/* An "Administrator" tile used to sit here, offering to open
                      the administration workspace. It is deleted rather than
                      hidden: this account cannot open that workspace, because
                      the panel now answers to a different session entirely, so
                      the tile would advertise a door that will not let the
                      reader through. Somebody who is both would sign in to the
                      panel separately, and their student account has nothing to
                      say about it. */}
                </div>
              </AccountCard>
            </div>

            <aside className="grid content-start gap-4 xl:sticky xl:top-28">
              <div className="rounded-2xl border border-line bg-white p-5 shadow-[var(--shadow-lift)] sm:p-6">
                <div className="mb-5 flex items-center justify-between">
                  <div>
                    <p className="text-[0.72rem] font-semibold uppercase tracking-[0.12em] text-brand-600">
                      Quick access
                    </p>
                    <h2 className="mt-1.5 text-[1.2rem]">Continue learning</h2>
                  </div>
                  <span className="flex size-10 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </span>
                </div>

                <div className="grid gap-3">
                  <ActionCard
                    icon={BookOpen}
                    title="Your orders"
                    copy={orders.length > 0 ? `${orders.length} ${orders.length === 1 ? "course" : "courses"} purchased` : "Browse courses and learning hours"}
                    href={orders.length > 0 ? "/account/orders" : "/courses"}
                    badge={orders.length > 0 ? String(orders.length) : undefined}
                  />
                  <ActionCard
                    icon={MessageSquare}
                    title="Your messages"
                    copy={unread > 0 ? `${unread} ${unread === 1 ? "message" : "messages"} waiting` : "Talk with your teachers"}
                    href="/account/messages"
                    badge={unread > 0 ? String(unread) : undefined}
                  />
                  <ActionCard
                    icon={GraduationCap}
                    title={user.isTeacher ? "Teaching area" : "Teach with us"}
                    copy={user.isTeacher ? "Manage your lessons and profile" : "Explore the teacher application"}
                    href={user.isTeacher ? "/teacher" : "/account/teach"}
                  />
                </div>
              </div>

              <div className="rounded-2xl border border-line bg-canvas-2 p-5 sm:p-6">
                <Headphones className="size-5 text-brand-600" aria-hidden="true" />
                <h2 className="mt-4 text-base">Need a hand?</h2>
                <p className="mt-2 text-[0.82rem] leading-relaxed text-ink-500">
                  Our team is here if you need help with your account or lessons.
                </p>
                <ButtonLink href="/contact" variant="outline" size="sm" className="mt-4 w-full">
                  Contact support
                </ButtonLink>
              </div>

              <form action={logoutAction}>
                <Button type="submit" variant="outline" size="md" className="w-full bg-transparent">
                  Sign out
                </Button>
              </form>
            </aside>
          </div>
        </div>
      </section>
    </main>
  );
}

/* ── Small pieces, local to this page ───────────────────────────────────── */

type IconType = typeof CircleCheck;

function DashboardMetric({
  icon: Icon,
  label,
  value,
  highlight = false,
}: {
  icon: IconType;
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <div className="flex items-center gap-3 border-b border-white/10 px-4 py-4 [&:nth-child(n+3)]:border-b-0 [&:nth-child(odd)]:border-r sm:px-5 lg:border-b-0 lg:border-r lg:last:border-r-0">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.08] text-accent-300">
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <p className="text-[0.69rem] font-medium uppercase tracking-[0.09em] text-white/45">{label}</p>
        <p className={cn("mt-0.5 text-lg font-semibold text-white", highlight && "text-accent-300")}>{value}</p>
      </div>
    </div>
  );
}

function AccountCard({
  icon: Icon,
  eyebrow,
  title,
  copy,
  children,
}: {
  icon: IconType;
  eyebrow: string;
  title: string;
  copy: string;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-white shadow-[var(--shadow-card)]">
      <header className="flex items-start gap-4 border-b border-line bg-[linear-gradient(110deg,var(--color-canvas-2),white_70%)] px-5 py-5 sm:px-7 sm:py-6">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-brand-100 bg-brand-50 text-brand-700 shadow-sm">
          <Icon className="size-[18px]" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="text-[0.7rem] font-semibold uppercase tracking-[0.12em] text-brand-600">{eyebrow}</p>
          <h2 className="mt-1 text-[1.2rem]">{title}</h2>
          <p className="mt-1 text-[0.82rem] leading-relaxed text-ink-500">{copy}</p>
        </div>
      </header>
      <div className="p-5 sm:p-7">{children}</div>
    </section>
  );
}

function ProfileField({
  label,
  value,
  icon: Icon,
  state = "neutral",
}: {
  label: string;
  value: ReactNode;
  icon?: IconType;
  state?: "neutral" | "ok";
}) {
  return (
    <div className="min-w-0 rounded-xl border border-line bg-canvas/55 px-4 py-3.5 sm:px-5 sm:py-4">
      <dt className="flex items-center gap-1.5 text-[0.7rem] font-semibold uppercase tracking-[0.09em] text-ink-400">
        {Icon ? <Icon className="size-3.5 text-brand-600" aria-hidden="true" /> : null}
        {label}
      </dt>
      <dd className="mt-2 flex items-center gap-2 break-words text-[0.92rem] font-semibold leading-relaxed text-ink-900">
        {state === "ok" ? <CircleCheck className="size-4 shrink-0 text-brand-500" aria-hidden="true" /> : null}
        {value}
      </dd>
    </div>
  );
}

function ActionCard({
  icon: Icon,
  title,
  copy,
  href,
  badge,
}: {
  icon: IconType;
  title: string;
  copy: string;
  href: string;
  badge?: string;
}) {
  return (
    <Link
      href={href}
      className="group flex items-center gap-3 rounded-xl border border-line bg-canvas/50 p-3.5 transition-all duration-200 hover:-translate-y-0.5 hover:border-brand-300 hover:bg-brand-50/60 hover:shadow-[var(--shadow-card)]"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-line bg-white text-brand-700 transition-colors group-hover:border-brand-200">
        <Icon className="size-[18px]" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-[0.86rem] font-semibold text-ink-900">
          {title}
          {badge ? (
            <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-accent-300 px-1.5 py-0.5 text-[0.65rem] font-bold text-pine-950">
              {badge}
            </span>
          ) : null}
        </span>
        <span className="mt-0.5 block truncate text-[0.75rem] text-ink-500">{copy}</span>
      </span>
      <ArrowRight className="size-4 shrink-0 text-ink-300 transition-all group-hover:translate-x-0.5 group-hover:text-brand-600" aria-hidden="true" />
    </Link>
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
    <div
      className={cn(
        "flex gap-3 rounded-xl border p-4",
        active ? "border-brand-200 bg-brand-50/55" : "border-line bg-canvas/55",
      )}
    >
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-lg",
          active ? "bg-white text-brand-700 shadow-sm" : "bg-canvas-2 text-ink-300",
        )}
      >
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className={cn("text-[0.88rem] font-semibold", active ? "text-ink-900" : "text-ink-400")}>{label}</p>
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-[0.62rem] font-bold uppercase tracking-[0.07em]",
              active ? "bg-brand-100 text-brand-700" : "bg-canvas-2 text-ink-400",
            )}
          >
            {active ? "Active" : "Not active"}
          </span>
        </div>
        <p className="mt-1 text-[0.77rem] leading-relaxed text-ink-500">{copy}</p>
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
