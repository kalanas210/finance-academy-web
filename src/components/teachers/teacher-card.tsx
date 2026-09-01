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
const MAX_SUBJECTS = 3;

/** Stable random avatar based on name */
function avatarIndex(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return (Math.abs(hash) % 4) + 1;
}

export function TeacherCard({ teacher }: { teacher: Teacher }) {
  const subjects = teacher.subjects.slice(0, MAX_SUBJECTS);
  const moreSubjects = teacher.subjects.length - subjects.length;

  return (
    <Link
      href={`/teachers/${teacher.slug}`}
      className="group relative flex h-full flex-col overflow-hidden rounded-2xl bg-white p-5 shadow-[var(--shadow-card)] transition-all duration-400 hover:-translate-y-1 hover:shadow-[var(--shadow-lift)]"
    >
      <div className="relative aspect-[4/5] w-full overflow-hidden rounded-xl bg-pine-900/5">
        <Image
          src={teacher.photoPath ? `/api/uploads/profiles/${teacher.photoPath.replace("profiles/", "")}` : `/images/avatars/avatar-${avatarIndex(teacher.displayName)}.jpg`}
          alt={teacher.displayName}
          fill
          className="object-cover transition-transform duration-500 group-hover:scale-105"
        />
        {teacher.isMock && (
          <div className="absolute left-3 top-3">
            <Pill tone="muted">Example profile</Pill>
          </div>
        )}
      </div>

      <div className="mt-5 flex flex-1 flex-col">
        <h3 className="text-lg font-bold text-pine-950 transition-colors group-hover:text-brand-700">
          {teacher.displayName}
        </h3>
        
        {teacher.verifiedAt && !teacher.isMock && (
          <div className="mt-1 flex items-center gap-1.5 text-[0.8rem] font-semibold text-brand-600">
            <BadgeCheck className="size-4" />
            <span>Verified</span>
          </div>
        )}

        {teacher.headline ? (
          <p className="mt-3 line-clamp-2 text-[0.9rem] leading-relaxed text-ink-500">
            {teacher.headline}
          </p>
        ) : null}

        <div className="mt-4 flex flex-wrap gap-1.5">
          {subjects.map((subject) => (
            <Pill key={subject}>{subject}</Pill>
          ))}
          {moreSubjects > 0 ? <Pill tone="muted">{`+${moreSubjects}`}</Pill> : null}
        </div>

        <div className="mt-auto pt-6 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[0.8rem] text-ink-400">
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
      </div>
    </Link>
  );
}
