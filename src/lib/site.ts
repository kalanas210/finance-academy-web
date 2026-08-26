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

export const regions = [
  { name: "New Zealand", flag: "/images/flags/new-zealand.png", tz: "Pacific/Auckland" },
  { name: "Australia", flag: "/images/flags/australia.png", tz: "Australia/Sydney" },
  { name: "Sri Lanka", flag: "/images/flags/sri-lanka.png", tz: "Asia/Colombo" },
] as const;
