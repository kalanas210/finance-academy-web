"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { requireDb } from "@/lib/db";
import {
  auditLog,
  gigs,
  priceGuardrails,
  teacherApplicationEvents,
  teacherDocuments,
  teacherProfiles,
  user as userTable,
} from "@/lib/db/schema";
import { ageInYears, parseDateOfBirth } from "@/lib/age";
import { getCurrentUser, requireAdmin, requireUser } from "@/lib/session";
import { remove as removeFile } from "@/lib/storage";
import { guardrails, profileForUser, uniqueSlug } from "@/lib/teacher-queries";
import {
  documentSpec,
  documentsComplete,
  isEditable,
  MIN_TEACHER_AGE,
  missingDocuments,
  STATUS_LABELS,
  SUBJECTS,
  CURRICULA,
  LANGUAGES,
  TEACHER_COUNTRIES,
  type TeacherStatus,
} from "@/lib/teachers";
import type { Currency } from "@/lib/regions";

/**
 * Everything that writes to the teacher marketplace.
 *
 * Two rules run through all of it. Ownership is re-checked on the server for
 * every write, because a form field saying which profile to edit is a
 * suggestion from the browser and nothing more. And every decision an admin
 * makes about a person lands in audit_log, because "who approved this teacher
 * and when" is a question a child-safety incident will eventually ask.
 */

export type ActionState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  ok?: string;
};


function field(form: FormData, name: string, max = 500) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/**
 * A multi-select, narrowed to the options we actually offer.
 *
 * These arrays build the public browse dropdowns, so anything stored here
 * eventually becomes a filter a student sees. Intersecting with the canonical
 * list keeps a crafted request from adding an entry to that menu.
 */
function list(form: FormData, name: string, allowed: readonly string[]) {
  const values = form
    .getAll(name)
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim());

  return [...new Set(values.filter((v) => allowed.includes(v)))].slice(0, 40);
}

/**
 * A price from a form field, or NaN.
 *
 * Validates the shape rather than stripping it. Stripping turned "", "abc"
 * and "free" all into 0, which is a finite non-negative number, so every
 * "please enter a price" check downstream was unreachable and a blank field
 * quietly saved a free lesson.
 */
function money(form: FormData, name: string) {
  const raw = field(form, name, 20).replace(/[\s,]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return NaN;
  return Math.round(Number(raw) * 100) / 100;
}

/** Writes the audit row. Never throws into the caller's happy path. */
async function audit({
  actorId,
  action,
  entityType,
  entityId,
  detail,
}: {
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  detail?: Record<string, unknown>;
}) {
  try {
    const db = requireDb();
    const requestHeaders = await headers();
    await db.insert(auditLog).values({
      actorId,
      action,
      entityType,
      entityId,
      detail: detail ?? null,
      ipAddress:
        requestHeaders.get("cf-connecting-ip") ??
        requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ??
        null,
      userAgent: requestHeaders.get("user-agent")?.slice(0, 500) ?? null,
    });
  } catch (error) {
    /* An audit row that cannot be written must be loud, because the whole
       point of it is being able to answer questions later. */
    console.error("[audit] FAILED TO RECORD:", action, entityId, error);
  }
}

/**
 * The applicant's own profile, or a refusal.
 *
 * Every teacher-side action starts here, so the ownership check exists once.
 */
async function ownProfile() {
  const user = await requireUser("/account/teach");
  const profile = await profileForUser(user.id);
  return { user, profile };
}

/* ────────────────────────────────────────────────────────────────────────────
   Starting an application
   ──────────────────────────────────────────────────────────────────────────── */

export async function startApplicationAction() {
  const user = await requireUser("/account/teach");
  const db = requireDb();

  const dob = user.dateOfBirth ? parseDateOfBirth(user.dateOfBirth) : null;
  const age = dob ? ageInYears(dob) : null;

  /* The age gate again, on the server. The apply button is hidden for an
     under-18 account, but hidden is not the same as refused. */
  if (age === null || age < MIN_TEACHER_AGE) redirect("/account/teach");

  const existing = await profileForUser(user.id);
  if (existing) redirect("/account/teach");

  const slug = await uniqueSlug(user.name);

  await db.transaction(async (tx) => {
    const [profile] = await tx
      .insert(teacherProfiles)
      .values({ userId: user.id, slug, displayName: user.name, status: "draft" })
      .returning({ id: teacherProfiles.id });

    await tx
      .insert(teacherApplicationEvents)
      .values({ teacherProfileId: profile.id, toStatus: "draft", actorId: user.id });
  });

  redirect("/account/teach");
}

/* ────────────────────────────────────────────────────────────────────────────
   Saving the draft
   ──────────────────────────────────────────────────────────────────────────── */

export async function saveApplicationAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const { profile } = await ownProfile();
  if (!profile) return { error: "Start an application first." };
  if (!isEditable(profile.status as TeacherStatus)) {
    return { error: "This application is with us for review, so it cannot be edited right now." };
  }

  const db = requireDb();

  const displayName = field(form, "displayName", 120);
  const country = field(form, "country", 10);
  const headline = field(form, "headline", 160);
  const bio = field(form, "bio", 4000);
  const introVideoUrl = field(form, "introVideoUrl", 300);
  const timezone = field(form, "timezone", 60);
  const step = Number(field(form, "step", 3)) || 0;

  const fieldErrors: Record<string, string> = {};
  if (!displayName) fieldErrors.displayName = "Please give the name students will see.";
  /* Not just non-empty: this value decides which safety document is required,
     so anything we do not recognise has to be refused rather than quietly
     falling through to the "everywhere else" branch. */
  if (!TEACHER_COUNTRIES.some((c) => c.code === country)) {
    fieldErrors.country = "Please choose where you live.";
  }

  /* An intro video is optional, but a link that is not a link is a mistake
     worth catching before an admin has to look at it. */
  if (introVideoUrl && !/^https:\/\/[^\s]+$/i.test(introVideoUrl)) {
    fieldErrors.introVideoUrl = "Please paste a full https:// link, or leave this empty.";
  }

  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  /* The slug follows the display name while the application is still a draft.
     Once approved the URL is public and stops moving on its own. */
  const slug =
    profile.status === "draft" && displayName !== profile.displayName
      ? await uniqueSlug(displayName, profile.id)
      : profile.slug;

  await db
    .update(teacherProfiles)
    .set({
      displayName,
      slug,
      country,
      headline: headline || null,
      bio: bio || null,
      introVideoUrl: introVideoUrl || null,
      timezone: timezone || profile.timezone,
      subjects: list(form, "subjects", SUBJECTS),
      curricula: list(form, "curricula", CURRICULA),
      languages: list(form, "languages", LANGUAGES),
      draftStep: Math.max(profile.draftStep, step),
    })
    .where(eq(teacherProfiles.id, profile.id));

  revalidatePath("/account/teach");
  return { ok: "Saved." };
}

/**
 * The approved teacher editing their own live profile.
 *
 * Deliberately a different action from the application save. That one refuses
 * anything past `needs_info`, which is right: an application under review must
 * not shift under the reviewer. But an approved teacher owns their profile and
 * should be able to fix a typo in their bio without asking an admin.
 *
 * What they may change is narrower than what the application asked for. The
 * name on the profile, the country, and the documents are all part of what was
 * verified, so those stay with the admin. Presentation is theirs.
 */
export async function saveTeacherProfileAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const { profile } = await ownProfile();
  if (!profile) return { error: "You do not have a teaching profile yet." };
  if (profile.status !== "approved") {
    return { error: "Your profile opens for editing once your application is approved." };
  }

  const db = requireDb();

  const headline = field(form, "headline", 160);
  const bio = field(form, "bio", 4000);
  const introVideoUrl = field(form, "introVideoUrl", 300);
  const timezone = field(form, "timezone", 60);
  const subjects = list(form, "subjects", SUBJECTS);

  const fieldErrors: Record<string, string> = {};
  if (introVideoUrl && !/^https:\/\/[^\s]+$/i.test(introVideoUrl)) {
    fieldErrors.introVideoUrl = "Please paste a full https:// link, or leave this empty.";
  }
  if (subjects.length === 0) {
    fieldErrors.subjects = "Please keep at least one subject, so students can find you.";
  }
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  await db
    .update(teacherProfiles)
    .set({
      headline: headline || null,
      bio: bio || null,
      introVideoUrl: introVideoUrl || null,
      timezone: timezone || profile.timezone,
      subjects,
      curricula: list(form, "curricula", CURRICULA),
      languages: list(form, "languages", LANGUAGES),
    })
    .where(eq(teacherProfiles.id, profile.id));

  revalidatePath("/teacher/profile");
  revalidatePath(`/teachers/${profile.slug}`);
  revalidatePath("/teachers");
  return { ok: "Saved. Your public profile is updated." };
}

/**
 * Taking a profile off the public site, or putting it back.
 *
 * A teacher going on leave should not have to be rejected to disappear. The
 * approval itself is untouched, so coming back is one click and not a second
 * round of verification.
 */
export async function toggleProfileLiveAction(form: FormData) {
  const { profile } = await ownProfile();
  if (!profile || profile.status !== "approved") return;

  const db = requireDb();
  const next = form.get("live") === "on";

  await db
    .update(teacherProfiles)
    .set({ isLive: next })
    .where(eq(teacherProfiles.id, profile.id));

  revalidatePath("/teacher");
  revalidatePath("/teacher/profile");
  revalidatePath("/teachers");
  revalidatePath(`/teachers/${profile.slug}`);
}

/* ────────────────────────────────────────────────────────────────────────────
   Submitting
   ──────────────────────────────────────────────────────────────────────────── */

export async function submitApplicationAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const { user, profile } = await ownProfile();
  if (!profile) return { error: "Start an application first." };
  if (!isEditable(profile.status as TeacherStatus)) {
    return { error: "This application has already been sent to us." };
  }

  const db = requireDb();

  const agreed = form.get("agreement") === "on";
  const declared = form.get("childSafety") === "on";

  const fieldErrors: Record<string, string> = {};
  if (!agreed) fieldErrors.agreement = "Please accept the teacher agreement to continue.";
  if (!declared) fieldErrors.childSafety = "Please confirm the child safety declaration.";

  /* Re-derived from the database, not from the form. The wizard shows the
     same list, but what actually got uploaded is the only thing that counts. */
  const documents = await db
    .select({ kind: teacherDocuments.kind })
    .from(teacherDocuments)
    .where(eq(teacherDocuments.teacherProfileId, profile.id));

  const missing = missingDocuments(profile.country, documents);
  if (!documentsComplete(missing)) {
    fieldErrors.documents = "Some required documents are still missing.";
  }
  if (!profile.displayName || !profile.country) {
    fieldErrors.profile = "Your name and country are needed before you can submit.";
  }
  if (profile.subjects.length === 0) {
    fieldErrors.subjects = "Please choose at least one subject you can teach.";
  }

  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  const now = new Date();
  const from = profile.status as TeacherStatus;

  await db.transaction(async (tx) => {
    await tx
      .update(teacherProfiles)
      .set({
        status: "submitted",
        submittedAt: now,
        agreementAcceptedAt: now,
        childSafetyDeclaredAt: now,
        /* A resubmission answers the previous note, so it stops being shown. */
        reviewNote: null,
      })
      .where(eq(teacherProfiles.id, profile.id));

    await tx.insert(teacherApplicationEvents).values({
      teacherProfileId: profile.id,
      fromStatus: from,
      toStatus: "submitted",
      actorId: user.id,
      note: from === "needs_info" ? "Resubmitted after providing more information." : null,
    });
  });

  revalidatePath("/account/teach");
  revalidatePath("/admin/teachers");
  return { ok: "Sent. We will be in touch." };
}

/* ────────────────────────────────────────────────────────────────────────────
   Documents
   ──────────────────────────────────────────────────────────────────────────── */

export async function deleteDocumentAction(form: FormData) {
  const { user, profile } = await ownProfile();
  if (!profile || !isEditable(profile.status as TeacherStatus)) return;

  const id = field(form, "documentId", 40);
  if (!id) return;

  const db = requireDb();

  /* Scoped to this profile, so an id belonging to someone else matches
     nothing rather than deleting their document. */
  const [doc] = await db
    .select()
    .from(teacherDocuments)
    .where(and(eq(teacherDocuments.id, id), eq(teacherDocuments.teacherProfileId, profile.id)))
    .limit(1);

  if (!doc) return;

  await db.delete(teacherDocuments).where(eq(teacherDocuments.id, doc.id));
  await removeFile("private", doc.storagePath);
  await audit({
    actorId: user.id,
    action: "teacher.document.deleted",
    entityType: "teacher_document",
    entityId: doc.id,
    detail: { kind: doc.kind },
  });

  revalidatePath("/account/teach");
}

/* ────────────────────────────────────────────────────────────────────────────
   Admin decisions
   ──────────────────────────────────────────────────────────────────────────── */

const DECISIONS = {
  under_review: { status: "under_review" as const, action: "teacher.review.started" },
  needs_info: { status: "needs_info" as const, action: "teacher.review.needs_info" },
  approved: { status: "approved" as const, action: "teacher.approved" },
  rejected: { status: "rejected" as const, action: "teacher.rejected" },
};

/**
 * Which moves are legal, from where.
 *
 * A decision form posts a status, and without this any status could be posted
 * from any other. The one that matters is `draft`: an application still being
 * written has not been submitted, nobody has agreed to anything, and it must
 * not be approvable. Everything else is the ordinary review loop.
 */
const ALLOWED_TRANSITIONS: Record<TeacherStatus, TeacherStatus[]> = {
  draft: [],
  submitted: ["under_review", "needs_info", "approved", "rejected"],
  under_review: ["needs_info", "approved", "rejected"],
  needs_info: ["under_review", "approved", "rejected"],
  /* An approved teacher can still be taken down, and a rejected one can be
     reconsidered without making them start again. */
  approved: ["under_review", "needs_info", "rejected"],
  rejected: ["under_review", "approved"],
};

/**
 * What must be true before anyone is published as a verified teacher.
 *
 * The reviewer looks at the documents themselves, and no code can do that for
 * them. What code CAN do is refuse to publish somebody whose paperwork is not
 * even present: an application with no police check, or one where the
 * declarations were never accepted. Without this, one mis-click on a draft
 * puts an unchecked adult in front of children wearing a Verified badge.
 */
async function approvalBlockers(profile: {
  id: string;
  country: string | null;
  submittedAt: Date | null;
  agreementAcceptedAt: Date | null;
  childSafetyDeclaredAt: Date | null;
}) {
  const db = requireDb();
  const blockers: string[] = [];

  if (!profile.submittedAt) blockers.push("the application has not been submitted");
  if (!profile.agreementAcceptedAt) blockers.push("the teacher agreement has not been accepted");
  if (!profile.childSafetyDeclaredAt) {
    blockers.push("the child safety declaration has not been signed");
  }

  const documents = await db
    .select({ kind: teacherDocuments.kind, expiresAt: teacherDocuments.expiresAt })
    .from(teacherDocuments)
    .where(eq(teacherDocuments.teacherProfileId, profile.id));

  const missing = missingDocuments(profile.country, documents);
  if (missing.universal.length > 0) {
    blockers.push(
      `these documents are missing: ${missing.universal.map((k) => documentSpec(k).label).join(", ")}`,
    );
  }
  if (missing.safety) blockers.push(`there is no ${missing.safety.title.toLowerCase()}`);

  /* An expired police check is not a check. Comparing the stored YYYY-MM-DD
     against today's, as strings, is correct and needs no timezone reasoning. */
  const today = new Date().toISOString().slice(0, 10);
  const expired = documents.filter((d) => d.expiresAt && d.expiresAt < today);
  if (expired.length > 0) {
    blockers.push(
      `${expired.map((d) => documentSpec(d.kind).label).join(", ")} has already expired`,
    );
  }

  return blockers;
}

export async function decideApplicationAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin("/admin");
  const db = requireDb();

  const profileId = field(form, "profileId", 40);
  const decision = field(form, "decision", 20) as keyof typeof DECISIONS;
  const note = field(form, "note", 2000);
  const adminNote = field(form, "adminNote", 2000);

  const target = DECISIONS[decision];
  if (!profileId || !target) return { error: "That is not a decision we recognise." };

  /* Asking for more, or turning someone down, without saying why leaves the
     applicant with nothing to act on. */
  if ((decision === "needs_info" || decision === "rejected") && !note) {
    return { fieldErrors: { note: "Please write a note explaining what you need." } };
  }

  const [profile] = await db
    .select()
    .from(teacherProfiles)
    .where(eq(teacherProfiles.id, profileId))
    .limit(1);

  if (!profile) return { error: "That application no longer exists." };

  const from = profile.status as TeacherStatus;
  const approving = decision === "approved";
  const now = new Date();

  if (!ALLOWED_TRANSITIONS[from].includes(target.status)) {
    return {
      error: `An application that is ${STATUS_LABELS[from].toLowerCase()} cannot be moved to ${STATUS_LABELS[target.status].toLowerCase()}.`,
    };
  }

  if (approving) {
    const blockers = await approvalBlockers(profile);
    if (blockers.length > 0) {
      return {
        error: `This cannot be approved yet, because ${blockers.join("; and ")}. Ask the applicant for what is missing rather than approving around it.`,
      };
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .update(teacherProfiles)
      .set({
        status: target.status,
        reviewNote: note || null,
        adminNotes: adminNote || profile.adminNotes,
        /* Approval is the only thing that makes a profile public, and a
           reversal takes it straight back down. */
        isLive: approving,
        verifiedAt: approving ? now : profile.verifiedAt,
        verifiedBy: approving ? admin.id : profile.verifiedBy,
      })
      .where(eq(teacherProfiles.id, profile.id));

    /* Written unconditionally, not only on approval. A teacher who is later
       rejected or asked for more must stop being a teacher; leaving the flag
       set would keep the portal open to somebody we have just un-approved. */
    await tx
      .update(userTable)
      .set({ isTeacher: approving })
      .where(eq(userTable.id, profile.userId));

    await tx.insert(teacherApplicationEvents).values({
      teacherProfileId: profile.id,
      fromStatus: from,
      toStatus: target.status,
      note: note || null,
      actorId: admin.id,
    });
  });

  await audit({
    actorId: admin.id,
    action: target.action,
    entityType: "teacher_profile",
    entityId: profile.id,
    detail: { from, to: target.status, displayName: profile.displayName },
  });

  revalidatePath("/admin/teachers");
  revalidatePath(`/admin/teachers/${profile.id}`);
  revalidatePath("/teachers");
  revalidatePath(`/teachers/${profile.slug}`);

  return { ok: `Marked as ${target.status.replace("_", " ")}.` };
}

/** Corrects an expiry an applicant typed wrongly. */
export async function updateDocumentExpiryAction(form: FormData) {
  const admin = await requireAdmin("/admin");
  const db = requireDb();

  const id = field(form, "documentId", 40);
  const expiresAt = field(form, "expiresAt", 12);
  if (!id) return;

  await db
    .update(teacherDocuments)
    .set({ expiresAt: expiresAt || null })
    .where(eq(teacherDocuments.id, id));

  await audit({
    actorId: admin.id,
    action: "teacher.document.expiry_updated",
    entityType: "teacher_document",
    entityId: id,
    detail: { expiresAt: expiresAt || null },
  });

  revalidatePath("/admin/teachers");
}

/** Removes a seeded profile. Refuses anything that is not seeded. */
export async function deleteMockTeacherAction(form: FormData) {
  const admin = await requireAdmin("/admin");
  const db = requireDb();

  const profileId = field(form, "profileId", 40);
  if (!profileId) return;

  const [profile] = await db
    .select()
    .from(teacherProfiles)
    .where(and(eq(teacherProfiles.id, profileId), eq(teacherProfiles.isMock, true)))
    .limit(1);

  if (!profile) return;

  const documents = await db
    .select()
    .from(teacherDocuments)
    .where(eq(teacherDocuments.teacherProfileId, profile.id));

  /* Delete the account, not just the profile. A seeded teacher's user row is
     seeded too, and removing only the profile would leave an orphan holding
     the reserved email, which then collides the next time the seed runs. The
     profile has onDelete: cascade from user, so this takes both. */
  await db.delete(userTable).where(eq(userTable.id, profile.userId));

  for (const doc of documents) await removeFile("private", doc.storagePath);
  if (profile.photoPath) await removeFile("public", profile.photoPath);

  await audit({
    actorId: admin.id,
    action: "teacher.mock.deleted",
    entityType: "teacher_profile",
    entityId: profile.id,
    detail: { displayName: profile.displayName },
  });

  revalidatePath("/admin/teachers");
  revalidatePath("/teachers");
}

/* ────────────────────────────────────────────────────────────────────────────
   Guardrails
   ──────────────────────────────────────────────────────────────────────────── */

export async function saveGuardrailsAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin("/admin");
  const db = requireDb();

  const currencies: Currency[] = ["LKR", "NZD", "AUD", "USD"];
  const fieldErrors: Record<string, string> = {};
  const rows: { currency: Currency; minPrice: number; maxPrice: number }[] = [];

  for (const currency of currencies) {
    const min = money(form, `min_${currency}`);
    const max = money(form, `max_${currency}`);

    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      fieldErrors[currency] = "Please enter both a minimum and a maximum.";
      continue;
    }
    if (min > max) {
      fieldErrors[currency] = "The minimum cannot be more than the maximum.";
      continue;
    }
    rows.push({ currency, minPrice: min, maxPrice: max });
  }

  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  for (const row of rows) {
    await db
      .insert(priceGuardrails)
      .values({ ...row, updatedBy: admin.id })
      .onConflictDoUpdate({
        target: priceGuardrails.currency,
        set: { minPrice: row.minPrice, maxPrice: row.maxPrice, updatedBy: admin.id },
      });
  }

  await audit({
    actorId: admin.id,
    action: "guardrails.updated",
    entityType: "price_guardrails",
    entityId: "all",
    detail: { rows },
  });

  revalidatePath("/admin/guardrails");
  revalidatePath("/teacher/gigs");
  return { ok: "Limits saved." };
}

/* ────────────────────────────────────────────────────────────────────────────
   Gigs
   ──────────────────────────────────────────────────────────────────────────── */

export async function saveGigAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=%2Fteacher%2Fgigs");

  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") {
    return { error: "Only approved teachers can publish gigs." };
  }

  const db = requireDb();
  const gigId = field(form, "gigId", 40);

  const title = field(form, "title", 140);
  const description = field(form, "description", 4000);
  const subject = field(form, "subject", 80);
  const type = field(form, "type", 20) === "group" ? "group" : "one_on_one";
  const durationMinutes = Number(field(form, "durationMinutes", 5)) || 60;
  const seatCapacity = Number(field(form, "seatCapacity", 4)) || 0;
  const status = field(form, "status", 12) === "live" ? "live" : "draft";

  const fieldErrors: Record<string, string> = {};
  if (!title) fieldErrors.title = "Please give this a title students will understand.";
  if (!subject) fieldErrors.subject = "Please choose a subject.";
  if (durationMinutes < 15 || durationMinutes > 300) {
    fieldErrors.durationMinutes = "Please choose a length between 15 and 300 minutes.";
  }
  if (type === "group" && (seatCapacity < 2 || seatCapacity > 50)) {
    fieldErrors.seatCapacity = "A group class needs between 2 and 50 seats.";
  }

  /* Prices are checked against the admin's limits for each currency
     separately. There is no conversion here and there never will be: a price
     that is fine in rupees says nothing about one in dollars. */
  const limits = await guardrails();
  const prices: Record<string, number> = {};

  for (const limit of limits) {
    const value = money(form, `price_${limit.currency}`);
    if (!Number.isFinite(value)) {
      fieldErrors[`price_${limit.currency}`] = "Please enter a price.";
      continue;
    }
    if (value < limit.minPrice || value > limit.maxPrice) {
      fieldErrors[`price_${limit.currency}`] =
        `Please keep this between ${limit.minPrice} and ${limit.maxPrice} ${limit.currency}.`;
      continue;
    }
    prices[limit.currency] = value;
  }

  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  const values = {
    teacherProfileId: profile.id,
    title,
    description: description || null,
    subject,
    curricula: list(form, "curricula", CURRICULA),
    durationMinutes,
    type: type as "one_on_one" | "group",
    seatCapacity: type === "group" ? seatCapacity : null,
    priceLkr: prices.LKR,
    priceNzd: prices.NZD,
    priceAud: prices.AUD,
    priceUsd: prices.USD,
    status: status as "draft" | "live",
  };

  if (gigId) {
    /* Scoped to this teacher, so an id from another profile updates nothing. */
    await db
      .update(gigs)
      .set(values)
      .where(and(eq(gigs.id, gigId), eq(gigs.teacherProfileId, profile.id)));
  } else {
    const slug = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "gig"}-${Date.now().toString(36)}`;
    await db.insert(gigs).values({ ...values, slug });
  }

  revalidatePath("/teacher/gigs");
  revalidatePath(`/teachers/${profile.slug}`);
  return { ok: gigId ? "Saved." : "Created." };
}

export async function deleteGigAction(form: FormData) {
  const user = await getCurrentUser();
  if (!user) return;

  const profile = await profileForUser(user.id);
  if (!profile) return;

  const gigId = field(form, "gigId", 40);
  if (!gigId) return;

  const db = requireDb();
  await db.delete(gigs).where(and(eq(gigs.id, gigId), eq(gigs.teacherProfileId, profile.id)));

  revalidatePath("/teacher/gigs");
  revalidatePath(`/teachers/${profile.slug}`);
}
