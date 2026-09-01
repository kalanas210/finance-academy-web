import Image from "next/image";
import Link from "next/link";
import { Mail, MapPin, Phone } from "lucide-react";
import { FacebookIcon, LinkedinIcon, YoutubeIcon } from "@/components/ui/brand-icons";
import { accountNav, nav, regions, site, teachersNav, teachNav } from "@/lib/site";
import { Arrow } from "@/components/ui/button";

const quickLinks = [...nav.filter((n) => n.href !== "/"), teachersNav, teachNav, accountNav];

const programmes = [
  { label: "School Commerce & Accounting", href: "/courses#school" },
  { label: "University Commerce", href: "/courses#university" },
  { label: "CIMA Certificate to Strategic", href: "/courses#cima" },
  { label: "Case Study Preparation", href: "/courses#cima" },
  { label: "Professional Development", href: "/courses#professional" },
];

export function SiteFooter() {
  return (
    <footer className="border-t-[3px] border-t-accent-400 bg-shell-2 text-white">
      <div className="container-site">
        {/* Newsletter */}
        <div className="grid gap-8 border-b border-white/10 py-14 lg:grid-cols-[1.1fr_1fr] lg:items-center lg:gap-16">
          <div>
            <h2 className="text-[clamp(1.5rem,2.4vw,2rem)] text-white">
              Study notes, exam tips and CIMA insights, straight to your inbox.
            </h2>
          </div>
          <form className="flex w-full flex-col gap-3 sm:flex-row">
            <label htmlFor="footer-email" className="sr-only">
              Email address
            </label>
            <input
              id="footer-email"
              type="email"
              required
              placeholder="you@example.com"
              /* flex-1 is held back to sm on purpose: the form is a column
                 below that, where flex-1 would size the input's HEIGHT from a
                 zero basis and collapse the field to a 23px sliver. */
              className="h-[52px] w-full min-w-0 rounded-[6px] border border-white/15 bg-white/5 px-5 text-base text-white placeholder:text-white/35 transition-colors focus:border-accent-400 focus:outline-none sm:flex-1 sm:text-sm"
            />
            <button
              type="submit"
              className="group inline-flex h-[52px] items-center justify-center gap-3 rounded-[6px] bg-accent-400 px-7 text-sm font-semibold text-pine-950 transition-colors hover:bg-accent-300"
            >
              Subscribe <Arrow />
            </button>
          </form>
        </div>

        {/* Columns */}
        <div className="grid gap-12 py-16 md:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1.2fr]">
          <div>
            <div className="flex items-center gap-4">
              <Image
                src="/logo.jpeg"
                alt="Lemon Learning"
                width={1254}
                height={1254}
                className="size-16 shrink-0 rounded-[8px] object-contain shadow-sm"
              />
              <div className="flex flex-col leading-tight">
                <span className="text-[1.35rem] font-bold tracking-tight text-white">
                  Lemon Learning
                </span>
                <span className="mt-1 text-[0.55rem] font-bold uppercase tracking-[0.25em] text-accent-300">
                  School · University · Professional
                </span>
              </div>
            </div>
            <p className="mt-7 max-w-sm text-[0.85rem] leading-[1.75] text-[#a3b3a8]">
              One-to-one coaching in Commerce, Accounting, Finance and CIMA, from the school
              classroom to professional qualifications, led by an international finance executive
              with more than 20 years of industry experience.
            </p>
            
            <div className="mt-7">
              <span className="inline-flex items-center rounded-full bg-accent-400/10 px-4 py-2 text-[0.75rem] font-bold tracking-[0.1em] text-accent-300 ring-1 ring-accent-400/20">
                FCPA · FCMA · CGMA · MBA
              </span>
            </div>

            <div className="mt-6 flex flex-wrap gap-2.5">
              {regions.map((r) => (
                <span
                  key={r.name}
                  className="flex items-center gap-2 rounded-full bg-white/5 px-3 py-1.5 text-[0.75rem] font-medium text-white/80 transition-colors hover:bg-white/10 ring-1 ring-white/10"
                >
                  <Image
                    src={r.flag}
                    alt=""
                    width={18}
                    height={13}
                    className="h-[14px] w-[20px] rounded-[3px] object-cover shadow-sm"
                  />
                  {r.name}
                </span>
              ))}
            </div>
          </div>

          <FooterCol title="Quick Links">
            {quickLinks.map((l) => (
              <FooterLink key={l.href} href={l.href}>
                {l.label}
              </FooterLink>
            ))}
            {/* The extra "Book a Session" link that sat here pointed at /book.
                Booking now starts on the teacher list, and `quickLinks`
                already carries "Our teachers", so keeping it would put the
                same destination in this column twice. */}
          </FooterCol>

          <FooterCol title="Programmes">
            {programmes.map((l) => (
              <FooterLink key={l.label} href={l.href}>
                {l.label}
              </FooterLink>
            ))}
          </FooterCol>

          <FooterCol title="Get in Touch">
            <li>
              <a
                href={`mailto:${site.email}`}
                className="flex items-start gap-3 text-[#c7d2c9] transition-colors hover:text-accent-300"
              >
                <Mail className="mt-0.5 size-4 shrink-0 text-accent-400" />
                {site.email}
              </a>
            </li>
            <li>
              <a
                href={`tel:${site.phone.replace(/\s/g, "")}`}
                className="flex items-start gap-3 text-[#c7d2c9] transition-colors hover:text-accent-300"
              >
                <Phone className="mt-0.5 size-4 shrink-0 text-accent-400" />
                {site.phone}
              </a>
            </li>
            <li className="flex items-start gap-3 text-[#c7d2c9]">
              <MapPin className="mt-0.5 size-4 shrink-0 text-accent-400" />
              <span>
                {site.location}
                <span className="mt-1 block text-[0.8rem] text-[#8b988d]">
                  Available online worldwide
                </span>
              </span>
            </li>
            <li className="flex gap-2.5 pt-3">
              <Social href={site.socials.linkedin} label="LinkedIn">
                <LinkedinIcon className="size-4" />
              </Social>
              <Social href={site.socials.facebook} label="Facebook">
                <FacebookIcon className="size-4" />
              </Social>
              <Social href={site.socials.youtube} label="YouTube, coming soon">
                <YoutubeIcon className="size-4" />
              </Social>
            </li>
          </FooterCol>
        </div>

        <div className="flex flex-col gap-4 border-t border-white/14 py-7 text-[0.75rem] text-[#7d8d80] sm:flex-row sm:items-center sm:justify-between">
          <p>Copyright © {new Date().getFullYear()} Lemon Learning.</p>
          <p className="flex items-center gap-6">
            {/* /privacy carries the two disclosures this build actually makes:
                that admins can read conversations, and that messages are
                screened. It says on its own face that the full policy is with a
                lawyer. Terms still points at /contact because no terms document
                exists yet, and linking to a page that does not answer the
                question is worse than linking to somebody who can. */}
            <Link href="/privacy" className="transition-colors hover:text-white/85">
              Privacy Policy
            </Link>
            <Link href="/contact" className="transition-colors hover:text-white/85">
              Terms &amp; Conditions
            </Link>
          </p>
        </div>
      </div>
    </footer>
  );
}

function FooterCol({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-[1.05rem] font-semibold text-white">{title}</h3>
      <ul className="mt-4 space-y-1.5 text-[0.85rem]">{children}</ul>
    </div>
  );
}

function FooterLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <li>
      <Link
        href={href}
        className="inline-block py-2 text-[#c7d2c9] transition-colors hover:text-accent-300"
      >
        {children}
      </Link>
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
      aria-label={label}
      target="_blank"
      rel="noreferrer"
      className="grid size-10 place-items-center border border-white/15 text-white/65 transition-colors hover:border-accent-400 hover:bg-accent-400 hover:text-pine-950"
    >
      {children}
    </a>
  );
}
