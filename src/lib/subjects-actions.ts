"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { requireDb } from "@/lib/db";
import { audit } from "@/lib/audit";
import { courses, subjectCategories } from "@/lib/db/schema";
import { requireAdmin } from "@/lib/admin-session";
import { isUuid } from "@/lib/teacher-queries";
import { slugify } from "@/lib/teachers";

/**
 * Everything that writes the admin price list: subject categories and the
 * courses priced under them.
 *
 * Declared locally rather than imported from `teacher-actions.ts`, per the S8
 * contract, so this file shares no import with a file Builder B edits in the
 * same session.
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
 * A price from a form field, or NaN.
 *
 * Copied from `teacher-actions.ts`'s helper of the same name rather than
 * imported, again per the contract. Validates the shape rather than
 * stripping it, so "", "abc" and "free" all refuse instead of quietly
 * becoming a free course; the regex also means a negative price can never
 * come back from this function, so callers need no separate "non-negative"
 * check.
 */
function money(form: FormData, name: string) {
  const raw = field(form, name, 20).replace(/[\s,]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return NaN;
  return Math.round(Number(raw) * 100) / 100;
}

const CURRENCIES = ["LKR", "NZD", "AUD", "USD"] as const;

/* ────────────────────────────────────────────────────────────────────────────
   Categories
   ──────────────────────────────────────────────────────────────────────────── */

export async function saveCategoryAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin("/admin");
  const db = requireDb();

  const categoryId = field(form, "categoryId", 40);
  const parentId = field(form, "parentId", 40) || null;
  const name = field(form, "name", 140);
  const sortOrder = Math.trunc(Number(field(form, "sortOrder", 10))) || 0;
  const isActive = form.get("isActive") === "on";

  const fieldErrors: Record<string, string> = {};
  if (!name) fieldErrors.name = "Please give this category a name.";
  if (categoryId && !isUuid(categoryId)) fieldErrors.categoryId = "That category id is invalid.";
  if (parentId && !isUuid(parentId)) {
    fieldErrors.parentId = "That parent category id is invalid.";
  } else if (parentId && parentId === categoryId) {
    fieldErrors.parentId = "A category cannot be its own parent.";
  }

  if (parentId && !fieldErrors.parentId) {
    const [parent] = await db
      .select({ id: subjectCategories.id })
      .from(subjectCategories)
      .where(eq(subjectCategories.id, parentId))
      .limit(1);
    if (!parent) fieldErrors.parentId = "That parent category no longer exists.";
  }

  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  let id = categoryId;

  try {
    if (categoryId) {
      const [updated] = await db
        .update(subjectCategories)
        .set({ parentId, name, sortOrder, isActive })
        .where(eq(subjectCategories.id, categoryId))
        .returning({ id: subjectCategories.id });
      if (!updated) return { error: "That category no longer exists." };
    } else {
      /* Generated once, on create, and never rewritten on an edit, the same
         disposable-uniqueness pattern gig slugs used. */
      const slug = `${slugify(name)}-${Date.now().toString(36)}`;
      const [row] = await db
        .insert(subjectCategories)
        .values({ parentId, name, slug, sortOrder, isActive })
        .returning({ id: subjectCategories.id });
      id = row.id;
    }
  } catch {
    return { error: "That category could not be saved. Please try again." };
  }

  await audit({
    actor: { kind: "admin", id: admin.id },
    action: "subject_category.saved",
    entityType: "subject_category",
    entityId: id,
    detail: { name, parentId, sortOrder, isActive },
  });

  revalidatePath("/admin/subjects");
  return { ok: categoryId ? "Saved." : "Added." };
}

/* ────────────────────────────────────────────────────────────────────────────
   Courses
   ──────────────────────────────────────────────────────────────────────────── */

export async function saveCourseAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin("/admin");
  const db = requireDb();

  const courseId = field(form, "courseId", 40);
  const categoryId = field(form, "categoryId", 40);
  const name = field(form, "name", 140);
  const description = field(form, "description", 4000);
  const isActive = form.get("isActive") === "on";

  const fieldErrors: Record<string, string> = {};
  if (!name) fieldErrors.name = "Please give this course a name.";
  if (courseId && !isUuid(courseId)) fieldErrors.courseId = "That course id is invalid.";
  if (!categoryId) {
    fieldErrors.categoryId = "Please choose the category this course belongs to.";
  } else if (!isUuid(categoryId)) {
    fieldErrors.categoryId = "That category id is invalid.";
  } else {
    const [category] = await db
      .select({ id: subjectCategories.id })
      .from(subjectCategories)
      .where(eq(subjectCategories.id, categoryId))
      .limit(1);
    if (!category) fieldErrors.categoryId = "That category no longer exists.";
  }

  const prices: Partial<Record<(typeof CURRENCIES)[number], number>> = {};
  for (const currency of CURRENCIES) {
    const value = money(form, `price_${currency}`);
    if (!Number.isFinite(value)) {
      fieldErrors[`price_${currency}`] = "Please enter a price.";
      continue;
    }
    prices[currency] = value;
  }

  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  const values = {
    categoryId,
    name,
    description: description || null,
    priceLkr: prices.LKR as number,
    priceNzd: prices.NZD as number,
    priceAud: prices.AUD as number,
    priceUsd: prices.USD as number,
    isActive,
  };

  let id = courseId;

  try {
    if (courseId) {
      await db.update(courses).set(values).where(eq(courses.id, courseId));
    } else {
      /* Same disposable-uniqueness suffix as categories and, before it, gig
         slugs: the (category_id, slug) unique index cannot realistically
         collide against a name plus a millisecond timestamp, but the catch
         below turns the unlikely case into a clear message rather than a raw
         constraint violation. */
      const slug = `${slugify(name)}-${Date.now().toString(36)}`;
      const [row] = await db
        .insert(courses)
        .values({ ...values, slug })
        .returning({ id: courses.id });
      id = row.id;
    }
  } catch {
    return {
      error: "That course could not be saved. Please try again.",
    };
  }

  await audit({
    actor: { kind: "admin", id: admin.id },
    action: "course.saved",
    entityType: "course",
    entityId: id,
    detail: { name, categoryId, isActive },
  });

  revalidatePath("/admin/subjects");
  return { ok: courseId ? "Saved." : "Added." };
}
