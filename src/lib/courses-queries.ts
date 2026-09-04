import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { courses, subjectCategories } from "@/lib/db/schema";
import { isUuid } from "@/lib/teacher-queries";

/**
 * The public-facing reads behind `/courses`.
 *
 * Deliberately separate from `src/lib/subjects-queries.ts`, which is the
 * admin "Subjects & pricing" screen's own module and returns inactive rows on
 * purpose (an admin has to see a retired category to bring it back). Every
 * read here filters to `isActive: true` at every level instead, because a
 * student choosing what to buy must never be offered a course or category an
 * admin has retired, even though `courseForCheckout` below still has to
 * resolve an inactive course's id for an EXISTING order (see its own
 * comment) - that resolution goes through `courseById` in
 * `subjects-queries.ts`, not through anything in this file.
 */

export type ActiveCategoryNode = {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  sortOrder: number;
  children: ActiveCategoryNode[];
};

/**
 * Every ACTIVE category, assembled into a tree in memory.
 *
 * Same small-taxonomy assumption `categoryTree()` documents for itself: fetch
 * every active row once and link parent to child in Node, rather than a
 * recursive CTE. A category whose PARENT has been retired has no active
 * parent left in `byId` to attach under, so it is dropped from the tree
 * entirely instead of surfacing as an orphaned root - an admin who retires a
 * whole subject should not find its grandchildren still on sale.
 */
export async function activeCategoryTree(): Promise<ActiveCategoryNode[]> {
  const db = getDb();
  if (!db) return [];

  const rows = await db
    .select({
      id: subjectCategories.id,
      parentId: subjectCategories.parentId,
      name: subjectCategories.name,
      slug: subjectCategories.slug,
      sortOrder: subjectCategories.sortOrder,
    })
    .from(subjectCategories)
    .where(eq(subjectCategories.isActive, true))
    .orderBy(asc(subjectCategories.sortOrder), asc(subjectCategories.name));

  const byId = new Map<string, ActiveCategoryNode>();
  for (const row of rows) byId.set(row.id, { ...row, children: [] });

  const roots: ActiveCategoryNode[] = [];
  for (const row of rows) {
    const node = byId.get(row.id);
    if (!node) continue;
    const parent = row.parentId ? byId.get(row.parentId) : undefined;
    if (parent) parent.children.push(node);
    else if (!row.parentId) roots.push(node);
    /* else: parentId is set but points at a retired (inactive) category, so
       this node is unreachable from an active root and is simply left out. */
  }

  return roots;
}

export type ActiveCourseSummary = {
  id: string;
  name: string;
  description: string | null;
  priceLkr: number;
  priceNzd: number;
  priceAud: number;
  priceUsd: number;
};

/** Every active course under one leaf category, for the "pick a course" step. */
export async function activeCoursesForCategory(categoryId: string): Promise<ActiveCourseSummary[]> {
  const db = getDb();
  if (!db || !isUuid(categoryId)) return [];

  return db
    .select({
      id: courses.id,
      name: courses.name,
      description: courses.description,
      priceLkr: courses.priceLkr,
      priceNzd: courses.priceNzd,
      priceAud: courses.priceAud,
      priceUsd: courses.priceUsd,
    })
    .from(courses)
    .where(and(eq(courses.categoryId, categoryId), eq(courses.isActive, true)))
    .orderBy(asc(courses.name));
}

export type CheckoutCourse = {
  id: string;
  categoryId: string;
  name: string;
  priceLkr: number;
  priceNzd: number;
  priceAud: number;
  priceUsd: number;
};

/**
 * The one course row an order may actually be started against, re-read
 * server side and never trusted from a client-sent price.
 *
 * Answers null for a course that does not exist OR is not active: a crafted
 * `courseId` for a retired course must not be purchasable, even though (per
 * BUILD-PLAYBOOK-V2.md §2.1) an inactive course stays a valid
 * bookable-reference for orders that already exist. Those existing orders are
 * read back through `order-queries.ts`, which reads `courses` directly and
 * does not call this function; this one is the checkout gate alone.
 */
export async function courseForCheckout(courseId: string): Promise<CheckoutCourse | null> {
  const db = getDb();
  if (!db || !isUuid(courseId)) return null;

  const [row] = await db
    .select({
      id: courses.id,
      categoryId: courses.categoryId,
      name: courses.name,
      priceLkr: courses.priceLkr,
      priceNzd: courses.priceNzd,
      priceAud: courses.priceAud,
      priceUsd: courses.priceUsd,
      isActive: courses.isActive,
    })
    .from(courses)
    .where(eq(courses.id, courseId))
    .limit(1);

  if (!row || !row.isActive) return null;
  const { isActive: _isActive, ...course } = row;
  return course;
}
