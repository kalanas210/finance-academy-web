import type { Metadata } from "next";
import { CircleAlert, Clock3 } from "lucide-react";

import { CourseOrderForm, type CatalogNode } from "@/components/checkout/course-order-form";
import { PageHero } from "@/components/layout/page-hero";
import { ButtonLink } from "@/components/ui/button";
import { Notice, Panel } from "@/components/ui/panel";
import type { AuthUser } from "@/lib/auth";
import { activeCategoryTree, activeCoursesForCategory, type ActiveCategoryNode } from "@/lib/courses-queries";
import { canBook, getCurrentUser, isRestricted, isSuspended } from "@/lib/session";

export const metadata: Metadata = {
  title: "Courses",
  description:
    "Choose a subject, tell us how many hours you would like, and check out. We match you with a qualified teacher and a time from there.",
};

/**
 * The S9 rewrite of `/courses`. Same URL, an entirely new page body: the old
 * marketing copy (`courseGroups`/`faqs`/`learningInclusions` from
 * `src/lib/content.ts`) and the retired package cards
 * (`packageGroups`/`packages` from `src/lib/packages.ts`) are dropped from
 * this page. Neither `content.ts` nor its other exports are touched or
 * deleted here; this page simply stops importing the ones it no longer needs.
 *
 * The category tree is small (per S8's own doc comment on `categoryTree()`),
 * so it is fetched once here, server side, with every leaf's courses
 * attached, and handed to `CourseOrderForm` to do the cascading selection in
 * memory. No client-side `GET /api/courses/categories?parent=` round trip.
 *
 * This page is deliberately NOT gated behind `requireUser()`. It is the
 * catalog/browse page every top-of-funnel CTA site-wide points at (the main
 * nav, the homepage hero, every regional landing hero, the CTA band) and it
 * is listed in `sitemap.ts` as a crawlable, indexable destination - the same
 * class of page as `/teachers`, not `/checkout/[gigId]`. Only the actual
 * "start checkout" step needs a signed-in student, and
 * `POST /api/orders/intent` (via `startOrderCheckout`) already enforces that
 * independently of anything this page renders, so the money-safety property
 * holds either way. An anonymous visitor can browse the catalog, pick an
 * hours amount and see the price; submitting without an account gets back
 * that route's own "please sign in" message inline, same as any other field
 * error on this form. A signed-in student whose consent/status blocks
 * booking still sees the three-way `ConsentGate` below.
 */

async function attachCourses(nodes: ActiveCategoryNode[]): Promise<CatalogNode[]> {
  return Promise.all(
    nodes.map(async (node) => {
      const children = await attachCourses(node.children);
      const courses = children.length === 0 ? await activeCoursesForCategory(node.id) : [];
      return { id: node.id, name: node.name, children, courses };
    }),
  );
}

export default async function CoursesPage() {
  const user = await getCurrentUser();
  const tree = await activeCategoryTree();
  const catalog = await attachCourses(tree);

  return (
    <>
      <PageHero
        eyebrow="Courses"
        title={
          <>
            Choose a subject, <span className="mark-lemon">buy the hours</span>
          </>
        }
        copy="Pick a subject and how many hours you would like. We assign a qualified teacher and a time once your order is paid."
        breadcrumb="Courses"
      />

      <section className="py-16 lg:py-20">
        <div className="container-site">
          <div className="mx-auto max-w-2xl">
            {user && !canBook(user) ? (
              <ConsentGate user={user} />
            ) : (
              <Panel title="Buy a course">
                <CourseOrderForm catalog={catalog} />
              </Panel>
            )}
          </div>
        </div>
      </section>
    </>
  );
}

/**
 * Why this account cannot buy a course yet.
 *
 * The same three-way answer `checkout/[gigId]/page.tsx`'s `ConsentGate` gives,
 * in the same order and the same wording pattern, so a student is not told one
 * thing there and something different here.
 */
function ConsentGate({ user }: { user: AuthUser }) {
  if (isSuspended(user)) {
    return (
      <Notice tone="warn" icon={CircleAlert} title="This account is suspended">
        <p>
          Buying a course, messaging and lessons are closed while we look into it. Reply to any
          email from us and we will explain where things stand.
        </p>
        <p className="mt-4">
          <ButtonLink href="/account" variant="outline" size="sm">
            Your account
          </ButtonLink>
        </p>
      </Notice>
    );
  }

  if (isRestricted(user)) {
    return (
      <Notice tone="warn" icon={Clock3} title="Waiting on a parent or guardian">
        <p>
          {user.parentEmail
            ? `We have emailed ${user.parentEmail} a link to approve this account. Once they do, buying a course opens straight away.`
            : "We need a parent or guardian to approve this account before buying a course opens up. Your account page shows where that has got to."}
        </p>
        <p className="mt-4">
          <ButtonLink href="/account" variant="outline" size="sm">
            Your account
          </ButtonLink>
        </p>
      </Notice>
    );
  }

  return (
    <Notice tone="warn" icon={CircleAlert} title="We still need to finish setting this up">
      <p>
        Your consent details are not recorded, so buying a course stays switched off. Get in touch
        and we will sort it out, and nothing is lost in the meantime.
      </p>
      <p className="mt-4">
        <ButtonLink href="/contact" variant="outline" size="sm">
          Contact us
        </ButtonLink>
      </p>
    </Notice>
  );
}
