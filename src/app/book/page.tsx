import type { Metadata } from "next";
import { CalendarCheck2, ShieldCheck, Video } from "lucide-react";
import { PageHero } from "@/components/layout/page-hero";
import { BookingWizard } from "@/components/booking/booking-wizard";

export const metadata: Metadata = {
  title: "Book a Session",
  description:
    "Choose a coaching package, pick a date and time in your own time zone, pay securely and get your meeting link instantly.",
};

const assurances = [
  { icon: CalendarCheck2, label: "Real availability", copy: "Only genuinely open times are shown." },
  { icon: ShieldCheck, label: "Secure payment", copy: "Handled by PayHere, no card data here." },
  { icon: Video, label: "Instant link", copy: "Calendar invite and video link by email." },
];

export default function BookPage() {
  return (
    <>
      <PageHero
        breadcrumb="Book a Session"
        eyebrow="Book a session"
        title={
          <>
            Reserve your one-to-one <span className="text-accent-400">coaching session</span>
          </>
        }
        copy="Five short steps: choose a package, pick a date and time in your own time zone, share a few details, pay, and your session lands in your calendar."
      >
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {assurances.map((a) => (
            <div
              key={a.label}
              className="flex items-start gap-3.5 rounded-2xl border border-white/10 bg-white/[0.05] p-4 backdrop-blur-sm"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-500/15 text-accent-300 ring-1 ring-accent-400/20">
                <a.icon className="size-[18px]" />
              </span>
              <div>
                <p className="text-[0.875rem] font-semibold text-white">{a.label}</p>
                <p className="mt-1 text-[0.8rem] leading-snug text-white/55">{a.copy}</p>
              </div>
            </div>
          ))}
        </div>
      </PageHero>

      <section className="py-16 lg:py-20">
        <div className="container-site">
          <BookingWizard />
        </div>
      </section>
    </>
  );
}
