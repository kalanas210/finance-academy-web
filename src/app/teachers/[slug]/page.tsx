import { cache } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { BadgeCheck, ExternalLink, Languages, MapPin, PlayCircle } from "lucide-react";
import { PageHero } from "@/components/layout/page-hero";
import { SectionHeading } from "@/components/ui/section-heading";
import { Reveal } from "@/components/ui/reveal";
import { Empty, Pill } from "@/components/ui/panel";
import { ButtonLink } from "@/components/ui/button";
import { CtaBand } from "@/components/home/cta-band";
import { CustomPlanForm } from "@/components/chat/custom-plan-form";
import { GigCard } from "@/components/teachers/gig-card";
import { currencyFor } from "@/lib/money";
import { getRegion } from "@/lib/region-server";
import { getCurrentUser } from "@/lib/session";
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

  const { profile, gigs } = data;
  const firstName = profile.displayName.split(/\s+/)[0] || profile.displayName;
  const videoUrl = safeVideoUrl(profile.introVideoUrl);

  /*
   * Two cookie reads, for the custom plan panel at the foot of the page.
   *
   * `getRegion` gives the currency the budget hint is worded in, and it is also
   * what stamps `custom_requests.budget_currency` when the form is submitted:
   * that column is how a student's currency reaches a teacher who cannot see
   * their region. `getCurrentUser` decides whether the panel shows the form or
   * a sign-in link, because the session cookie is httpOnly and the form is a
   * client component that cannot tell.
   *
   * Both make this route render on demand rather than being cached whole, which
   * it already effectively was: it reads the profile and its gigs from the
   * database on every request. The S2 rule this must not break is about the
   * ROOT LAYOUT, where a dynamic API would drag the four prerendered region
   * landings down with it. A single page paying for its own cookie read is the
   * sanctioned case.
   */
  const [region, viewer] = await Promise.all([getRegion(), getCurrentUser()]);

  return (
    <>
      <PageHero
        breadcrumb={profile.displayName}
        eyebrow="Teacher"
        title={profile.displayName}
        copy={profile.headline ?? undefined}
      >
        <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-5">
          {profile.photoPath ? (
            <Image
              src={`/api/uploads/profiles/${profile.photoPath.replace("profiles/", "")}`}
              alt=""
              width={160}
              height={160}
              className="size-20 rounded-full object-cover shadow-[var(--shadow-card)] ring-4 ring-white"
            />
          ) : (
            <span
              aria-hidden
              className="grid size-20 place-items-center rounded-full bg-accent-200 text-[1.25rem] font-bold text-pine-900 ring-4 ring-white"
            >
              {initials(profile.displayName)}
            </span>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {/* Seeded example content never claims to have been verified. */}
            {profile.isMock ? (
              <Pill tone="muted">Example profile</Pill>
            ) : profile.verifiedAt ? (
              <Pill tone="ok">
                <BadgeCheck className="size-3.5" />
                Verified
              </Pill>
            ) : null}
            {profile.country ? (
              <Pill>
                <MapPin className="size-3.5" />
                {countryLabel(profile.country)}
              </Pill>
            ) : null}
            {profile.languages.length ? (
              <Pill>
                <Languages className="size-3.5" />
                {profile.languages.join(", ")}
              </Pill>
            ) : null}
          </div>
        </div>
      </PageHero>

      <section className="py-20 lg:py-24">
        <div className="container-site">
          <div className="grid gap-6 lg:grid-cols-3">
            <Reveal className="lg:col-span-2">
              <div className="h-full rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)] sm:p-8">
                <h2 className="text-[1.125rem]">About {firstName}</h2>
                {profile.bio ? (
                  <p className="mt-5 whitespace-pre-line text-[1.0625rem] leading-relaxed text-ink-700">
                    {profile.bio}
                  </p>
                ) : (
                  <p className="mt-5 text-[1.0625rem] leading-relaxed text-ink-500">
                    {firstName} has not written an introduction yet. The lessons below say what is
                    on offer, and you can always ask before you book.
                  </p>
                )}

                {videoUrl ? (
                  <a
                    href={videoUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="mt-7 inline-flex items-center gap-2 rounded-[6px] border border-line-strong bg-canvas px-4 py-2.5 text-[0.875rem] font-semibold text-ink-900 transition-colors hover:border-brand-500 hover:text-brand-700"
                  >
                    <PlayCircle className="size-[18px] text-brand-600" />
                    Watch the introduction
                    <ExternalLink className="size-3.5 text-ink-400" />
                  </a>
                ) : null}
              </div>
            </Reveal>

            <Reveal delay={0.08}>
              <div className="h-full rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)] sm:p-8">
                <h2 className="text-[1.125rem]">Teaches</h2>

                <h3 className="mt-5 text-[0.8rem] font-semibold text-ink-700">Subjects</h3>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {profile.subjects.length ? (
                    profile.subjects.map((subject) => <Pill key={subject}>{subject}</Pill>)
                  ) : (
                    <p className="text-[0.875rem] text-ink-400">Not listed yet.</p>
                  )}
                </div>

                <h3 className="mt-6 text-[0.8rem] font-semibold text-ink-700">Curricula</h3>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {profile.curricula.length ? (
                    profile.curricula.map((curriculum) => <Pill key={curriculum}>{curriculum}</Pill>)
                  ) : (
                    <p className="text-[0.875rem] text-ink-400">Not listed yet.</p>
                  )}
                </div>

                {profile.languages.length ? (
                  <>
                    <h3 className="mt-6 text-[0.8rem] font-semibold text-ink-700">Languages</h3>
                    <p className="mt-2.5 text-[0.9375rem] text-ink-800">
                      {profile.languages.join(", ")}
                    </p>
                  </>
                ) : null}
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      <section className="bg-white py-20 lg:py-24">
        <div className="container-site">
          <SectionHeading
            eyebrow="Lessons"
            title={`Lessons with ${firstName}`}
            copy="Prices are shown in the currency of the region you are browsing from, exactly as this teacher set them."
          />

          {gigs.length > 0 ? (
            <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {gigs.map((gig, i) => (
                <Reveal key={gig.id} delay={i * 0.06} className="h-full">
                  <GigCard gig={gig} />
                </Reveal>
              ))}
            </div>
          ) : (
            <div className="mt-12">
              <Empty>{firstName} has not published any lessons yet. Please check back soon.</Empty>
            </div>
          )}

          <Reveal delay={0.12}>
            <div className="mt-12 flex justify-center">
              <ButtonLink href="/teachers" variant="outline" size="lg">
                Browse all teachers
              </ButtonLink>
            </div>
          </Reveal>
        </div>
      </section>

      {/*
        The other way into a conversation.

        A booking opens a thread, and so does this. There is no third way and
        there is no way at all from the teacher's side, which is what "no cold
        messages to children" means in practice: an adult on this platform
        cannot reach a student who has not first booked with them or asked them
        for something.
      */}
      <section className="py-20 lg:py-24">
        <div className="container-site">
          <div className="mx-auto max-w-2xl">
            <Reveal>
              <CustomPlanForm
                teacherProfileId={profile.id}
                teacherName={profile.displayName}
                currency={currencyFor(region)}
                signedIn={Boolean(viewer)}
              />
            </Reveal>
          </div>
        </div>
      </section>

      <CtaBand />
    </>
  );
}
