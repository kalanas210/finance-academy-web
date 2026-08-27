import Image from "next/image";
import Link from "next/link";
import { BadgeCheck, Languages, MapPin } from "lucide-react";
import { Pill } from "@/components/ui/panel";
import { countryLabel } from "@/lib/teachers";
import type { browseTeachers } from "@/lib/teacher-queries";

/**
 * One teacher in the browse grid.
 *
 * The shape is taken straight from the query rather than written out again,
 * so a column added to or removed from `browseTeachers` is a type error here
 * instead of a card that silently renders nothing. The import is type-only,
 * which keeps the server-only query module out of this component's graph.
 */
type Teacher = Awaited<ReturnType<typeof browseTeachers>>[number];

/** How many subject chips fit before the card starts to look like a list. */
const MAX_SUBJECTS = 4;

/** First letters of the first two words, for the photo-less placeholder. */
function initials(name: string) {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");

  return letters || "L";
}

export function TeacherCard({ teacher }: { teacher: Teacher }) {
  const subjects = teacher.subjects.slice(0, MAX_SUBJECTS);
  const moreSubjects = teacher.subjects.length - subjects.length;

  return (
    <Link
      href={`/teachers/${teacher.slug}`}
      className="group flex h-full flex-col rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)] transition-all duration-400 ease-[cubic-bezier(.16,1,.3,1)] hover:-translate-y-1 hover:border-brand-400 hover:shadow-[var(--shadow-lift)] sm:p-7"
    >
      <div className="flex items-start gap-4">
        {teacher.photoPath ? (
          <Image
            /* The photo is served by our own route rather than from /public,
               because uploads land outside the build output. */
            src={`/api/uploads/profiles/${teacher.photoPath.replace("profiles/", "")}`}
            alt=""
            width={96}
            height={96}
            className="size-16 shrink-0 rounded-full object-cover"
          />
        ) : (
          <span
            aria-hidden
            className="grid size-16 shrink-0 place-items-center rounded-full bg-accent-100 text-[1.05rem] font-bold text-pine-900"
          >
            {initials(teacher.displayName)}
          </span>
        )}

        <div className="min-w-0">
          <h3 className="text-[1.15rem] leading-snug transition-colors group-hover:text-brand-700">
            {teacher.displayName}
          </h3>
          {/* A seeded profile says so, and never wears the verified badge.
              The page above promises every teacher has been checked, and
              these are examples nobody has checked. */}
          <span className="mt-2 inline-block">
            {teacher.isMock ? (
              <Pill tone="muted">Example profile</Pill>
            ) : teacher.verifiedAt ? (
              <Pill tone="ok">
                <BadgeCheck className="size-3.5" />
                Verified
              </Pill>
            ) : null}
          </span>
        </div>
      </div>

      {teacher.headline ? (
        <p className="mt-4 line-clamp-2 text-[0.9375rem] leading-relaxed text-ink-500">
          {teacher.headline}
        </p>
      ) : null}

      {subjects.length ? (
        <div className="mt-5 flex flex-wrap gap-1.5">
          {subjects.map((subject) => (
            <Pill key={subject}>{subject}</Pill>
          ))}
          {moreSubjects > 0 ? <Pill tone="muted">{`+${moreSubjects} more`}</Pill> : null}
        </div>
      ) : null}

      <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line pt-5 text-[0.8rem] text-ink-400">
        {teacher.country ? (
          <span className="inline-flex items-center gap-1.5">
            <MapPin className="size-3.5" />
            {countryLabel(teacher.country)}
          </span>
        ) : null}
        {teacher.languages.length ? (
          <span className="inline-flex items-center gap-1.5">
            <Languages className="size-3.5" />
            {teacher.languages.join(", ")}
          </span>
        ) : null}
      </div>
    </Link>
  );
}
