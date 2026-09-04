import "server-only";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { courses, subjectCategories } from "@/lib/db/schema";
import { isUuid } from "@/lib/teacher-queries";

/**
 * Every read the admin "Subjects & pricing" screen does.
 *
 * `subject_categories` is a small, self-referencing taxonomy tree and
 * `courses` is the priced leaf hanging off it. Both are admin-only tables
 * with no public-facing read yet (S8 does not wire a student-facing catalog),
 * so unlike `teacher-queries.ts` there is no "publicly visible" predicate
 * here at all.
 */

export type CategoryNode = {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  sortOrder: number;
  isActive: boolean;
  children: CategoryNode[];
};

/**
 * Every category, assembled into a tree in memory.
 *
 * This is a small admin taxonomy, not a deep or wide one, so fetching every
 * row and linking parent to child in Node is simpler and just as fast as a
 * recursive CTE, and it is far easier to read back in five years.
 */
export async function categoryTree(): Promise<CategoryNode[]> {
  const db = getDb();
  if (!db) return [];

  const rows = await db
    .select({
      id: subjectCategories.id,
      parentId: subjectCategories.parentId,
      name: subjectCategories.name,
      slug: subjectCategories.slug,
      sortOrder: subjectCategories.sortOrder,
      isActive: subjectCategories.isActive,
    })
    .from(subjectCategories)
    .orderBy(asc(subjectCategories.sortOrder), asc(subjectCategories.name));

  const byId = new Map<string, CategoryNode>();
  for (const row of rows) byId.set(row.id, { ...row, children: [] });

  const roots: CategoryNode[] = [];
  for (const row of rows) {
    const node = byId.get(row.id);
    if (!node) continue;
    const parent = row.parentId ? byId.get(row.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }

  return roots;
}

/**
 * A breadcrumb label for every category, built by walking the tree.
 *
 * `activeCoursesForPicker` below is the reason this exists, but the admin
 * page also uses it to label the "parent category" dropdown, so it is a
 * standalone export rather than logic buried inside one caller.
 */
export function categoryPaths(tree: CategoryNode[]): { id: string; path: string }[] {
  const out: { id: string; path: string }[] = [];

  const walk = (nodes: CategoryNode[], prefix: string) => {
    for (const node of nodes) {
      const path = prefix ? `${prefix} > ${node.name}` : node.name;
      out.push({ id: node.id, path });
      walk(node.children, path);
    }
  };

  walk(tree, "");
  return out;
}

export async function categoryById(id: string) {
  const db = getDb();
  if (!db || !isUuid(id)) return null;

  const [row] = await db
    .select({
      id: subjectCategories.id,
      parentId: subjectCategories.parentId,
      name: subjectCategories.name,
      slug: subjectCategories.slug,
      sortOrder: subjectCategories.sortOrder,
      isActive: subjectCategories.isActive,
    })
    .from(subjectCategories)
    .where(eq(subjectCategories.id, id))
    .limit(1);

  return row ?? null;
}

export async function coursesByCategory(categoryId: string) {
  const db = getDb();
  if (!db || !isUuid(categoryId)) return [];

  return db
    .select({
      id: courses.id,
      categoryId: courses.categoryId,
      name: courses.name,
      slug: courses.slug,
      description: courses.description,
      priceLkr: courses.priceLkr,
      priceNzd: courses.priceNzd,
      priceAud: courses.priceAud,
      priceUsd: courses.priceUsd,
      isActive: courses.isActive,
    })
    .from(courses)
    .where(eq(courses.categoryId, categoryId))
    .orderBy(asc(courses.name));
}

export async function courseById(id: string) {
  const db = getDb();
  if (!db || !isUuid(id)) return null;

  const [row] = await db
    .select({
      id: courses.id,
      categoryId: courses.categoryId,
      name: courses.name,
      slug: courses.slug,
      description: courses.description,
      priceLkr: courses.priceLkr,
      priceNzd: courses.priceNzd,
      priceAud: courses.priceAud,
      priceUsd: courses.priceUsd,
      isActive: courses.isActive,
    })
    .from(courses)
    .where(eq(courses.id, id))
    .limit(1);
  return row ?? null;
}

/**
 * Every active course, labelled with its full category breadcrumb.
 *
 * This is the one export `teacher-subjects-queries.ts` / `teacher-subjects-
 * actions.ts` import to populate the "add a course this teacher can teach"
 * dropdown on the admin teacher detail page. Do not rename it without
 * checking those callers.
 */
export async function activeCoursesForPicker(): Promise<
  { id: string; name: string; categoryPath: string }[]
> {
  const db = getDb();
  if (!db) return [];

  const paths = new Map(categoryPaths(await categoryTree()).map((p) => [p.id, p.path]));

  const rows = await db
    .select({ id: courses.id, name: courses.name, categoryId: courses.categoryId })
    .from(courses)
    .where(eq(courses.isActive, true))
    .orderBy(asc(courses.name));

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    categoryPath: paths.get(row.categoryId) ?? "Uncategorised",
  }));
}
