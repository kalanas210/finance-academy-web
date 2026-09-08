import { cache } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import {
  BadgeCheck,
  BookOpen,
  CalendarCheck2,
  ChevronRight,
  Clock3,
  ExternalLink,
  Languages,
  MapPin,
  PlayCircle,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { Reveal } from "@/components/ui/reveal";
import { Pill } from "@/components/ui/panel";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { TeacherAchievementsGallery } from "@/components/teachers/teacher-achievements-gallery";
import { publicProfile } from "@/lib/teacher-queries";
import { approvedAchievementsForProfile } from "@/lib/teacher-achievements-queries";
import { countryLabel } from "@/lib/teachers";
import { site } from "@/lib/site";

/**
 * A public teacher profile.
 *
 * `publicProfile` returns null for anything that is not approved AND live, so
 * a draft, a rejected application and a paused teacher all 404 here. That is
 * the only visibility check on this page on purpose: adding a second one in
 * the component would be a second definition of "public" to keep in step.
 */

/* generateMetadata and the page both need the profile, and one request should
   not query for it twice. React's cache dedupes them within the request. */
const getProfile = cache(publicProfile);

/** Stable fallback portrait, matching the public teacher cards. */
function avatarIndex(name: string) {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = name.charCodeAt(index) + ((hash << 5) - hash);
  }
  return (Math.abs(hash) % 4) + 1;
}

/**
 * An intro video link we are willing to render.
 *
 * The URL is typed by the teacher, and an href is executed by the browser, so
 * a stored "javascript:" value would become a live script the moment a
 * student clicked it. Only http and https survive this. The video is a link
 * rather than an iframe for the same reason: an arbitrary origin does not get
 * a frame on a page children use.
 */
function safeVideoUrl(value: string | null) {
  if (!value) return null;

  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const data = await getProfile((await params).slug);
  if (!data) return { title: "Teacher not found" };

  const { profile } = data;
  const subjects = profile.subjects.slice(0, 3).join(", ");
  const description =
    profile.headline ??
    (subjects
      ? `${profile.displayName} teaches ${subjects} with ${site.name}.`
      : `Learn one to one with ${profile.displayName} at ${site.name}.`);

  return {
    title: profile.displayName,
    description,
    alternates: { canonical: `/teachers/${profile.slug}` },
    openGraph: {
      type: "profile",
      title: `${profile.displayName} · ${site.name}`,
      description,
    },
  };
}

export default async function TeacherProfilePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const data = await getProfile((await params).slug);
  if (!data) notFound();

  const { profile } = data;
  const firstName = profile.displayName.split(/\s+/)[0] || profile.displayName;
  const videoUrl = safeVideoUrl(profile.introVideoUrl);
  const achievements = await approvedAchievementsForProfile(profile.id);
  const portraitUrl = profile.photoPath
    ? `/api/uploads/profiles/${profile.photoPath.replace("profiles/", "")}`
    : `/images/avatars/avatar-${avatarIndex(profile.displayName)}.jpg`;
  const approvedDate =
    profile.verifiedAt && !profile.isMock
      ? profile.verifiedAt.toLocaleDateString("en-NZ", {
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        })
      : null;

  return (
    <>
      <section className="relative overflow-hidden border-b border-line bg-canvas-2 pb-16 pt-[100px] lg:pb-24 lg:pt-[120px]">
        <div className="bg-dots absolute inset-0 opacity-35" />
        <div className="absolute -right-40 top-0 h-full w-[46%] skew-x-[-8deg] bg-pine-900/[0.035]" />

        <div className="container-site relative">
          <nav
            aria-label="Breadcrumb"
            className="mb-9 flex items-center gap-2 text-[0.78rem] text-ink-400"
          >
            <Link href="/" className="transition-colors hover:text-ink-900">
              Home
            </Link>
            <ChevronRight className="size-3.5" aria-hidden />
            <Link href="/teachers" className="transition-colors hover:text-ink-900">
              Teachers
            </Link>
            <ChevronRight className="size-3.5" aria-hidden />
            <span className="truncate text-ink-700">{profile.displayName}</span>
          </nav>

          <div className="grid items-center gap-10 lg:grid-cols-[minmax(300px,410px)_1fr] lg:gap-16 xl:gap-24">
            <Reveal>
              <div className="mx-auto w-full max-w-[410px] lg:mx-0">
                <div className="relative aspect-[4/5] overflow-hidden rounded-xl border border-line-strong bg-white p-2 shadow-[var(--shadow-pop)]">
                  <div className="relative size-full overflow-hidden rounded-lg bg-pine-900/5">
                    <Image
                      src={portraitUrl}
                      alt={profile.displayName}
                      fill
                      sizes="(max-width: 1024px) 85vw, 410px"
                      className="object-cover"
                      preload
                    />
                  </div>
                  <div className="absolute bottom-5 left-5 h-1 w-16 bg-accent-400" />
                </div>
              </div>
            </Reveal>

            <Reveal delay={0.08}>
              <div className="max-w-4xl">
                <p className="eyebrow">Teacher profile</p>
                <h1 className="mt-5 text-[clamp(2.45rem,6vw,5.25rem)] font-semibold leading-[0.98] text-pine-950">
                  {profile.displayName}
                </h1>

                {profile.headline ? (
                  <p className="mt-6 max-w-3xl text-[clamp(1.05rem,2vw,1.35rem)] leading-relaxed text-ink-700">
                    {profile.headline}
                  </p>
                ) : null}

                <div className="mt-8 border-y border-line-strong bg-white/65 py-5">
                  <div className="flex flex-wrap items-center gap-x-7 gap-y-4">
                    {profile.isMock ? (
                      <Pill tone="muted">Example profile</Pill>
                    ) : profile.verifiedAt ? (
                      <div className="flex items-center gap-3">
                        <span className="flex size-10 items-center justify-center rounded-md bg-brand-100 text-brand-700">
                          <BadgeCheck className="size-5" aria-hidden />
                        </span>
                        <div>
                          <p className="text-[0.86rem] font-semibold text-pine-950">
                            Verified teacher
                          </p>
                          {approvedDate ? (
                            <p className="mt-0.5 text-[0.75rem] text-ink-500">
                              Profile approved {approvedDate}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    ) : null}

                    {profile.country ? (
                      <span className="inline-flex items-center gap-2 text-[0.86rem] text-ink-700">
                        <MapPin className="size-4 text-brand-600" aria-hidden />
                        {countryLabel(profile.country)}
                      </span>
                    ) : null}
                    {profile.languages.length ? (
                      <span className="inline-flex items-center gap-2 text-[0.86rem] text-ink-700">
                        <Languages className="size-4 text-brand-600" aria-hidden />
                        {profile.languages.join(", ")}
                      </span>
                    ) : null}
                  </div>
                </div>

                {profile.subjects.length ? (
                  <div className="mt-6 flex flex-wrap gap-2">
                    {profile.subjects.map((subject) => (
                      <Pill key={subject}>{subject}</Pill>
                    ))}
                  </div>
                ) : null}

                <div className="mt-9 flex flex-col gap-3 sm:flex-row">
                  <ButtonLink href="/courses" size="lg" className="w-full sm:w-auto">
                    Browse courses
                    <Arrow />
                  </ButtonLink>
                  <ButtonLink
                    href="/teachers"
                    variant="outline"
                    size="lg"
                    className="w-full bg-white/70 sm:w-auto"
                  >
                    View all teachers
                  </ButtonLink>
                </div>
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      <section className="bg-canvas py-20 lg:py-28">
        <div className="container-site">
          <div className="grid gap-10 lg:grid-cols-[minmax(0,1.65fr)_minmax(300px,.75fr)] lg:gap-16">
            <Reveal>
              <div className="max-w-3xl">
                <p className="eyebrow">Professional profile</p>
                <h2 className="mt-4 text-[clamp(1.8rem,4vw,2.65rem)] text-pine-950">
                  About {firstName}
                </h2>
                {profile.bio ? (
                  <div className="mt-7 whitespace-pre-line text-[1.02rem] leading-8 text-ink-700">
                    {profile.bio}
                  </div>
                ) : (
                  <p className="mt-7 text-[1rem] leading-8 text-ink-500">
                    {firstName} has not added a personal introduction yet. You can review the
                    subjects and curricula listed on this profile before choosing a course.
                  </p>
                )}

                {videoUrl ? (
                  <a
                    href={videoUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="mt-9 inline-flex min-h-12 items-center gap-3 rounded-md border border-brand-200 bg-brand-50 px-5 py-3 text-[0.9rem] font-semibold text-brand-700 transition-colors hover:bg-brand-100"
                  >
                    <PlayCircle className="size-5" aria-hidden />
                    Watch introduction video
                    <ExternalLink className="size-4 opacity-60" aria-hidden />
                  </a>
                ) : null}
              </div>
            </Reveal>

            <Reveal delay={0.08}>
              <aside className="overflow-hidden rounded-xl border border-line-strong bg-white shadow-[var(--shadow-card)]">
                <div className="border-b border-line bg-pine-950 px-6 py-5 text-white">
                  <div className="flex items-center gap-3">
                    <ShieldCheck className="size-5 text-accent-300" aria-hidden />
                    <h2 className="text-[1.12rem] font-semibold text-white">Teaching dossier</h2>
                  </div>
                </div>

                <div className="space-y-7 p-6">
                  <div>
                    <h3 className="text-[0.86rem] font-semibold text-pine-950">Subjects</h3>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {profile.subjects.length ? (
                        profile.subjects.map((subject) => <Pill key={subject}>{subject}</Pill>)
                      ) : (
                        <p className="text-[0.88rem] text-ink-400">Not listed yet.</p>
                      )}
                    </div>
                  </div>

                  <div className="border-t border-line pt-6">
                    <h3 className="text-[0.86rem] font-semibold text-pine-950">Curricula</h3>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {profile.curricula.length ? (
                        profile.curricula.map((curriculum) => (
                          <Pill key={curriculum}>{curriculum}</Pill>
                        ))
                      ) : (
                        <p className="text-[0.88rem] text-ink-400">Not listed yet.</p>
                      )}
                    </div>
                  </div>

                  {profile.languages.length ? (
                    <div className="border-t border-line pt-6">
                      <h3 className="text-[0.86rem] font-semibold text-pine-950">
                        Teaching languages
                      </h3>
                      <p className="mt-2 text-[0.94rem] leading-relaxed text-ink-700">
                        {profile.languages.join(", ")}
                      </p>
                    </div>
                  ) : null}
                </div>
              </aside>
            </Reveal>
          </div>
        </div>
      </section>

      {achievements.length ? (
        <section className="border-y border-line bg-canvas-2 py-20 lg:py-28">
          <div className="container-site">
            <Reveal>
              <div className="flex max-w-3xl items-start gap-4">
                <span className="mt-1 flex size-11 shrink-0 items-center justify-center rounded-md bg-brand-100 text-brand-700">
                  <BadgeCheck className="size-5" aria-hidden />
                </span>
                <div>
                  <p className="eyebrow">Reviewed profile items</p>
                  <h2 className="mt-4 text-[clamp(1.8rem,4vw,2.65rem)] text-pine-950">
                    Achievements and certificates
                  </h2>
                  <p className="mt-4 max-w-2xl text-[0.98rem] leading-relaxed text-ink-700">
                    These items have been reviewed before appearing on this public profile. Open
                    any item to view it in detail.
                  </p>
                </div>
              </div>
            </Reveal>

            <Reveal delay={0.08} className="mt-10">
              <TeacherAchievementsGallery
                achievements={achievements.map((achievement) => ({
                  id: achievement.id,
                  title: achievement.title,
                  issuer: achievement.issuer,
                  year: achievement.year,
                  description: achievement.description,
                }))}
              />
            </Reveal>
          </div>
        </section>
      ) : null}

      <section className="border-t border-line bg-white py-16 lg:py-24">
        <div className="container-site">
          <Reveal>
            <div className="relative overflow-hidden rounded-[1.75rem] border border-pine-900 bg-pine-950 px-6 py-8 shadow-[var(--shadow-card)] sm:px-10 sm:py-11 lg:px-14 lg:py-14">
              <div className="pointer-events-none absolute -right-20 -top-24 size-72 rounded-full border-[3.5rem] border-white/5" />

              <div className="relative grid items-center gap-10 lg:grid-cols-[minmax(0,1fr)_390px] lg:gap-16">
                <div className="max-w-3xl">
                  <p className="eyebrow eyebrow-onDark">A simple next step</p>
                  <h2 className="mt-4 text-[clamp(2rem,5vw,3.45rem)] text-white">
                    Let&apos;s find the right course for you.
                  </h2>
                  <p className="mt-5 max-w-2xl text-[1rem] leading-relaxed text-white/72">
                    Explore courses connected to {firstName}&apos;s teaching areas, choose the
                    support you need, and we&apos;ll help arrange the lesson details.
                  </p>

                  <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                    <ButtonLink href="/courses" size="lg" className="w-full sm:w-auto">
                      Explore courses
                      <Arrow />
                    </ButtonLink>
                    <ButtonLink
                      href="/teachers"
                      variant="outline"
                      size="lg"
                      className="w-full bg-white sm:w-auto"
                    >
                      Meet more teachers
                    </ButtonLink>
                  </div>
                </div>

                <div className="rounded-2xl border border-brand-100 bg-white/90 p-5 shadow-[var(--shadow-lift)] backdrop-blur-sm sm:p-6">
                  <p className="text-[0.9rem] font-semibold text-pine-950">How it works</p>
                  <ol className="mt-5 grid gap-5">
                    <FriendlyStep
                      icon={BookOpen}
                      number="1"
                      title="Choose a course"
                      copy="Start with the subject you want help with."
                    />
                    <FriendlyStep
                      icon={Clock3}
                      number="2"
                      title="Select your hours"
                      copy="Pick the amount of support that feels right."
                    />
                    <FriendlyStep
                      icon={CalendarCheck2}
                      number="3"
                      title="We arrange the details"
                      copy="Our team confirms the teacher and lesson time."
                    />
                  </ol>
                </div>
              </div>
            </div>
          </Reveal>
        </div>
      </section>
    </>
  );
}

function FriendlyStep({
  icon: Icon,
  number,
  title,
  copy,
}: {
  icon: typeof BookOpen;
  number: string;
  title: string;
  copy: string;
}) {
  return (
    <li className="flex items-start gap-3.5">
      <span className="relative flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
        <Icon className="size-[18px]" aria-hidden />
        <span className="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-accent-400 text-[0.58rem] font-bold text-pine-950">
          {number}
        </span>
      </span>
      <span>
        <span className="block text-[0.88rem] font-semibold text-pine-950">{title}</span>
        <span className="mt-0.5 block text-[0.78rem] leading-relaxed text-ink-500">{copy}</span>
      </span>
    </li>
  );
}
