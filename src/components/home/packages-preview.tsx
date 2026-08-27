import { CalendarCheck2, CreditCard, Video } from "lucide-react";
import { packages } from "@/lib/packages";
import { PackageCard } from "@/components/packages/package-card";
import { SectionHeading } from "@/components/ui/section-heading";
import { Reveal } from "@/components/ui/reveal";
import { Arrow, ButtonLink } from "@/components/ui/button";
import type { RegionId } from "@/lib/regions";

const steps = [
  { icon: CalendarCheck2, title: "Pick a slot", copy: "Choose a package, then a date and time in your own time zone." },
  { icon: CreditCard, title: "Pay securely", copy: "Card payment handled by PayHere, no details stored on this site." },
  { icon: Video, title: "Get your link", copy: "The session lands in your calendar with a video link, instantly." },
];

/**
 * `region` is passed wherever the server already knows it: the four regional
 * landings from their URL, and `/` from the cookie or country header. Left
 * out, the cards fall back to the reader's region from the provider, which is
 * what the static pages elsewhere on the site do.
 */
export function PackagesPreview({ region }: { region?: RegionId }) {
  const featured = packages.filter((p) => p.group === "hours");

  return (
    <section id="packages" className="bg-white py-20 lg:py-28">
      <div className="container-site">
        <SectionHeading
          align="center"
          eyebrow="Session packages"
          title={
            <>
              Simple packages, <span className="text-brand-600">booked in minutes</span>
            </>
          }
          copy="Buy a block of coaching hours and use them across any subject. Focused programmes for assignments, revision, case study and career mentoring are also available."
        />

        <div className="mt-14 grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          {featured.map((p, i) => (
            <Reveal key={p.id} delay={i * 0.06} className="h-full">
              <PackageCard pkg={p} compact region={region} />
            </Reveal>
          ))}
        </div>

        {/* How booking works */}
        <Reveal delay={0.12} className="mt-14">
          <div className="grid gap-px overflow-hidden rounded-2xl border border-line bg-line md:grid-cols-3">
            {steps.map((s, i) => (
              <div key={s.title} className="bg-canvas p-7">
                <div className="flex items-center gap-3">
                  <span className="grid size-10 place-items-center rounded-xl bg-white text-brand-600 ring-1 ring-line">
                    <s.icon className="size-[18px]" />
                  </span>
                  <span className="text-[0.85rem] font-semibold text-ink-400">Step {i + 1}</span>
                </div>
                <h3 className="mt-5 text-[1.1rem]">{s.title}</h3>
                <p className="mt-2 text-[0.9rem] leading-relaxed text-ink-500">{s.copy}</p>
              </div>
            ))}
          </div>
        </Reveal>

        <Reveal delay={0.16}>
          <div className="mt-10 flex flex-col items-center gap-4 sm:flex-row sm:justify-center">
            <ButtonLink href="/teachers" size="lg">
              Book a session <Arrow />
            </ButtonLink>
            {/* This used to open the wizard on its free discovery-call package.
                That package no longer exists, and pointing a second button at
                /teachers would just repeat the one beside it, so the softer
                path now goes where the site already sends "talk to us first"
                traffic. The label still promises a free call, which is a copy
                decision for the client alongside the rest of the single-tutor
                wording on this page. */}
            <ButtonLink href="/contact" variant="outline" size="lg">
              Free 30-min discovery call
            </ButtonLink>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
