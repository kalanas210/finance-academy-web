/**
 * Coaching packages. Prices are PLACEHOLDERS, edit this file only.
 * `sessionMinutes` drives the length of the calendar slot that gets booked.
 *
 * Two price shapes live side by side on purpose. `priceLKR`/`compareAtLKR`
 * are the original rupee fields, still read by the booking wizard and the
 * confirmation screen until S4 reworks checkout. `prices`/`compareAtPrices`
 * are the four-currency shape the marketplace uses from S2 onwards, and are
 * what every public price renders from. `price_lkr` mirrors `priceLKR`; the
 * other three are placeholder figures, not conversions, because nothing in
 * this product converts currency.
 */

import type { GigPrices } from "@/lib/money";

export type CoachingPackage = {
  id: string;
  name: string;
  group: "hours" | "focus";
  hours: number | null;
  /** Length of a single booked session, in minutes. */
  sessionMinutes: number;
  priceLKR: number;
  /** Undiscounted reference price, shown struck-through. Optional. */
  compareAtLKR?: number;
  /** What the public pages render, one figure per currency. */
  prices: GigPrices;
  compareAtPrices?: GigPrices;
  summary: string;
  includes: string[];
  popular?: boolean;
  badge?: string;
};

export const packages: CoachingPackage[] = [
  {
    id: "hours-5",
    name: "5 Hour Package",
    group: "hours",
    hours: 5,
    sessionMinutes: 60,
    priceLKR: 25000,
    prices: {
      price_lkr: 25000,
      price_nzd: 140,
      price_aud: 130,
      price_usd: 85,
    },
    summary: "A focused starter block for a single subject or an upcoming assessment.",
    includes: [
      "5 hours of one-to-one coaching",
      "Personalised topic plan",
      "Practice questions with feedback",
      "Session recordings on request",
    ],
  },
  {
    id: "hours-10",
    name: "10 Hour Package",
    group: "hours",
    hours: 10,
    sessionMinutes: 60,
    priceLKR: 45000,
    prices: {
      price_lkr: 45000,
      price_nzd: 250,
      price_aud: 230,
      price_usd: 150,
    },
    compareAtLKR: 50000,
    compareAtPrices: {
      price_lkr: 50000,
      price_nzd: 280,
      price_aud: 255,
      price_usd: 165,
    },
    popular: true,
    badge: "Most chosen",
    summary: "The most popular option, enough depth to cover a full module properly.",
    includes: [
      "10 hours of one-to-one coaching",
      "Structured study plan for the term",
      "Weekly homework and feedback",
      "Exam technique workshop",
      "WhatsApp support between sessions",
    ],
  },
  {
    id: "hours-14",
    name: "14 Hour Package",
    group: "hours",
    hours: 14,
    sessionMinutes: 60,
    priceLKR: 60000,
    prices: {
      price_lkr: 60000,
      price_nzd: 335,
      price_aud: 310,
      price_usd: 200,
    },
    compareAtLKR: 70000,
    compareAtPrices: {
      price_lkr: 70000,
      price_nzd: 390,
      price_aud: 360,
      price_usd: 235,
    },
    summary: "Extended support across multiple subjects or a full CIMA level.",
    includes: [
      "14 hours of one-to-one coaching",
      "Multi-subject study plan",
      "Progress tracking dashboard",
      "Mock question sets with marking",
      "Priority scheduling",
    ],
  },
  {
    id: "hours-20",
    name: "20 Hour Package",
    group: "hours",
    hours: 20,
    sessionMinutes: 60,
    priceLKR: 80000,
    prices: {
      price_lkr: 80000,
      price_nzd: 445,
      price_aud: 410,
      price_usd: 265,
    },
    compareAtLKR: 100000,
    compareAtPrices: {
      price_lkr: 100000,
      price_nzd: 555,
      price_aud: 515,
      price_usd: 335,
    },
    badge: "Best value",
    summary: "Full-term mentoring from first concept through to the examination.",
    includes: [
      "20 hours of one-to-one coaching",
      "Complete syllabus coverage plan",
      "Assignment and research guidance",
      "Full mock examination with feedback",
      "Career mentoring session included",
      "Priority scheduling",
    ],
  },
  {
    id: "assignment-support",
    name: "Assignment Support",
    group: "focus",
    hours: 3,
    sessionMinutes: 60,
    priceLKR: 15000,
    prices: {
      price_lkr: 15000,
      price_nzd: 85,
      price_aud: 75,
      price_usd: 50,
    },
    summary: "Understand the brief, plan the structure and lift the quality of your submission.",
    includes: [
      "3 hours of guided sessions",
      "Assignment brief breakdown",
      "Structure and argument planning",
      "Referencing and academic-integrity guidance",
    ],
  },
  {
    id: "exam-revision",
    name: "Exam Revision",
    group: "focus",
    hours: 4,
    sessionMinutes: 60,
    priceLKR: 18000,
    prices: {
      price_lkr: 18000,
      price_nzd: 100,
      price_aud: 90,
      price_usd: 60,
    },
    summary: "Intensive revision built around past questions and timed practice.",
    includes: [
      "4 hours of intensive revision",
      "Topic-priority revision map",
      "Past-question walkthroughs",
      "Timed practice with feedback",
    ],
  },
  {
    id: "case-study",
    name: "Case Study Coaching",
    group: "focus",
    hours: 6,
    sessionMinutes: 90,
    priceLKR: 30000,
    prices: {
      price_lkr: 30000,
      price_nzd: 165,
      price_aud: 155,
      price_usd: 100,
    },
    badge: "CIMA",
    summary: "Operational, Management and Strategic case study preparation, end to end.",
    includes: [
      "6 hours across 90-minute sessions",
      "Pre-seen material analysis",
      "Answer structuring framework",
      "Commercial-focus coaching",
      "Full timed mock with examiner-style feedback",
    ],
  },
  {
    id: "career-mentoring",
    name: "Career Mentoring",
    group: "focus",
    hours: 2,
    sessionMinutes: 60,
    priceLKR: 12000,
    prices: {
      price_lkr: 12000,
      price_nzd: 65,
      price_aud: 60,
      price_usd: 40,
    },
    summary: "Practical guidance on entering and progressing in a finance career.",
    includes: [
      "2 mentoring sessions",
      "CV and LinkedIn profile review",
      "Interview preparation",
      "Career pathway planning",
    ],
  },
];

export const discoveryCall = {
  id: "discovery",
  name: "Discovery Session",
  sessionMinutes: 30,
  priceLKR: 0,
  prices: { price_lkr: 0, price_nzd: 0, price_aud: 0, price_usd: 0 },
  summary:
    "A free 30-minute introductory conversation about your subject, goals and how coaching would work for you.",
};

export function getPackage(id: string) {
  if (id === discoveryCall.id) return null;
  return packages.find((p) => p.id === id) ?? null;
}

export const packageGroups = [
  {
    id: "hours" as const,
    label: "Hour Packages",
    copy: "Buy a block of coaching hours and use them across any subject.",
  },
  {
    id: "focus" as const,
    label: "Focused Programmes",
    copy: "Purpose-built programmes for a specific outcome.",
  },
];
