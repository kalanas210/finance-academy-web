import type { RegionId } from "@/lib/regions";

/**
 * The copy that changes with the region.
 *
 * Everything else on the home page is the same story everywhere. What differs
 * is the headline a visitor lands on and, more importantly, the qualifications
 * named back to them: a Colombo parent is looking for O/L and A/L, and a
 * Wellington one for NCEA, and neither should have to read past the other's
 * to find their own.
 *
 * Kept out of regions.ts so the switcher and the provider, both client
 * components, do not carry this into the browser bundle.
 */

export type CurriculumColumn = {
  heading: string;
  items: string[];
};

export type RegionContent = {
  /** Sits in the .eyebrow kicker above the headline. */
  eyebrow: string;
  title: string;
  /** Rendered inside .mark-lemon, so keep it to a phrase. */
  accent: string;
  copy: string;
  /** Fills the <title> and the meta description on the landing page. */
  metaTitle: string;
  metaDescription: string;
  curriculum: {
    eyebrow: string;
    title: string;
    copy: string;
    columns: CurriculumColumn[];
  };
};

export const REGION_CONTENT: Record<RegionId, RegionContent> = {
  nz: {
    eyebrow: "Tutoring in New Zealand",
    title: "NCEA Commerce and Accounting,",
    accent: "taught the way it is assessed",
    copy: "One-to-one coaching for New Zealand students in Accounting, Economics and Business Studies, from Year 9 through to NCEA Level 3 and Scholarship, in your own time zone.",
    metaTitle: "Online Tutoring in New Zealand",
    metaDescription:
      "One-to-one Commerce, Accounting and Economics tutoring for New Zealand students, from Year 9 to NCEA Level 3 and Cambridge, with prices in New Zealand dollars.",
    curriculum: {
      eyebrow: "What we cover",
      title: "Built around the New Zealand curriculum",
      copy: "Lessons follow the achievement standards your school actually assesses, so the practice you do is the practice that counts.",
      columns: [
        {
          heading: "NCEA",
          items: [
            "Commerce, Level 1",
            "Accounting, Levels 2 and 3",
            "Economics, Levels 2 and 3",
            "Business Studies, Levels 2 and 3",
            "Scholarship preparation",
          ],
        },
        {
          heading: "Cambridge",
          items: [
            "IGCSE Accounting, Economics and Business",
            "AS and A2 Accounting",
            "AS and A2 Economics",
            "Past paper technique",
          ],
        },
        {
          heading: "Years 9 and 10",
          items: [
            "Commerce foundations",
            "Financial literacy",
            "Introduction to Accounting",
            "Study habits that carry into NCEA",
          ],
        },
      ],
    },
  },

  au: {
    eyebrow: "Tutoring in Australia",
    title: "HSC, VCE and QCE Business and Accounting,",
    accent: "with a tutor who knows the marking",
    copy: "One-to-one coaching for Australian students in Accounting, Economics and Business Studies, from Year 7 through to the final year of HSC, VCE and QCE.",
    metaTitle: "Online Tutoring in Australia",
    metaDescription:
      "One-to-one Commerce, Accounting and Economics tutoring for Australian students across HSC, VCE and QCE, with prices in Australian dollars.",
    curriculum: {
      eyebrow: "What we cover",
      title: "Built around your state's syllabus",
      copy: "From the middle years through to the final exams. New South Wales, Victoria and Queensland each assess this material differently, so the coaching follows the syllabus you are actually sitting.",
      columns: [
        {
          heading: "New South Wales (HSC)",
          items: [
            "Business Studies, Years 11 and 12",
            "Economics, Years 11 and 12",
            "Commerce and business basics, Years 7 to 10",
            "Extended response technique",
          ],
        },
        {
          heading: "Victoria (VCE)",
          items: [
            "Accounting, Units 1 to 4",
            "Business Management, Units 1 to 4",
            "Economics, Units 1 to 4",
            "School assessed coursework support",
          ],
        },
        {
          heading: "Queensland (QCE)",
          items: [
            "Accounting, Units 1 to 4",
            "Business, Units 1 to 4",
            "Economics, Units 1 to 4",
            "Internal assessment preparation",
          ],
        },
      ],
    },
  },

  lk: {
    eyebrow: "Tutoring in Sri Lanka",
    title: "O/L and A/L Commerce,",
    accent: "in the medium you study in",
    copy: "One-to-one coaching for Sri Lankan students from the Grade 5 scholarship through Ordinary Level and Advanced Level, local and London syllabus, in Sinhala, Tamil or English.",
    metaTitle: "Online Tutoring in Sri Lanka",
    metaDescription:
      "One-to-one Commerce, Accounting and Business Studies tutoring for Sri Lankan students across the Grade 5 scholarship, O/L and A/L, local and London syllabus, priced in rupees.",
    curriculum: {
      eyebrow: "What we cover",
      title: "Local and London syllabus, side by side",
      copy: "Whichever paper you are sitting, and whichever medium you learn in, the coaching follows your own syllabus rather than a general one.",
      columns: [
        {
          heading: "Grade 5 and Ordinary Level",
          items: [
            "Business and Accounting Studies",
            "Commerce",
            "Grade 5 scholarship preparation",
            "Local and London syllabus",
          ],
        },
        {
          heading: "Advanced Level",
          items: [
            "Accounting",
            "Business Studies",
            "Economics",
            "Local and Edexcel or Cambridge London syllabus",
          ],
        },
        {
          heading: "Medium of instruction",
          items: [
            "Sinhala medium",
            "Tamil medium",
            "English medium",
            "Switching medium before A/L",
          ],
        },
      ],
    },
  },

  global: {
    eyebrow: "Wherever you are",
    title: "Cambridge and IB Commerce,",
    accent: "from anywhere in the world",
    copy: "One-to-one coaching in Accounting, Economics and Business for students following Cambridge IGCSE, AS and A2, or the International Baccalaureate, at a time that works in your own time zone.",
    metaTitle: "Online Commerce and Accounting Tutoring",
    metaDescription:
      "One-to-one Cambridge IGCSE, AS, A2 and International Baccalaureate tutoring in Accounting, Economics and Business, from anywhere in the world, priced in US dollars.",
    curriculum: {
      eyebrow: "What we cover",
      title: "International curricula, taught properly",
      copy: "Two examination systems dominate international schools, and the coaching is built for both rather than adapted from a national syllabus.",
      columns: [
        {
          heading: "Cambridge",
          items: [
            "IGCSE Accounting, Economics and Business",
            "AS Level Accounting and Economics",
            "A2 Level Accounting and Economics",
            "Past paper and mark scheme technique",
          ],
        },
        {
          heading: "International Baccalaureate",
          items: [
            "Business Management, SL and HL",
            "Economics, SL and HL",
            "Internal assessment guidance",
            "Extended essay research and structure support",
          ],
        },
        {
          heading: "Beyond school",
          items: [
            "University Commerce subjects",
            "CIMA, Certificate to Strategic",
            "Case study preparation",
            "Career mentoring",
          ],
        },
      ],
    },
  },
};

export function regionContent(region: RegionId) {
  return REGION_CONTENT[region];
}
