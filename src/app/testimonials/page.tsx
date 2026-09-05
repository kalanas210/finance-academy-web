import type { Metadata } from "next";
import Image from "next/image";
import { Quote, Star } from "lucide-react";
import { PageHero } from "@/components/layout/page-hero";
import { SectionHeading } from "@/components/ui/section-heading";
import { Reveal } from "@/components/ui/reveal";
import { CtaBand } from "@/components/home/cta-band";
import { TestimonialGrid } from "@/components/testimonials/testimonial-grid";
import { TestimonialForm } from "@/components/testimonials/testimonial-form";
import { studentValues, successStories, testimonials } from "@/lib/content";

export const metadata: Metadata = {
  title: "Student Testimonials",
  description:
    "Real experiences from university and CIMA students across New Zealand, Australia and Sri Lanka.",
};

const featured = testimonials[1];

export default function TestimonialsPage() {
  return (
    <>
      <PageHero
        breadcrumb="Testimonials"
        eyebrow="Student testimonials"
        title={
          <>
            Real experiences. <span className="mark-lemon">Meaningful progress.</span>
          </>
        }
        copy="Every student has different goals, challenges and learning styles. One-to-one coaching is designed to provide personalised support, practical explanations and the confidence students need to progress."
      />

      {/* Featured */}
      <section className="py-20 lg:py-24">
        <div className="container-site">
          <Reveal>
            <figure className="relative overflow-hidden rounded-2xl border border-line bg-white p-8 shadow-[var(--shadow-lift)] sm:p-12">
              <Quote className="absolute right-8 top-6 size-24 text-brand-50" />
              <div className="relative">
                <div className="flex gap-1">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star key={i} className="size-4 fill-accent-400 text-accent-400" />
                  ))}
                </div>
                <blockquote className="mt-6 max-w-3xl">
                  <p className="text-[clamp(1.35rem,2.6vw,2rem)] leading-[1.25] text-ink-900">
                    &ldquo;{featured.quote}&rdquo;
                  </p>
                  <p className="mt-6 max-w-2xl text-[1.0625rem] leading-relaxed text-ink-500">
                    {featured.body}
                  </p>
                </blockquote>
                <figcaption className="mt-8 flex items-center gap-4 border-t border-line pt-6">
                  <span className="grid size-12 place-items-center rounded-full bg-pine-800 font-sans text-[0.8rem] font-bold text-accent-300">
                    {featured.initials}
                  </span>
                  <div>
                    <p className="font-semibold text-ink-900">{featured.name}</p>
                    <p className="mt-0.5 flex items-center gap-2 text-[0.85rem] text-ink-400">
                      <Image
                        src={featured.flag}
                        alt=""
                        width={20}
                        height={14}
                        className="h-3.5 w-5 rounded-[2px] object-cover"
                      />
                      {featured.role} · {featured.country}
                    </p>
                  </div>
                </figcaption>
              </div>
            </figure>
          </Reveal>
        </div>
      </section>

      {/* Grid + filters */}
      <section className="bg-white py-20 lg:py-24">
        <div className="container-site">
          <SectionHeading
            eyebrow="All testimonials"
            title="What students say"
            copy="Filter by qualification or subject area."
          />
          <Reveal delay={0.08} className="mt-10">
            <TestimonialGrid />
          </Reveal>
        </div>
      </section>

      {/* Success stories */}
      <section className="py-20 lg:py-24">
        <div className="container-site">
          <SectionHeading
            align="center"
            eyebrow="Student success stories"
            title={
              <>
                Challenge, support, <span className="text-brand-600">result</span>
              </>
            }
          />
          <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {successStories.map((s, i) => (
              <Reveal key={s.title} delay={i * 0.07}>
                <article className="flex h-full flex-col rounded-2xl border border-line bg-white p-7">
                  <h3 className="text-[1.2rem] leading-snug">{s.title}</h3>
                  <div className="mt-6 space-y-5">
                    <Block label="The challenge" tone="warn">
                      {s.challenge}
                    </Block>
                    <Block label="The support" tone="brand">
                      {s.support}
                    </Block>
                    <Block label="The result" tone="good">
                      {s.result}
                    </Block>
                  </div>
                </article>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* What students value */}
      <section className="bg-canvas-2 py-20 lg:py-24">
        <div className="container-site">
          <SectionHeading align="center" eyebrow="What students value" title="Consistently mentioned" />
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {studentValues.map((v, i) => (
              <Reveal key={v.title} delay={i * 0.05}>
                <div className="h-full rounded-2xl border border-line bg-white p-6">
                  <h3 className="text-[1.05rem] leading-snug">{v.title}</h3>
                  <p className="mt-2.5 text-[0.875rem] leading-relaxed text-ink-500">{v.copy}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Submit */}
      <section className="py-20 lg:py-24">
        <div className="container-site">
          <div className="grid gap-12 lg:grid-cols-[.8fr_1.2fr] lg:gap-16">
            <div className="pin-tall lg:self-start">
              <SectionHeading
                eyebrow="Share your experience"
                title={
                  <>
                    Student, parent or <span className="text-brand-600">teacher</span> - we would
                    love to hear from you
                  </>
                }
                copy="Whether you have taken sessions, supported your child through them, or taught on Lemon Learning yourself, your feedback helps other families and teachers considering us."
              />
              <Reveal delay={0.08}>
                <p className="mt-6 rounded-2xl border border-line bg-white p-5 text-[0.875rem] leading-relaxed text-ink-500">
                  <strong className="font-semibold text-ink-900">Your privacy comes first.</strong>{" "}
                  Choose to display your full name, first name only, initials, or stay anonymous.
                  Nothing, names, photographs or results, is published without your consent.
                </p>
              </Reveal>
            </div>

            <Reveal delay={0.1}>
              <TestimonialForm />
            </Reveal>
          </div>
        </div>
      </section>

      <CtaBand />
    </>
  );
}

function Block({
  label,
  tone,
  children,
}: {
  label: string;
  tone: "warn" | "brand" | "good";
  children: React.ReactNode;
}) {
  const dot =
    tone === "warn" ? "bg-accent-400" : tone === "brand" ? "bg-brand-400" : "bg-emerald-400";
  return (
    <div>
      <p className="flex items-center gap-2 text-[0.8rem] font-semibold text-ink-500">
        <span className={`size-1.5 rounded-full ${dot}`} />
        {label}
      </p>
      <p className="mt-2 text-[0.9rem] leading-relaxed text-ink-600">{children}</p>
    </div>
  );
}
