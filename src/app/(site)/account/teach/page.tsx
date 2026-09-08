import type { Metadata } from "next";
import Link from "next/link";
import {
  CalendarClock,
  CircleCheck,
  Clock3,
  FileText,
  Globe,
  Info,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { PageHero } from "@/components/layout/page-hero";
import { ApplicationWizard } from "@/components/teachers/application-wizard";
import { StatusPill } from "@/components/teachers/status-pill";
import { Arrow, Button, ButtonLink } from "@/components/ui/button";
import { Empty, Notice, Panel, Row, Rows } from "@/components/ui/panel";
import { Reveal } from "@/components/ui/reveal";
import { ageInYears, parseDateOfBirth } from "@/lib/age";
import { requireUser } from "@/lib/session";
import { startApplicationAction } from "@/lib/teacher-actions";
import { documentsFor, eventsFor, profileForUser } from "@/lib/teacher-queries";
import {
  countryLabel,
  documentSpec,
  isEditable,
  MIN_TEACHER_AGE,
  missingDocuments,
  STATUS_COPY,
  STATUS_LABELS,
  type TeacherStatus,
} from "@/lib/teachers";

/**
 * Applying to teach.
 *
 * One route, four states: too young, not started, in progress, and with us.
 * They live together because they are the same question asked at different
 * moments, and a teacher who bookmarks this page should always land on
 * whatever is true for them today.
 */

export const metadata: Metadata = {
  title: "Teach with us",
  robots: { index: false, follow: false },
};

export default async function TeachApplicationPage() {
  const user = await requireUser("/account/teach");

  const dateOfBirth = user.dateOfBirth ? parseDateOfBirth(user.dateOfBirth) : null;
  const age = dateOfBirth ? ageInYears(dateOfBirth) : null;

  /* The gate the whole application hangs off. A missing date of birth reads
     the same as being under age, because we cannot say otherwise. */
  if (age === null || age < MIN_TEACHER_AGE) {
    return (
      <>
        <PageHero
          eyebrow="Teaching"
          title="Teaching applications open at 18"
          copy="You are very welcome here in the meantime, and we would love to keep teaching you."
          breadcrumb="Teach with us"
        />

        <section className="py-16 lg:py-20">
          <div className="container-site">
            <div className="grid max-w-3xl gap-6">
              <Notice tone="info" icon={Info} title="Not just yet">
                Teachers on Lemon Learning work one to one with school-age students, so we only take
                applications from people aged {MIN_TEACHER_AGE} and over.
                {age === null
                  ? " We do not have a date of birth on your account, so we cannot check that today. Get in touch and we will sort it out."
                  : " Come back on your eighteenth birthday and we will pick this up properly."}
              </Notice>

              <Panel title="While you are here">
                <p className="text-[0.9375rem] leading-relaxed text-ink-700">
                  Everything else on your account works as normal. Browse what is on offer, book a
                  lesson, and message your teachers.
                </p>
                <div className="mt-6 flex flex-wrap gap-3">
                  <ButtonLink href="/courses">
                    See what we teach <Arrow />
                  </ButtonLink>
                  <ButtonLink href="/account" variant="outline">
                    Back to your account
                  </ButtonLink>
                </div>
              </Panel>
            </div>
          </div>
        </section>
      </>
    );
  }

  const profile = await profileForUser(user.id);

  if (!profile) {
    return (
      <>
        <PageHero
          eyebrow="Teaching"
          title="Teach with Lemon Learning"
          copy="Set your own prices, teach the students you want, and let us handle the bookings, the payments and the lesson room."
          breadcrumb="Teach with us"
        />

        <section className="py-16 lg:py-20">
          <div className="container-site">
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {PITCH.map((item, index) => (
                <Reveal key={item.title} delay={index * 0.06}>
                  <div className="h-full rounded-2xl border border-line bg-white p-6 sm:p-7">
                    <span className="grid size-10 place-items-center rounded-xl bg-brand-50 text-brand-700">
                      <item.icon className="size-5" />
                    </span>
                    <h2 className="mt-4 text-[1.15rem]">{item.title}</h2>
                    <p className="mt-2 text-[0.9375rem] leading-relaxed text-ink-500">
                      {item.copy}
                    </p>
                  </div>
                </Reveal>
              ))}
            </div>

            <div className="mt-12 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
              <Panel title="What the application asks for">
                <ol className="grid gap-5">
                  {STEPS.map((step, index) => (
                    <li key={step.title} className="flex gap-4">
                      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-pine-800 text-[0.8rem] font-bold text-white">
                        {index + 1}
                      </span>
                      <div>
                        <p className="text-[0.9375rem] font-semibold text-ink-900">{step.title}</p>
                        <p className="mt-1 text-[0.9rem] leading-relaxed text-ink-500">
                          {step.copy}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              </Panel>

              <Panel title="Ready when you are">
                <p className="text-[0.9375rem] leading-relaxed text-ink-700">
                  It takes about fifteen minutes if your documents are to hand. Nothing is sent to
                  us until you press submit, and you can stop and come back whenever you like.
                </p>
                <form action={startApplicationAction} className="mt-6">
                  <Button type="submit" size="lg" className="w-full">
                    Start my application <Arrow />
                  </Button>
                </form>
                <p className="mt-4 text-[0.8rem] leading-relaxed text-ink-400">
                  Signed in as {user.email}. Your documents are private to our admin team.
                </p>
              </Panel>
            </div>
          </div>
        </section>
      </>
    );
  }

  const [documents, events] = await Promise.all([
    documentsFor(profile.id),
    eventsFor(profile.id),
  ]);
  const status = profile.status as TeacherStatus;

  if (isEditable(status)) {
    const missing = missingDocuments(profile.country, documents);

    return (
      <>
        <PageHero
          eyebrow="Teaching"
          title={status === "needs_info" ? "We need a little more" : "Your application"}
          copy={STATUS_COPY[status]}
          breadcrumb="Teach with us"
        />

        <section className="py-16 lg:py-20">
          <div className="container-site">
            {profile.reviewNote ? (
              <div className="mb-8">
                <Notice tone="warn" icon={Info} title="A note from our team">
                  {profile.reviewNote}
                </Notice>
              </div>
            ) : null}

            <ApplicationWizard profile={profile} documents={documents} missing={missing} />
          </div>
        </section>
      </>
    );
  }

  /* Submitted, under review, approved or turned down. Nothing here is
     editable, so the page becomes a record of what we hold and where it got to. */
  return (
    <>
      <PageHero
        eyebrow="Teaching"
        title={status === "approved" ? "You are approved" : "Your application"}
        copy={STATUS_COPY[status]}
        breadcrumb="Teach with us"
      />

      <section className="py-16 lg:py-20">
        <div className="container-site">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="grid gap-6">
              <Panel
                title={profile.displayName}
                action={<StatusPill status={status} />}
              >
                <p className="text-[0.9375rem] leading-relaxed text-ink-700">
                  {STATUS_COPY[status]}
                </p>
              </Panel>

              {profile.reviewNote ? (
                <Notice tone="warn" icon={Info} title="A note from our team">
                  {profile.reviewNote}
                </Notice>
              ) : null}

              <Panel title="What you told us">
                <Rows>
                  <Row label="Name students will see" value={profile.displayName} />
                  <Row label="Where you live" value={countryLabel(profile.country)} />
                  <Row label="Time zone" value={profile.timezone} />
                  <Row label="One line" value={profile.headline ?? "Not given"} />
                  <Row
                    label="Subjects"
                    value={profile.subjects.length > 0 ? profile.subjects.join(", ") : "None"}
                  />
                  <Row
                    label="Curricula"
                    value={profile.curricula.length > 0 ? profile.curricula.join(", ") : "None"}
                  />
                  <Row
                    label="Languages"
                    value={profile.languages.length > 0 ? profile.languages.join(", ") : "None"}
                  />
                  <Row
                    label="Introduction video"
                    value={
                      profile.introVideoUrl ? (
                        <a
                          href={profile.introVideoUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="font-medium text-brand-700 underline underline-offset-4 hover:text-pine-800"
                        >
                          Watch
                        </a>
                      ) : (
                        "Not added"
                      )
                    }
                  />
                  <Row
                    label="Sent to us"
                    value={profile.submittedAt ? formatDate(profile.submittedAt) : "Not yet"}
                  />
                </Rows>

                {profile.bio ? (
                  <div className="mt-6 rounded-xl border border-line bg-canvas p-5">
                    <p className="text-[0.8rem] font-semibold text-ink-700">About you</p>
                    <p className="mt-2 whitespace-pre-line text-[0.9375rem] leading-relaxed text-ink-800">
                      {profile.bio}
                    </p>
                  </div>
                ) : null}
              </Panel>

              <Panel title="Documents we hold">
                {documents.length === 0 ? (
                  <Empty>No documents were uploaded with this application.</Empty>
                ) : (
                  <ul className="grid gap-3">
                    {documents.map((document) => (
                      <li
                        key={document.id}
                        className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 rounded-xl border border-line bg-canvas p-4"
                      >
                        <div className="min-w-0">
                          <p className="flex items-center gap-2 text-[0.9375rem] font-semibold text-ink-900">
                            <FileText className="size-4 shrink-0 text-brand-600" />
                            {documentSpec(document.kind).label}
                          </p>
                          <p className="mt-1.5 truncate text-[0.8rem] text-ink-400">
                            {document.originalFilename ?? "Uploaded file"}, sent{" "}
                            {formatDate(document.createdAt)}
                            {document.expiresAt
                              ? `, expires ${formatDay(document.expiresAt)}`
                              : ""}
                          </p>
                        </div>
                        <a
                          href={`/api/teacher/documents/${document.id}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[0.85rem] font-semibold text-brand-700 underline underline-offset-4 hover:text-pine-800"
                        >
                          View
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>

            <aside className="grid content-start gap-6">
              {status === "approved" ? (
                <Panel title="Your teacher portal">
                  <p className="text-[0.9375rem] leading-relaxed text-ink-700">
                    Set up your gigs and prices, and see who has booked you.
                  </p>
                  <div className="mt-6 grid gap-3">
                    <ButtonLink href="/teacher" className="w-full">
                      Open the portal <Arrow />
                    </ButtonLink>
                    <ButtonLink
                      href={`/teachers/${profile.slug}`}
                      variant="outline"
                      className="w-full"
                    >
                      See your public profile
                    </ButtonLink>
                  </div>
                </Panel>
              ) : (
                <Panel title="What happens next">
                  <p className="text-[0.9375rem] leading-relaxed text-ink-700">
                    A person reads every application, so this is not instant. We will email you when
                    there is news, and you do not need to do anything in the meantime.
                  </p>
                  <p className="mt-4 flex items-start gap-2 text-[0.85rem] leading-relaxed text-ink-500">
                    <Clock3 className="mt-0.5 size-4 shrink-0 text-brand-600" />
                    Usually a few working days.
                  </p>
                </Panel>
              )}

              <Panel title="Progress">
                {events.length === 0 ? (
                  <Empty>Nothing has happened yet.</Empty>
                ) : (
                  <ol className="grid gap-5">
                    {events.map((event) => (
                      <li key={event.id} className="flex gap-3.5">
                        <span className="mt-1 size-2.5 shrink-0 rounded-full bg-brand-500" />
                        <div>
                          <p className="text-[0.9375rem] font-semibold text-ink-900">
                            {STATUS_LABELS[event.toStatus]}
                          </p>
                          <p className="mt-0.5 text-[0.8rem] text-ink-400">
                            {formatDate(event.createdAt)}
                            {/* Compared by id, not by name. This read
                                `event.actorName === user.name` while the name
                                was all `eventsFor` returned, which was fine
                                only for as long as reviewers were invisible
                                here: S13 restored the reviewing administrator's
                                name to this timeline, so a name match now says
                                "you" to an applicant about a decision somebody
                                else made, on the strength of a coincidence. The
                                id cannot coincide - `user.id` is this reader's
                                own and an administrator's id comes from a
                                different table. */}
                            {event.actorName
                              ? `, ${event.actorId === user.id ? "you" : event.actorName}`
                              : ""}
                          </p>
                          {event.note ? (
                            <p className="mt-2 text-[0.875rem] leading-relaxed text-ink-700">
                              {event.note}
                            </p>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </Panel>

              <div className="rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)]">
                <p className="text-[0.9rem] font-semibold text-ink-900">Something changed?</p>
                <p className="mt-2 text-[0.85rem] leading-relaxed text-ink-500">
                  If a document has expired or a detail is wrong, reply to any email from us or use
                  the{" "}
                  <Link
                    href="/contact"
                    className="font-medium text-brand-700 underline underline-offset-4 hover:text-pine-800"
                  >
                    contact page
                  </Link>{" "}
                  and we will reopen your application.
                </p>
              </div>
            </aside>
          </div>
        </div>
      </section>
    </>
  );
}

/* ── The pitch, for someone who has not started ─────────────────────────── */

const PITCH = [
  {
    icon: Wallet,
    title: "Your prices, your currencies",
    copy: "You set a price in rupees, New Zealand dollars, Australian dollars and US dollars. We never convert one into another.",
  },
  {
    icon: Globe,
    title: "Students across four regions",
    copy: "Families in New Zealand, Australia, Sri Lanka and everywhere else search by subject, curriculum and language.",
  },
  {
    icon: CalendarClock,
    title: "The admin is ours",
    copy: "Bookings, reminders, payments and the lesson room are handled for you. You turn up and teach.",
  },
  {
    icon: ShieldCheck,
    title: "Checked, so parents trust it",
    copy: "Every teacher is verified before they go live, and every lesson is recorded for safety. That is why families book here.",
  },
  {
    icon: CircleCheck,
    title: "A profile that does the selling",
    copy: "Your subjects, your qualifications and your own introduction video, on a page students can find from search.",
  },
  {
    icon: Clock3,
    title: "Teach as much as suits you",
    copy: "One lesson a week or twenty. You publish what you want to teach and when you are free.",
  },
];

const STEPS = [
  {
    title: "About you",
    copy: "Your name, where you live, and a short introduction students will read before they book.",
  },
  {
    title: "What you teach",
    copy: "Subjects, exam systems and the languages you teach in. This is what students filter on.",
  },
  {
    title: "Documents",
    copy: "Photo identification and a photo of you holding it, your qualification, and the safety check for the country you live in.",
  },
  {
    title: "Review and send",
    copy: "The teacher agreement and the child safety declaration, then it comes to us to read.",
  },
];

/* ── Dates ──────────────────────────────────────────────────────────────── */

function formatDate(value: Date) {
  return value.toLocaleDateString("en-NZ", { day: "numeric", month: "long", year: "numeric" });
}

/** For the plain `YYYY-MM-DD` an expiry is stored as. */
function formatDay(value: string) {
  const date = parseDateOfBirth(value);
  if (!date) return value;
  return date.toLocaleDateString("en-NZ", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
