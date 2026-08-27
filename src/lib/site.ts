export const site = {
  name: "Lemon Learning",
  fullName: "Lemon Learning",
  short: "LL",
  tutor: "Jayanath Perera",
  credentials: "FCPA | FCMA | CGMA | MBA (Distinction)",
  tagline: "From the school classroom to a global finance career.",
  description:
    "One-to-one coaching in Commerce, Accounting, Finance and CIMA for school students, university students and future finance professionals across New Zealand, Australia and Sri Lanka.",
  url: "https://lemonlearning.co.nz",
  email: "hello@lemonlearning.co.nz",
  phone: "+64 21 000 0000",
  location: "Auckland, New Zealand",
  socials: {
    linkedin: "https://www.linkedin.com/",
    facebook: "https://www.facebook.com/",
    youtube: "#",
  },
} as const;

export const nav = [
  { label: "Home", href: "/" },
  { label: "About", href: "/about" },
  { label: "Courses", href: "/courses" },
  { label: "Testimonials", href: "/testimonials" },
  { label: "Resources", href: "/resources" },
  { label: "Contact", href: "/contact" },
] as const;

/**
 * Recruiting teachers, kept out of `nav` on purpose.
 *
 * Two reasons. `nav` speaks to students and the parents paying for lessons,
 * and "teach with us" addresses a different audience entirely, so it competes
 * for attention it should not have. And measured: a seventh item overflows
 * the desktop bar at every width once the bar also carries a region control,
 * an account link and the booking button. It lives in the footer, on the
 * account page, and wherever a page has room to invite someone properly.
 */
export const teachNav = { label: "Teach with us", href: "/teach" } as const;

/** The public teacher directory. Reachable from the footer and the drawer. */
export const teachersNav = { label: "Our teachers", href: "/teachers" } as const;

/**
 * The signed-in entry point, kept out of `nav` on purpose.
 *
 * `nav` is the marketing site's own list and drives the desktop bar, the
 * mobile drawer and the footer. The account link belongs to the app rather
 * than the brochure, so it sits beside them instead of inside them.
 *
 * The label is fixed rather than swapping to "Sign in" when signed out. The
 * header is a client component and the session cookie is httpOnly, so it
 * cannot see one without a request per page load, and reading cookies in the
 * root layout would make every marketing page render dynamically. A signed-out
 * visitor following this link lands on /login, which is where they were going.
 */
export const accountNav = { label: "Account", href: "/account" } as const;

export const regions = [
  { name: "New Zealand", flag: "/images/flags/new-zealand.png", tz: "Pacific/Auckland" },
  { name: "Australia", flag: "/images/flags/australia.png", tz: "Australia/Sydney" },
  { name: "Sri Lanka", flag: "/images/flags/sri-lanka.png", tz: "Asia/Colombo" },
] as const;
