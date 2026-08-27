import type { TeacherDocument } from "@/lib/db/schema";

/**
 * The rules a teacher application has to satisfy.
 *
 * Kept out of any component so the wizard, the server action that validates a
 * submission, and the admin panel all read the same list. The wizard showing
 * one set of requirements while the server enforces another is exactly the
 * bug this file exists to prevent.
 */

export type DocumentKind =
  | "identity"
  | "selfie"
  | "qualification"
  | "police_vet"
  | "teaching_council_cert"
  | "wwcc"
  | "police_clearance"
  | "child_safety_declaration";

export type TeacherStatus =
  | "draft"
  | "submitted"
  | "under_review"
  | "needs_info"
  | "approved"
  | "rejected";

/** Nobody under this may apply to teach children. */
export const MIN_TEACHER_AGE = 18;

/* ────────────────────────────────────────────────────────────────────────────
   Documents
   ──────────────────────────────────────────────────────────────────────────── */

export type DocumentSpec = {
  kind: DocumentKind;
  label: string;
  help: string;
  /** True where the document itself carries an expiry the applicant enters. */
  expires: boolean;
};

const SPECS: Record<DocumentKind, DocumentSpec> = {
  identity: {
    kind: "identity",
    label: "Photo identification",
    help: "A passport, driver licence or national identity card. The photo page, with your name and date of birth readable.",
    expires: false,
  },
  selfie: {
    kind: "selfie",
    label: "A photo of you holding it",
    help: "A clear photo of your face next to the same document, so we can see they match.",
    expires: false,
  },
  qualification: {
    kind: "qualification",
    label: "Your qualification",
    help: "A degree, teaching qualification or professional membership certificate in the subject you want to teach.",
    expires: false,
  },
  police_vet: {
    kind: "police_vet",
    label: "New Zealand Police vet",
    help: "Your police vetting result. If you hold a current Teaching Council practising certificate instead, upload that.",
    expires: true,
  },
  teaching_council_cert: {
    kind: "teaching_council_cert",
    label: "Teaching Council practising certificate",
    help: "Your current certificate, showing the expiry date.",
    expires: true,
  },
  wwcc: {
    kind: "wwcc",
    label: "Working With Children Check",
    help: "The check for the state you live in. New South Wales, Victoria and Queensland each issue their own.",
    expires: true,
  },
  police_clearance: {
    kind: "police_clearance",
    label: "Police clearance certificate",
    help: "A police clearance or good conduct certificate from the country you live in, issued within the last twelve months.",
    expires: true,
  },
  child_safety_declaration: {
    kind: "child_safety_declaration",
    label: "Signed child safety declaration",
    help: "Only needed if we ask for a signed copy on paper.",
    expires: false,
  },
};

export function documentSpec(kind: DocumentKind) {
  return SPECS[kind];
}

/** Required of every applicant, wherever they live. */
export const UNIVERSAL_DOCUMENTS: DocumentKind[] = ["identity", "selfie", "qualification"];

export type SafetyRequirement = {
  /** Any ONE of these satisfies the safety requirement. */
  anyOf: DocumentKind[];
  title: string;
  copy: string;
};

/**
 * The safety document, by where the teacher lives.
 *
 * These are the client's locked choices, and they are the whole reason the
 * application exists: everything else on the form establishes that a teacher
 * can teach, and this establishes that they may be alone with a child.
 */
export function safetyRequirement(country: string | null | undefined): SafetyRequirement {
  switch (country?.trim().toUpperCase()) {
    case "NZ":
      return {
        anyOf: ["police_vet", "teaching_council_cert"],
        title: "Police vet or practising certificate",
        copy: "New Zealand teachers give us either a Police vetting result or a current Teaching Council practising certificate. Either one is enough.",
      };
    case "AU":
      return {
        anyOf: ["wwcc"],
        title: "Working With Children Check",
        copy: "Australian teachers give us the Working With Children Check for their own state. New South Wales, Victoria and Queensland each issue their own.",
      };
    default:
      return {
        anyOf: ["police_clearance"],
        title: "Police clearance certificate",
        copy: "Teachers in Sri Lanka and everywhere else give us a police clearance or good conduct certificate from the country they live in, issued within the last twelve months.",
      };
  }
}

/** Every document kind this applicant could legitimately upload. */
export function allowedDocuments(country: string | null | undefined): DocumentKind[] {
  return [...UNIVERSAL_DOCUMENTS, ...safetyRequirement(country).anyOf, "child_safety_declaration"];
}

export type MissingDocuments = {
  universal: DocumentKind[];
  /** Set when none of the accepted safety documents has been uploaded. */
  safety: SafetyRequirement | null;
};

/**
 * What is still missing before this application could be submitted.
 *
 * Takes rows rather than a profile so the same function serves the wizard's
 * progress display and the server's submit check.
 */
export function missingDocuments(
  country: string | null | undefined,
  documents: Pick<TeacherDocument, "kind">[],
): MissingDocuments {
  const have = new Set(documents.map((d) => d.kind));
  const safety = safetyRequirement(country);

  return {
    universal: UNIVERSAL_DOCUMENTS.filter((kind) => !have.has(kind)),
    safety: safety.anyOf.some((kind) => have.has(kind)) ? null : safety,
  };
}

export function documentsComplete(missing: MissingDocuments) {
  return missing.universal.length === 0 && missing.safety === null;
}

/* ────────────────────────────────────────────────────────────────────────────
   Status
   ──────────────────────────────────────────────────────────────────────────── */

export const STATUS_LABELS: Record<TeacherStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  under_review: "Under review",
  needs_info: "More information needed",
  approved: "Approved",
  rejected: "Not approved",
};

export const STATUS_COPY: Record<TeacherStatus, string> = {
  draft: "You can come back to this at any time. Nothing is sent until you submit it.",
  submitted: "Thank you. We have your application and will start checking it shortly.",
  under_review: "We are checking your documents now. This usually takes a few working days.",
  needs_info: "We need something more before we can finish. See the note below, then send it back to us.",
  approved: "You are approved. Your profile is live and students can find you.",
  rejected: "We are not able to approve this application. The note below explains why.",
};

/** The applicant may edit and submit in these states, and only these. */
export function isEditable(status: TeacherStatus) {
  return status === "draft" || status === "needs_info";
}

/** Statuses the admin queue treats as waiting on them. */
export const OPEN_STATUSES: TeacherStatus[] = ["submitted", "under_review", "needs_info"];

/* ────────────────────────────────────────────────────────────────────────────
   Profiles
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * A readable, stable URL for a teacher.
 *
 * Ascii only, because a slug lives in a URL and in a support conversation.
 * Names outside the Latin alphabet fall back to a generic stem rather than an
 * empty string, and the caller adds a suffix if it is taken.
 */
export function slugify(name: string) {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

  return slug || "teacher";
}

/** Subjects and curricula a teacher can pick from, shared with the filters. */
export const SUBJECTS = [
  "Accounting",
  "Economics",
  "Business Studies",
  "Commerce",
  "Financial Accounting",
  "Management Accounting",
  "Corporate Finance",
  "Mathematics",
  "Statistics",
  "English",
] as const;

export const CURRICULA = [
  "NCEA",
  "HSC",
  "VCE",
  "QCE",
  "O/L",
  "A/L",
  "Cambridge",
  "IB",
] as const;

export const LANGUAGES = ["English", "Sinhala", "Tamil", "Mandarin", "Hindi"] as const;

/** Where a teacher can be based. Drives the safety document requirement. */
export const TEACHER_COUNTRIES = [
  { code: "NZ", label: "New Zealand" },
  { code: "AU", label: "Australia" },
  { code: "LK", label: "Sri Lanka" },
  { code: "OTHER", label: "Somewhere else" },
] as const;

export function countryLabel(code: string | null | undefined) {
  return TEACHER_COUNTRIES.find((c) => c.code === code)?.label ?? "Not given";
}
