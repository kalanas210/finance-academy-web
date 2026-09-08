import type { Metadata } from "next";
import { CategoryForm } from "@/components/admin/category-form";
import { CourseForm } from "@/components/admin/course-form";
import { Panel, Pill } from "@/components/ui/panel";
import { requireAdmin } from "@/lib/admin-session";
import { formatCurrency } from "@/lib/money";
import { categoryPaths, categoryTree, coursesByCategory, type CategoryNode } from "@/lib/subjects-queries";

/**
 * Where the admin sets the price list.
 *
 * A subject category is a node in an arbitrary-depth tree ("CIMA" ->
 * "CIMA Level 1" -> ...); a course is the leaf that actually carries the
 * four prices a student pays. Adding a child, reordering, deactivating and
 * editing a course's price are all covered by the two save forms below;
 * there is no separate delete anywhere on this screen, only the active
 * toggle each save form carries.
 */

export const metadata: Metadata = { title: "Subjects & pricing" };

export default async function AdminSubjectsPage() {
  /* admin-session's `requireAdmin`, not the deleted public one: an administrator
     is a row in admin_users now, never a flag on a public account. Repeated from
     the layout because a page rendered on its own must still refuse. */
  await requireAdmin("/admin");

  const tree = await categoryTree();
  const parentOptions = categoryPaths(tree);

  return (
    <div>
      {/* The page's own <h1>: the S13 shell's topbar replaced the hero band
          that used to carry the section's only one, above every page. */}
      <h1 className="text-[clamp(1.5rem,3vw,2rem)]">Subjects &amp; pricing</h1>
      <p className="mt-4 max-w-2xl text-[1.0625rem] leading-relaxed text-ink-500">
        Every course a student can buy lives here, nested under its subject category, priced in all
        four currencies. There is no conversion between them: set each currency to what the market
        it serves should pay.
      </p>

      <div className="mt-8">
        <Panel title="Add a top-level category">
          <CategoryForm parentOptions={parentOptions} submitLabel="Add category" />
        </Panel>
      </div>

      <div className="mt-6 grid gap-6">
        {tree.length === 0 ? (
          <Panel>
            <p className="text-[0.9375rem] text-ink-500">
              No categories yet. Add one above to get started, for example &ldquo;CIMA&rdquo; or
              &ldquo;NCEA&rdquo;.
            </p>
          </Panel>
        ) : (
          tree.map((node) => (
            <CategoryPanel key={node.id} node={node} parentOptions={parentOptions} depth={0} />
          ))
        )}
      </div>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   One category, its courses, its edit/add-child forms, and its children
   ──────────────────────────────────────────────────────────────────────────── */

async function CategoryPanel({
  node,
  parentOptions,
  depth,
}: {
  node: CategoryNode;
  parentOptions: { id: string; path: string }[];
  depth: number;
}) {
  const courseRows = await coursesByCategory(node.id);
  /* A category cannot be reparented under itself, so it is excluded from its
     own "parent category" dropdown; its descendants stay in the list, which
     is a pre-existing, low-stakes edge case (see subjects-actions.ts, which
     only guards the direct self-parent case) rather than one this screen
     needs to prevent in the UI. */
  const ownOptions = parentOptions.filter((option) => option.id !== node.id);

  return (
    <div className={depth > 0 ? "border-l border-line pl-6" : undefined}>
      <Panel
        title={node.name}
        action={<Pill tone={node.isActive ? "ok" : "muted"}>{node.isActive ? "Active" : "Inactive"}</Pill>}
      >
        <div className="grid gap-7">
          {courseRows.length > 0 ? (
            <div>
              <h3 className="text-[0.8rem] font-semibold text-ink-700">Courses</h3>
              <ul className="mt-3 divide-y divide-line">
                {courseRows.map((course) => (
                  <li key={course.id} className="py-4 first:pt-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[0.9375rem] font-semibold text-ink-900">{course.name}</span>
                      <Pill tone={course.isActive ? "ok" : "muted"}>
                        {course.isActive ? "Active" : "Inactive"}
                      </Pill>
                    </div>
                    {course.description ? (
                      <p className="mt-1.5 text-[0.85rem] leading-relaxed text-ink-500">
                        {course.description}
                      </p>
                    ) : null}
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[0.85rem] font-medium text-ink-700">
                      <span>{formatCurrency(course.priceLkr, "LKR")}</span>
                      <span>{formatCurrency(course.priceNzd, "NZD")}</span>
                      <span>{formatCurrency(course.priceAud, "AUD")}</span>
                      <span>{formatCurrency(course.priceUsd, "USD")}</span>
                    </div>

                    <details className="mt-3">
                      <summary className="cursor-pointer text-[0.8rem] font-semibold text-brand-700">
                        Edit this course
                      </summary>
                      <div className="mt-4">
                        <CourseForm categoryId={node.id} course={course} submitLabel="Save course" />
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-[0.85rem] text-ink-400">No courses under this category yet.</p>
          )}

          <details>
            <summary className="cursor-pointer text-[0.8rem] font-semibold text-brand-700">
              Add a course here
            </summary>
            <div className="mt-4">
              <CourseForm categoryId={node.id} submitLabel="Add course" />
            </div>
          </details>

          <details>
            <summary className="cursor-pointer text-[0.8rem] font-semibold text-brand-700">
              Edit this category
            </summary>
            <div className="mt-4">
              <CategoryForm category={node} parentOptions={ownOptions} submitLabel="Save category" />
            </div>
          </details>

          <details>
            <summary className="cursor-pointer text-[0.8rem] font-semibold text-brand-700">
              Add a child category
            </summary>
            <div className="mt-4">
              <CategoryForm parentOptions={parentOptions} defaultParentId={node.id} submitLabel="Add category" />
            </div>
          </details>
        </div>
      </Panel>

      {node.children.length > 0 ? (
        <div className="mt-4 grid gap-4">
          {node.children.map((child) => (
            <CategoryPanel key={child.id} node={child} parentOptions={parentOptions} depth={depth + 1} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
