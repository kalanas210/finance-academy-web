"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { requireDb } from "@/lib/db";
import { audit } from "@/lib/audit";
import {
  teacherApplicationEvents,
  teacherDocuments,
  teacherProfiles,
  user as userTable,
} from "@/lib/db/schema";
import { ageInYears, parseDateOfBirth } from "@/lib/age";
import { requireAdmin } from "@/lib/admin-session";
import { requireUser } from "@/lib/session";
import { remove as removeFile } from "@/lib/storage";
import { profileForUser, uniqueSlug } from "@/lib/teacher-queries";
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

/**
 * Everything that writes to the teacher marketplace.
 *
 * Two rules run through all of it. Ownership is re-checked on the server for
 * every write, because a form field saying which profile to edit is a
 * suggestion from the browser and nothing more. And every decision an admin
 * makes about a person lands in audit_log, because "who approved this teacher
 * and when" is a question a child-safety incident will eventually ask.
 *
 * This file is the one place both kinds of actor write to the same two history
 * tables, so read the `kind` on every `actor` and every `actorKind` here rather
 * than copying the line above it. The applicant's own moves - starting a draft,
 * submitting, resubmitting, deleting one of their own documents - are `"user"`
 * and come from `requireUser()`; every review decision is `"admin"` and comes
 * from `requireAdmin()`, which reads a different table behind a different
 * cookie. Since S13 the two id spaces no longer overlap, so a row filed under
 * the wrong kind does not merely look untidy: it points the reader at a table
 * the id was never in, and the answer it gives them is silently wrong.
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
      .values({
        teacherProfileId: profile.id,
        toStatus: "draft",
        /* The applicant, not a reviewer: nobody has looked at this yet. S13 put
           administrators in their own table, so `actorId` alone no longer says
           which table an id belongs to and a reader would have to guess. */
        actorId: user.id,
        actorKind: "user",
      });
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
      /* Still the applicant. Submitting and resubmitting are the two moves on
         this table a teacher makes about themselves; every other row on it is
         an admin decision, and the history screen has to be able to tell them
         apart now that the two ids come from different tables. */
      actorId: user.id,
      actorKind: "user",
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
    actor: { kind: "user", id: user.id },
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
      /* The reviewer, from `admin_users`. Filing this as a "user" id would
         point the history screen at the public `user` table, where it would
         either find nothing or - worse - find an unrelated student who happens
         to share the id space. */
      actorId: admin.id,
      actorKind: "admin",
    });
  });

  await audit({
    actor: { kind: "admin", id: admin.id },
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
    actor: { kind: "admin", id: admin.id },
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
    actor: { kind: "admin", id: admin.id },
    action: "teacher.mock.deleted",
    entityType: "teacher_profile",
    entityId: profile.id,
    detail: { displayName: profile.displayName },
  });

  revalidatePath("/admin/teachers");
  revalidatePath("/teachers");
}

