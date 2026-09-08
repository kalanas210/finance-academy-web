"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { requireDb } from "@/lib/db";
import { audit } from "@/lib/audit";
import { teacherSubjects } from "@/lib/db/schema";
import { requireAdmin } from "@/lib/admin-session";
import { isUuid } from "@/lib/teacher-queries";

/**
 * Everything that writes `teacher_subjects`.
 *
 * A new file rather than an addition to `teacher-actions.ts`, per the S8
 * contract: that file stays reserved for teacher-application/profile/gig
 * concerns.
 */

function field(form: FormData, name: string, max = 500) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Adds a course to what a teacher may be booked for. A repeat add is a silent no-op. */
export async function assignTeacherSubjectAction(form: FormData) {
  const admin = await requireAdmin("/admin");
  const db = requireDb();

  const teacherProfileId = field(form, "teacherProfileId", 40);
  const courseId = field(form, "courseId", 40);
  if (!isUuid(teacherProfileId) || !isUuid(courseId)) return;

  /* A malformed id is caught above; a syntactically valid but nonexistent one
     (a stale option from a page left open too long) still only reaches the
     FK constraint, so the insert is wrapped rather than left to throw an
     uncaught 500 back at the admin. */
  let row: { id: string } | undefined;
  try {
    [row] = await db
      .insert(teacherSubjects)
      .values({ teacherProfileId, courseId })
      .onConflictDoNothing({ target: [teacherSubjects.teacherProfileId, teacherSubjects.courseId] })
      .returning({ id: teacherSubjects.id });
  } catch {
    return;
  }

  /* No row back means the pair already existed; nothing changed, so nothing
     to audit. */
  if (row) {
    await audit({
      actor: { kind: "admin", id: admin.id },
      action: "teacher_subject.assigned",
      entityType: "teacher_subject",
      entityId: row.id,
      detail: { teacherProfileId, courseId },
    });
  }

  revalidatePath(`/admin/teachers/${teacherProfileId}`);
}

/** Removes a course a teacher was assigned. Scoped by both ids, defence in depth against a tampered form. */
export async function removeTeacherSubjectAction(form: FormData) {
  const admin = await requireAdmin("/admin");
  const db = requireDb();

  const teacherSubjectId = field(form, "teacherSubjectId", 40);
  const teacherProfileId = field(form, "teacherProfileId", 40);
  if (!isUuid(teacherSubjectId) || !isUuid(teacherProfileId)) return;

  let row: { id: string; courseId: string } | undefined;
  try {
    [row] = await db
      .delete(teacherSubjects)
      .where(
        and(
          eq(teacherSubjects.id, teacherSubjectId),
          eq(teacherSubjects.teacherProfileId, teacherProfileId),
        ),
      )
      .returning({ id: teacherSubjects.id, courseId: teacherSubjects.courseId });
  } catch {
    return;
  }

  if (row) {
    await audit({
      actor: { kind: "admin", id: admin.id },
      action: "teacher_subject.removed",
      entityType: "teacher_subject",
      entityId: row.id,
      detail: { teacherProfileId, courseId: row.courseId },
    });
  }

  revalidatePath(`/admin/teachers/${teacherProfileId}`);
}
