import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, ExternalLink } from "lucide-react";
import { AchievementModerationPanel } from "@/components/admin/achievement-moderation-panel";
import { DecisionForm } from "@/components/admin/decision-form";
import { TeacherSubjectsPanel } from "@/components/admin/teacher-subjects-panel";
import { StatusPill } from "@/components/teachers/status-pill";
import { Field, TextInput } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Empty, Panel, Pill, Row, Rows } from "@/components/ui/panel";
import { requireAdmin } from "@/lib/admin-session";
import { activeCoursesForPicker } from "@/lib/subjects-queries";
import { achievementsForAdmin } from "@/lib/teacher-achievements-queries";
import { updateDocumentExpiryAction } from "@/lib/teacher-actions";
import { applicationDetail } from "@/lib/teacher-queries";
import { teacherSubjectsFor } from "@/lib/teacher-subjects-queries";
import { countryLabel, documentSpec, STATUS_LABELS } from "@/lib/teachers";

/**
 * One application, everything about it, and the decision.
 *
 * The reviewer reads down the left and acts on the right. Nothing is hidden
 * behind a tab, because the point of the screen is to hold the documents and
 * the decision in view at the same time.
 */

export const metadata: Metadata = { title: "Application" };

export default async function AdminTeacherDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  /* admin-session's `requireAdmin`, not the deleted public one: an administrator
     is a row in admin_users now, never a flag on a public account. Repeated from
     the layout because a page rendered on its own must still refuse. */
  await requireAdmin("/admin");

  const { id } = await params;
  const detail = await applicationDetail(id);
  if (!detail) notFound();

  const { profile, email, dateOfBirth, documents, events } = detail;

  /* One reading of "today" for the whole page, computed before render. */
  const today = new Date().toISOString().slice(0, 10);

  /* Independent queries, same pattern TeacherGigsPage used for its two. */
  const [assignedSubjects, courseOptions, achievements] = await Promise.all([
    teacherSubjectsFor(profile.id),
    activeCoursesForPicker(),
    achievementsForAdmin(profile.id),
  ]);

  return (
    <>
      <Link
        href="/admin/teachers"
        className="inline-flex items-center gap-1.5 text-[0.85rem] font-semibold text-ink-500 transition-colors hover:text-ink-900"
      >
        <ChevronLeft className="size-4" /> Back to the queue
      </Link>

      {/* The page's own <h1>: the S13 shell's topbar replaced the hero band
          that used to carry the section's only one, above every page. */}
      <h1 className="mt-5 text-[clamp(1.5rem,3vw,2rem)]">{profile.displayName}</h1>
      <p className="mt-2 text-[0.9rem] text-ink-500">
        {countryLabel(profile.country)}
        {profile.submittedAt ? ` · Submitted ${formatDay(profile.submittedAt)}` : " · Not sent yet"}
      </p>

      <div className="mt-7 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid content-start gap-6">
          <Panel title="Applicant">
            <Rows>
              <Row label="Name students see" value={profile.displayName} />
              <Row label="Email" value={email ?? "Not on the account"} />
              <Row
                label="Date of birth"
                value={dateOfBirth ? formatDay(dateOfBirth) : "Not recorded"}
              />
              <Row label="Country" value={countryLabel(profile.country)} />
              <Row label="Timezone" value={profile.timezone} />
              <Row label="Subjects" value={joined(profile.subjects)} />
              <Row label="Curricula" value={joined(profile.curricula)} />
              <Row label="Languages" value={joined(profile.languages)} />
              <Row label="Headline" value={profile.headline ?? "Not given"} />
              <Row
                label="Bio"
                value={
                  <span className="block max-w-[46ch] whitespace-pre-line">
                    {profile.bio ?? "Not given"}
                  </span>
                }
              />
              <Row
                label="Intro video"
                value={
                  profile.introVideoUrl ? (
                    <a
                      href={profile.introVideoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 font-semibold text-brand-700 underline-offset-4 hover:underline"
                    >
                      Open the link <ExternalLink className="size-4" />
                    </a>
                  ) : (
                    "Not given"
                  )
                }
              />
              <Row
                label="Submitted"
                value={profile.submittedAt ? formatDateTime(profile.submittedAt) : "Not sent yet"}
              />
            </Rows>
          </Panel>

          <AchievementModerationPanel
            achievements={achievements.map((item) => ({
              id: item.id,
              title: item.title,
              issuer: item.issuer,
              year: item.year,
              description: item.description,
              reviewStatus: item.reviewStatus,
              reviewNotes: item.reviewNotes,
              createdAt: item.createdAt.toISOString(),
              publishedAt: item.publishedAt?.toISOString() ?? null,
            }))}
          />

          <Panel title="Documents">
            {documents.length === 0 ? (
              <Empty>Nothing has been uploaded against this application yet.</Empty>
            ) : (
              <ul className="grid gap-4">
                {documents.map((doc) => {
                  const spec = documentSpec(doc.kind);
                  const expired = Boolean(doc.expiresAt && doc.expiresAt < today);

                  return (
                    <li
                      key={doc.id}
                      className="rounded-xl border border-line bg-canvas p-4 sm:p-5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                        <div className="min-w-0">
                          <p className="text-[0.9375rem] font-semibold text-ink-900">
                            {spec.label}
                          </p>
                          <p className="mt-1 truncate text-[0.85rem] text-ink-500">
                            {doc.originalFilename ?? "Unnamed file"}
                          </p>
                          <p className="mt-1 text-[0.8rem] text-ink-400">
                            {sizeInKb(doc.byteSize)} · Uploaded {formatDay(doc.createdAt)}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-3">
                          {expired ? <Pill tone="warn">Expired</Pill> : null}
                          {/* A new tab, because losing an in-progress decision
                              to a document click is a real way to lose work. */}
                          <a
                            href={`/api/teacher/documents/${doc.id}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 text-[0.85rem] font-semibold text-brand-700 underline-offset-4 hover:underline"
                          >
                            View document <ExternalLink className="size-4" />
                          </a>
                        </div>
                      </div>

                      {spec.expires ? (
                        <form
                          action={updateDocumentExpiryAction}
                          className="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4"
                        >
                          <input type="hidden" name="documentId" value={doc.id} />
                          <Field
                            label="Expiry on the document"
                            htmlFor={`expiry-${doc.id}`}
                            className="w-[190px]"
                          >
                            <TextInput
                              id={`expiry-${doc.id}`}
                              name="expiresAt"
                              type="date"
                              defaultValue={doc.expiresAt ?? ""}
                            />
                          </Field>
                          <Button type="submit" variant="outline" size="sm">
                            Save
                          </Button>
                        </form>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          <TeacherSubjectsPanel
            teacherProfileId={profile.id}
            assigned={assignedSubjects}
            options={courseOptions}
          />

          <Panel title="History">
            {events.length === 0 ? (
              <Empty>Nothing has happened on this application yet.</Empty>
            ) : (
              <ol className="grid gap-6">
                {events.map((event, i) => (
                  <li key={event.id} className="relative pl-7">
                    <span className="absolute left-0 top-1.5 size-2.5 rounded-full bg-brand-400" />
                    {i < events.length - 1 ? (
                      <span className="absolute left-[4.5px] top-5 -bottom-6 w-px bg-line-strong" />
                    ) : null}

                    <p className="text-[0.9375rem] font-semibold text-ink-900">
                      {STATUS_LABELS[event.toStatus]}
                    </p>
                    {event.note ? (
                      <p className="mt-1.5 whitespace-pre-line text-[0.9rem] leading-relaxed text-ink-700">
                        {event.note}
                      </p>
                    ) : null}
                    <p className="mt-1.5 text-[0.8rem] text-ink-400">
                      {event.actorName ?? "Applicant"} · {formatDateTime(event.createdAt)}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>

        <aside className="pin-tall grid content-start gap-6">
          <Panel title="Where this stands">
            <div className="flex flex-wrap items-center gap-2.5">
              <StatusPill status={profile.status} />
              {profile.isLive ? <Pill tone="ok">Live</Pill> : null}
              {profile.isMock ? <Pill tone="muted">Seeded</Pill> : null}
            </div>

            {profile.reviewNote ? (
              <div className="mt-5 rounded-xl border border-line bg-canvas p-4">
                <p className="text-[0.8rem] font-semibold text-ink-700">
                  The note the applicant can see
                </p>
                <p className="mt-1.5 whitespace-pre-line text-[0.9rem] leading-relaxed text-ink-700">
                  {profile.reviewNote}
                </p>
              </div>
            ) : null}
          </Panel>

          <Panel title="Make a decision">
            <DecisionForm profileId={profile.id} adminNote={profile.adminNotes} />
          </Panel>
        </aside>
      </div>
    </>
  );
}

/* ── Small helpers, local to this page ──────────────────────────────────── */

function joined(values: string[]) {
  return values.length > 0 ? values.join(", ") : "None chosen";
}

function sizeInKb(bytes: number | null) {
  if (!bytes) return "Size unknown";
  return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString("en-NZ")} KB`;
}

/** Handles both a date column, which arrives as text, and a timestamp. */
function formatDay(value: string | Date) {
  const date = typeof value === "string" ? new Date(`${value}T00:00:00Z`) : value;
  if (Number.isNaN(date.getTime())) return typeof value === "string" ? value : "Unknown";

  return date.toLocaleDateString("en-NZ", {
    day: "numeric",
    month: "long",
    year: "numeric",
    /* A date column carries no time, so reading it locally would move some
       dates back by a day. A timestamp is already an instant, and stays one. */
    ...(typeof value === "string" ? { timeZone: "UTC" as const } : {}),
  });
}

function formatDateTime(value: Date) {
  return value.toLocaleString("en-NZ", { dateStyle: "long", timeStyle: "short" });
}
