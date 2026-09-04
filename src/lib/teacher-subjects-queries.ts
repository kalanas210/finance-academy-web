import "server-only";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { courses, teacherProfiles, teacherSubjects } from "@/lib/db/schema";
import { isUuid } from "@/lib/teacher-queries";

/**
 * Every read `teacher_subjects` needs: what one teacher is assigned, and
 * (for S11's group scheduler) who is assigned to one course.
 */

/** The courses one teacher is currently qualified to teach, for the admin panel. */
export async function teacherSubjectsFor(teacherProfileId: string) {
  const db = getDb();
  if (!db || !isUuid(teacherProfileId)) return [];

  return db
    .select({
      id: teacherSubjects.id,
      courseId: courses.id,
      name: courses.name,
    })
    .from(teacherSubjects)
    .innerJoin(courses, eq(courses.id, teacherSubjects.courseId))
    .where(eq(teacherSubjects.teacherProfileId, teacherProfileId))
    .orderBy(asc(courses.name));
}

/**
 * Every teacher qualified to teach one course.
 *
 * Not read by any S8 screen. Built now for S11's group-occurrence scheduler,
 * which will need "who can teach this class" once scheduling moves off the
 * one-teacher-per-gig assumption `gigs` still carries.
 */
export async function teachersForCourse(courseId: string) {
  const db = getDb();
  if (!db || !isUuid(courseId)) return [];

  return db
    .select({
      teacherProfileId: teacherProfiles.id,
      displayName: teacherProfiles.displayName,
      slug: teacherProfiles.slug,
    })
    .from(teacherSubjects)
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, teacherSubjects.teacherProfileId))
    .where(eq(teacherSubjects.courseId, courseId))
    .orderBy(asc(teacherProfiles.displayName));
}
