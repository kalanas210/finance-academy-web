import type { Metadata } from "next";
import Image from "next/image";
import { CalendarCheck2, Clock3, Mail, MapPin, Phone } from "lucide-react";
import { PageHero } from "@/components/layout/page-hero";
import { SectionHeading } from "@/components/ui/section-heading";
import { Reveal } from "@/components/ui/reveal";
import { Accordion } from "@/components/ui/accordion";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { ContactForm } from "@/components/contact/contact-form";
import { LinkedinIcon, FacebookIcon } from "@/components/ui/brand-icons";
import { faqs } from "@/lib/content";
import { regions, site } from "@/lib/site";

export const metadata: Metadata = {
  title: "Contact",
  description:
    "Get in touch about university studies, CIMA qualifications or career development. Online coaching across New Zealand, Australia and Sri Lanka.",
};

export default function ContactPage() {
  return (
    <>
      <PageHero
        breadcrumb="Contact"
        eyebrow="Contact"
        title={
          <>
            Let&apos;s <span className="text-accent-400">talk</span>
          </>
        }
        copy="Whether you need help with university studies, professional accounting qualifications or career development, I'd love to hear from you."
      />

      <section className="py-20 lg:py-28">
        <div className="container-site">
          <div className="grid gap-12 lg:grid-cols-[.85fr_1.15fr] lg:gap-16">
            {/* Contact details */}
            <div className="pin-tall lg:self-start">
              <Reveal>
                <div className="rounded-2xl border border-line bg-white p-7">
                  <p className="text-[1.35rem] text-ink-900">{site.tutor}</p>
                  <p className="mt-1.5 text-[0.72rem] font-semibold uppercase tracking-[0.16em] text-brand-600">
                    {site.credentials}
                  </p>

                  <ul className="mt-7 space-y-5">
                    <Item icon={Mail} label="Email">
                      <a href={`mailto:${site.email}`} className="hover:text-brand-700">
                        {site.email}
                      </a>
                    </Item>
                    <Item icon={Phone} label="Mobile">
                      <a
                        href={`tel:${site.phone.replace(/\s/g, "")}`}
                        className="hover:text-brand-700"
                      >
                        {site.phone}
                      </a>
                    </Item>
                    <Item icon={MapPin} label="Based in">
                      {site.location}
                    </Item>
                    <Item icon={Clock3} label="Session times">
                      Weekday evenings and Saturday daytime (NZ time)
                    </Item>
                  </ul>

                  <div className="mt-7 border-t border-line pt-6">
                    <p className="text-[0.7rem] font-bold uppercase tracking-[0.16em] text-ink-400">
                      Available online across
                    </p>
                    <div className="mt-4 flex flex-wrap gap-2">
                      {regions.map((r) => (
                        <span
                          key={r.name}
                          className="flex items-center gap-2 rounded-[5px] bg-canvas-2 px-3 py-1.5 text-[0.78rem] font-medium text-ink-700"
                        >
                          <Image
                            src={r.flag}
                            alt=""
                            width={20}
                            height={14}
                            className="h-3.5 w-5 rounded-[2px] object-cover"
                          />
                          {r.name}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="mt-7 flex gap-2.5">
                    <Social href={site.socials.linkedin} label="LinkedIn">
                      <LinkedinIcon className="size-4" />
                    </Social>
                    <Social href={site.socials.facebook} label="Facebook">
                      <FacebookIcon className="size-4" />
                    </Social>
                  </div>
                </div>
              </Reveal>

              <Reveal delay={0.08}>
                <div className="mt-5 overflow-hidden rounded-2xl bg-navy-900 p-7 text-white">
                  <span className="grid size-11 place-items-center rounded-xl bg-accent-500/15 text-accent-300 ring-1 ring-accent-400/20">
                    <CalendarCheck2 className="size-5" />
                  </span>
                  <h3 className="mt-5 text-[1.2rem] text-white">Prefer to just book?</h3>
                  <p className="mt-2.5 text-[0.9rem] leading-relaxed text-white/60">
                    The discovery session is free and takes 30 minutes. Pick a time that suits you.
                  </p>
                  <ButtonLink href="/book" variant="primary" size="sm" className="mt-6">
                    Book a session <Arrow />
                  </ButtonLink>
                </div>
              </Reveal>
            </div>

            {/* Form */}
            <div>
              <SectionHeading
                eyebrow="Send a message"
                title="Tell me what you need help with"
                copy="The more detail you share about your course and timeline, the more useful my first reply will be."
              />
              <Reveal delay={0.08} className="mt-8">
                <ContactForm />
              </Reveal>
            </div>
          </div>
        </div>
      </section>

      <section className="bg-canvas-2 py-20 lg:py-24">
        <div className="container-site">
          <SectionHeading align="center" eyebrow="FAQ" title="Common questions" />
          <Reveal delay={0.08} className="mx-auto mt-12 max-w-3xl">
            <div className="rounded-2xl border border-line bg-white px-6 shadow-[var(--shadow-card)] sm:px-8">
              <Accordion items={faqs} />
            </div>
          </Reveal>
        </div>
      </section>
    </>
  );
}

function Item({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof Mail;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex items-start gap-3.5">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-canvas-2 text-brand-600">
        <Icon className="size-4" />
      </span>
      <div>
        <p className="text-[0.68rem] font-bold uppercase tracking-[0.14em] text-ink-300">{label}</p>
        <p className="mt-1 text-[0.9375rem] font-medium text-ink-800">{children}</p>
      </div>
    </li>
  );
}

function Social({
  href,
  label,
  children,
}: {
  href: string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={label}
      className="grid size-10 place-items-center rounded-full border border-line text-ink-600 transition hover:border-brand-400 hover:bg-brand-600 hover:text-white"
    >
      {children}
    </a>
  );
}
