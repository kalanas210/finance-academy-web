import type { Metadata } from "next";
import {
  BadgeCheck,
  CalendarClock,
  Check,
  Coins,
  ShieldCheck,
  Users,
  Video,
  type LucideIcon,
} from "lucide-react";
import { PageHero } from "@/components/layout/page-hero";
import { SectionHeading } from "@/components/ui/section-heading";
import { Reveal } from "@/components/ui/reveal";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { Accordion } from "@/components/ui/accordion";
import { Notice } from "@/components/ui/panel";
import { CtaBand } from "@/components/home/cta-band";
import {
  documentSpec,
  MIN_TEACHER_AGE,
  safetyRequirement,
  TEACHER_COUNTRIES,
  UNIVERSAL_DOCUMENTS,
} from "@/lib/teachers";

export const metadata: Metadata = {
  title: "Teach with us",
  description:
    "Apply to teach Commerce and Accounting one to one, online, to school students in New Zealand, Australia and Sri Lanka. Set your own prices, keep your own hours, and teach through a platform built around child safety.",
};

const reasons: { icon: LucideIcon; title: string; copy: string }[] = [
  {
    icon: Users,
    title: "The students are already here",
    copy: "Families come to us looking for Commerce and Accounting help across NCEA, HSC, VCE, QCE, O/L, A/L, Cambridge and IB. You are listed in front of them rather than advertising on your own.",
  },
  {
    icon: CalendarClock,
    title: "Scheduling and payment are handled",
    copy: "You publish the hours you are free. Students book and pay at that moment, so there is no chasing invoices and no lesson that turns out not to be paid for.",
  },
  {
    icon: Coins,
    title: "You set your own prices",
    copy: "Every lesson carries four prices, in rupees, New Zealand dollars, Australian dollars and US dollars, and you choose each one. Nothing is converted behind your back. We keep 20% of what a student pays.",
  },
  {
    icon: Video,
    title: "Every lesson is recorded",
    copy: "Lessons run in the browser on our own platform and are recorded automatically. Students revise from them, and if anything is ever questioned there is a record that protects you as much as it protects them.",
  },
];

const steps: { title: string; copy: string }[] = [
  {
    title: "Apply",
    copy: "Tell us who you are, what you teach and where you live, then upload your documents. You can save the form and come back to it, and nothing reaches us until you send it.",
  },
  {
    title: "We verify you",
    copy: "A person reads your application and checks each document. It usually takes a few working days. If something is unclear or missing we write to you and reopen the form rather than turning you away.",
  },
  {
    title: "Build your profile and lessons",
    copy: "Write your profile, add a photo and a short introduction, then create your lessons: subject, curriculum, length, one to one or a small group, and your four prices.",
  },
  {
    title: "Students book you",
    copy: "Once you are approved your profile goes live and students can find you, book a time and pay. You teach, and your earnings are paid out weekly.",
  },
];

/**
 * The safety document, country by country.
 *
 * Built from the same functions the application wizard and the server-side
 * submit check use, so this page cannot promise one thing and the form ask
 * for another.
 */
const countryItems = TEACHER_COUNTRIES.map((country) => {
  const requirement = safetyRequirement(country.code);
  const accepted = requirement.anyOf.map((kind) => documentSpec(kind).label);
  const parts = [requirement.copy, `What you upload: ${accepted.join(", or ")}.`];

  if (requirement.anyOf.some((kind) => documentSpec(kind).expires)) {
    parts.push(
      "You give us the expiry date when you upload it, and we write to you before it runs out so your profile stays live.",
    );
  }

  return { q: country.label, a: parts.join(" ") };
});

export default function TeachPage() {
  return (
    <>
      <PageHero
        breadcrumb="Teach"
        eyebrow="Teach with us"
        title={
          <>
            Teach Commerce and Accounting to{" "}
            <span className="mark-lemon">students who need it</span>
          </>
        }
        copy="We match school students in New Zealand, Australia and Sri Lanka with teachers who know their syllabus. Lessons are one to one, online, and booked around the hours you say you are free."
      >
        <div className="mt-10 flex flex-wrap gap-3">
          <ButtonLink href="/account/teach" size="lg">
            Start an application <Arrow />
          </ButtonLink>
          <ButtonLink href="#requirements" variant="outline" size="lg">
            See what we need from you
          </ButtonLink>
        </div>
      </PageHero>

      {/* Why teach here */}
      <section className="py-20 lg:py-28">
        <div className="container-site">
          <SectionHeading
            eyebrow="Why teach with us"
            title={
              <>
                The work you signed up for, without{" "}
                <span className="text-brand-600">the rest of it</span>
              </>
            }
            copy="Finding students, agreeing times, taking payment and keeping a record of what happened in a lesson all sit with us. Your side of it is the teaching."
          />

          <div className="mt-12 grid gap-5 sm:grid-cols-2">
            {reasons.map((reason, i) => (
              <Reveal key={reason.title} delay={i * 0.06}>
                <div className="h-full rounded-2xl border border-line bg-white p-6 sm:p-7">
                  <span className="grid size-11 place-items-center rounded-xl bg-pine-800 text-accent-300">
                    <reason.icon className="size-[18px]" />
                  </span>
                  <h3 className="mt-5 text-[1.15rem]">{reason.title}</h3>
                  <p className="mt-2.5 text-[0.9375rem] leading-relaxed text-ink-500">
                    {reason.copy}
                  </p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="bg-white py-20 lg:py-28">
        <div className="container-site">
          <SectionHeading
            eyebrow="How it works"
            title="Four steps from applying to your first lesson"
            copy="Most of the work is in the first step. After that you are setting up your own profile rather than filling in forms for us."
          />

          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map((step, i) => (
              <Reveal key={step.title} delay={i * 0.06}>
                <div className="h-full rounded-2xl border border-line bg-canvas p-6 sm:p-7">
                  <span className="grid size-10 place-items-center rounded-xl bg-pine-800 text-[0.95rem] font-semibold text-accent-300">
                    {i + 1}
                  </span>
                  <h3 className="mt-5 text-[1.15rem]">{step.title}</h3>
                  <p className="mt-2.5 text-[0.9375rem] leading-relaxed text-ink-500">
                    {step.copy}
                  </p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Requirements */}
      <section id="requirements" className="bg-canvas-2 py-20 lg:py-28">
        <div className="container-site">
          <SectionHeading
            eyebrow="Requirements"
            title="What we need from you"
            copy="Our students are children, and most of their lessons happen with nobody else in the room. Everything below exists for that reason, so please read it before you start."
          />

          <Reveal delay={0.06}>
            <div className="mt-10 max-w-3xl">
              <Notice tone="warn" icon={ShieldCheck} title="This is a safety check, not paperwork">
                We read every application ourselves and we do check the documents. Teachers who
                cannot show us who they are, or cannot show that they are cleared to work with
                children where they live, do not teach here. If that feels like a lot to ask of a
                new teacher, it is the same thing a school would ask of you.
              </Notice>
            </div>
          </Reveal>

          <Reveal delay={0.1}>
            <h3 className="mt-14 text-[1.3rem]">Everyone sends us these three</h3>
            <p className="mt-2.5 max-w-2xl text-[0.9375rem] leading-relaxed text-ink-500">
              Wherever you live, and whatever you teach, your application starts with the same three
              uploads. A photo of a screen is fine as long as we can read it.
            </p>
          </Reveal>

          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {UNIVERSAL_DOCUMENTS.map((kind, i) => {
              const spec = documentSpec(kind);
              return (
                <Reveal key={spec.kind} delay={i * 0.06}>
                  <div className="h-full rounded-2xl border border-line bg-white p-6 sm:p-7">
                    <span className="grid size-10 place-items-center rounded-xl bg-brand-100 text-brand-700">
                      <BadgeCheck className="size-[18px]" />
                    </span>
                    <h4 className="mt-5 text-[1.15rem]">{spec.label}</h4>
                    <p className="mt-2.5 text-[0.9375rem] leading-relaxed text-ink-500">
                      {spec.help}
                    </p>
                  </div>
                </Reveal>
              );
            })}
          </div>

          <Reveal delay={0.06}>
            <h3 className="mt-16 text-[1.3rem]">Then one document for where you live</h3>
            <p className="mt-2.5 max-w-2xl text-[0.9375rem] leading-relaxed text-ink-500">
              This is the clearance that says you may work with children in your own country. Pick
              the country you live in to see the one we ask for.
            </p>
          </Reveal>

          <Reveal delay={0.1}>
            <div className="mt-8 rounded-2xl border border-line bg-white px-6 py-2 sm:px-8">
              <Accordion items={countryItems} defaultOpen={0} />
            </div>
          </Reveal>

          <Reveal delay={0.06}>
            <div className="mt-16 grid gap-5 lg:grid-cols-2">
              <div className="h-full rounded-2xl border border-line bg-white p-6 sm:p-7">
                <h3 className="text-[1.15rem]">Two things that are not documents</h3>
                <ul className="mt-5 space-y-3.5">
                  <li className="flex items-start gap-2.5 text-[0.9375rem] text-ink-800">
                    <span className="mt-[3px] grid size-4 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-700">
                      <Check className="size-2.5" strokeWidth={3.5} />
                    </span>
                    You are {MIN_TEACHER_AGE} or over. Your identity document has to show it, and we
                    check the date of birth against it.
                  </li>
                  <li className="flex items-start gap-2.5 text-[0.9375rem] text-ink-800">
                    <span className="mt-[3px] grid size-4 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-700">
                      <Check className="size-2.5" strokeWidth={3.5} />
                    </span>
                    You sign a child safety declaration. It sets out how you behave with a student,
                    that lessons stay on the platform, and that you report a concern to us rather
                    than handling it alone.
                  </li>
                </ul>
              </div>

              <div className="h-full rounded-2xl border border-line bg-white p-6 sm:p-7">
                <h3 className="text-[1.15rem]">Things worth knowing before you start</h3>
                <ul className="mt-5 space-y-3.5">
                  <li className="flex items-start gap-2.5 text-[0.9375rem] text-ink-800">
                    <span className="mt-[3px] grid size-4 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-700">
                      <Check className="size-2.5" strokeWidth={3.5} />
                    </span>
                    Lessons are recorded, and students under 16 need a parent to agree to that
                    before they can book you.
                  </li>
                  <li className="flex items-start gap-2.5 text-[0.9375rem] text-ink-800">
                    <span className="mt-[3px] grid size-4 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-700">
                      <Check className="size-2.5" strokeWidth={3.5} />
                    </span>
                    Messages with students stay in our chat, where phone numbers, email addresses
                    and outside links are blocked.
                  </li>
                  <li className="flex items-start gap-2.5 text-[0.9375rem] text-ink-800">
                    <span className="mt-[3px] grid size-4 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-700">
                      <Check className="size-2.5" strokeWidth={3.5} />
                    </span>
                    Your documents are stored privately. Only you and our verification admins can
                    open them, and students never see them.
                  </li>
                </ul>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* Apply */}
      <section className="py-20 lg:py-28">
        <div className="container-site">
          <Reveal>
            <div className="mx-auto max-w-3xl rounded-2xl border border-line bg-white p-8 text-center shadow-[var(--shadow-card)] sm:p-12">
              <h2 className="text-[clamp(1.6rem,3vw,2.2rem)]">Ready to send it in?</h2>
              <p className="mx-auto mt-5 max-w-2xl text-[1.0625rem] leading-relaxed text-ink-500">
                The application saves as you go, so you can start now and add a document once it
                arrives. You need an account first, which takes a minute, and you keep the same
                account whether you are teaching or learning.
              </p>
              <div className="mt-9 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
                <ButtonLink href="/account/teach" size="lg">
                  Start an application <Arrow />
                </ButtonLink>
                <ButtonLink href="/contact" variant="outline" size="lg">
                  Ask a question first
                </ButtonLink>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      <CtaBand />
    </>
  );
}
