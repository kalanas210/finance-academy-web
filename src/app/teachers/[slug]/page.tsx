import { cache } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { BadgeCheck, ExternalLink, Languages, MapPin, PlayCircle, ChevronRight } from "lucide-react";
import Link from "next/link";
import { SectionHeading } from "@/components/ui/section-heading";
import { Reveal } from "@/components/ui/reveal";
import { Pill } from "@/components/ui/panel";
import { ButtonLink } from "@/components/ui/button";
import { CtaBand } from "@/components/home/cta-band";
import { publicProfile } from "@/lib/teacher-queries";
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

  return (
    <>      <section className="relative overflow-hidden border-b border-line bg-canvas-2 pt-[100px] pb-16 lg:pt-[120px] lg:pb-24">
        <div className="bg-dots absolute inset-0 opacity-60" />
        <div className="absolute inset-0 bg-[linear-gradient(90deg,var(--color-canvas-2)_20%,rgba(243,241,226,.3)_75%)]" />

        <div className="container-site relative">
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[0.78rem] text-ink-400 mb-8">
            <Link href="/" className="transition-colors hover:text-ink-900">Home</Link>
            <ChevronRight className="size-3.5" />
            <Link href="/teachers" className="transition-colors hover:text-ink-900">Teachers</Link>
            <ChevronRight className="size-3.5" />
            <span className="text-ink-700">{profile.displayName}</span>
          </nav>

          <div className="grid gap-10 lg:grid-cols-[320px_1fr] items-start">
            <Reveal>
              <div className="relative aspect-[4/5] w-full max-w-[320px] overflow-hidden rounded-2xl bg-pine-900/5 shadow-[var(--shadow-card)] ring-4 ring-white">
                <Image
                  src={profile.photoPath ? `/api/uploads/profiles/${profile.photoPath.replace("profiles/", "")}` : `/images/avatars/avatar-${(Math.abs(profile.displayName.split('').reduce((h, c) => c.charCodeAt(0) + ((h << 5) - h), 0)) % 4) + 1}.jpg`}
                  alt={profile.displayName}
                  fill
                  className="object-cover"
                />
              </div>
            </Reveal>

            <Reveal delay={0.1}>
              <div className="pt-4">
                <p className="eyebrow">Teacher Profile</p>
                <h1 className="mt-4 text-[clamp(2rem,5vw,3.5rem)] leading-tight text-pine-950 font-sans tracking-tight">
                  {profile.displayName}
                </h1>
                
                {profile.headline && (
                  <p className="mt-5 max-w-2xl text-[1.125rem] leading-relaxed text-ink-600">
                    {profile.headline}
                  </p>
                )}

                <div className="mt-8 flex flex-wrap items-center gap-3">
                  {profile.isMock ? (
                    <Pill tone="muted">Example profile</Pill>
                  ) : profile.verifiedAt ? (
                    <Pill tone="ok">
                      <BadgeCheck className="size-4" />
                      Verified
                    </Pill>
                  ) : null}
                  {profile.country ? (
                    <Pill>
                      <MapPin className="size-4" />
                      {countryLabel(profile.country)}
                    </Pill>
                  ) : null}
                  {profile.languages.length ? (
                    <Pill>
                      <Languages className="size-4" />
                      {profile.languages.join(", ")}
                    </Pill>
                  ) : null}
                </div>
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      <section className="py-20 lg:py-28 bg-white">
        <div className="container-site">
          <div className="grid gap-12 lg:grid-cols-3">
            <Reveal className="lg:col-span-2">
              <div className="prose prose-lg max-w-none text-ink-700">
                <h2 className="text-[1.5rem] font-bold text-pine-950 mb-6">About {firstName}</h2>
                {profile.bio ? (
                  <div className="whitespace-pre-line leading-relaxed text-[1.0625rem]">
                    {profile.bio}
                  </div>
                ) : (
                  <p className="text-[1.0625rem] italic text-ink-500">
                    {firstName} has not written an introduction yet. The lessons below say what is
                    on offer, and you can always ask before you book.
                  </p>
                )}

                {videoUrl ? (
                  <div className="mt-10">
                    <a
                      href={videoUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-2 rounded-xl bg-brand-50 hover:bg-brand-100 border border-brand-200 px-6 py-3.5 text-[0.95rem] font-semibold text-brand-700 transition-colors"
                    >
                      <PlayCircle className="size-5" />
                      Watch introduction video
                      <ExternalLink className="size-4 opacity-50" />
                    </a>
                  </div>
                ) : null}
              </div>
            </Reveal>

            <Reveal delay={0.08}>
              <div className="rounded-[1.5rem] bg-canvas-2 p-8 shadow-[var(--shadow-card)] border border-line">
                <h2 className="text-[1.25rem] font-bold text-pine-950 border-b border-line pb-4 mb-6">Specialties</h2>

                <div className="space-y-8">
                  <div>
                    <h3 className="text-[0.85rem] font-bold uppercase tracking-wider text-pine-900/60 mb-3">Subjects</h3>
                    <div className="flex flex-wrap gap-2">
                      {profile.subjects.length ? (
                        profile.subjects.map((subject) => <Pill key={subject}>{subject}</Pill>)
                      ) : (
                        <p className="text-[0.9rem] text-ink-400">Not listed yet.</p>
                      )}
                    </div>
                  </div>

                  <div>
                    <h3 className="text-[0.85rem] font-bold uppercase tracking-wider text-pine-900/60 mb-3">Curricula</h3>
                    <div className="flex flex-wrap gap-2">
                      {profile.curricula.length ? (
                        profile.curricula.map((curriculum) => <Pill key={curriculum}>{curriculum}</Pill>)
                      ) : (
                        <p className="text-[0.9rem] text-ink-400">Not listed yet.</p>
                      )}
                    </div>
                  </div>

                  {profile.languages.length ? (
                    <div>
                      <h3 className="text-[0.85rem] font-bold uppercase tracking-wider text-pine-900/60 mb-2">Languages</h3>
                      <p className="text-[1rem] font-medium text-pine-950">
                        {profile.languages.join(", ")}
                      </p>
                    </div>
                  ) : null}
                </div>
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      <section className="bg-white py-20 lg:py-24">
        <div className="container-site">
          <SectionHeading
            eyebrow={`Learn with ${firstName}`}
            title="Book a course, and we will arrange the time"
            copy="Choose a subject and how many hours you would like on Courses. An admin then arranges a teacher and a time from their declared availability, and it can be this teacher if they teach it."
          />

          <Reveal delay={0.08}>
            <div className="mt-12 flex justify-center">
              <ButtonLink href="/courses" size="lg">
                Browse courses
              </ButtonLink>
            </div>
          </Reveal>

          <Reveal delay={0.12}>
            <div className="mt-6 flex justify-center">
              <ButtonLink href="/teachers" variant="outline" size="lg">
                Browse all teachers
              </ButtonLink>
            </div>
          </Reveal>
        </div>
      </section>

      <CtaBand />
    </>
  );
}
