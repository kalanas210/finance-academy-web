import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CircleAlert, Clock3 } from "lucide-react";
import { GroupCheckoutFlow } from "@/components/checkout/group-checkout-flow";
import { PageHero } from "@/components/layout/page-hero";
import { ButtonLink } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import type { AuthUser } from "@/lib/auth";
import { fallbackTimezoneFor } from "@/lib/booking/timezones";
import { formatMoney, gigPrices } from "@/lib/money";
import { getRegion } from "@/lib/region-server";
import { canBook, isRestricted, isSuspended, requireUser } from "@/lib/session";
import { bookableGig } from "@/lib/teacher-queries";

export const metadata: Metadata = {
  title: "Book a lesson",
  /* A checkout for one student's chosen lesson has nothing for a crawler, and
     the page is signed-in only in any case. */
  robots: { index: false, follow: false },
};

/**
 * Checking out one gig.
 *
 * Group only, since S9: a one-to-one gig no longer books a teacher and a time
 * here at all. A student buys a course and an hours total from `/courses`
 * instead, and an admin assigns the teacher and time afterward. This page
 * 404s a one-to-one gig id rather than rendering a picker for a flow that no
 * longer exists; `GigCard` on a teacher's profile already points its
 * one-to-one "Book" button at `/courses` instead of here.
 *
 * Three gates run here, in this order, and each one is the only place its rule
 * is decided.
 *
 * `requireUser` first, so a signed-out reader is sent to sign in and brought
 * straight back rather than shown a picker they cannot use. The gig cards on a
 * teacher's profile deliberately render their button for everyone and let this
 * page do the asking.
 *
 * `bookableGig` second. It returns null for a gig that is not live and for a
 * teacher who is not approved and live, so a paused lesson and a withdrawn
 * teacher both 404 here without this page needing a second definition of what
 * public means.
 *
 * `canBook` third. A 13 to 15 account whose parent has not approved it yet can
 * read the whole site and cannot book, and that is the rule S1 wrote down. It
 * is enforced again on the server inside the checkout intent, because a page
 * that renders a form is not a permission check.
 */
export default async function CheckoutPage(props: { params: Promise<{ gigId: string }> }) {
  /* `params` is a Promise in this version of Next: the synchronous shim from
     15 is gone entirely, so it is awaited rather than destructured. */
  const { gigId } = await props.params;

  const user = await requireUser(`/checkout/${gigId}`);
  const bookable = await bookableGig(gigId);
  if (!bookable) notFound();

  const { gig, teacher } = bookable;
  /* One-to-one booking moved to /courses in S9 (see the doc comment above).
     This route now serves group classes only; a one-to-one gig id 404s here
     exactly as a paused gig or a withdrawn teacher already does above. */
  if (gig.type !== "group") notFound();
  const region = await getRegion();

  const teacherLink = (
    <p className="mt-8 text-[0.9rem] text-ink-500">
      <Link
        href={`/teachers/${teacher.slug}`}
        className="font-semibold text-brand-700 underline-offset-4 hover:underline"
      >
        Back to {teacher.displayName}
      </Link>
    </p>
  );

  /* Rendered here, on the server, from the gig row for this reader's region.
     The figure the card charges is derived again inside the checkout intent,
     from the same row. Nothing about money is decided in the browser. */
  const priceLabel = formatMoney(region, gigPrices(gig));

  return (
    <>
      <PageHero
        eyebrow="Book a lesson"
        title={gig.title}
        copy={`${gig.durationMinutes} minutes with ${teacher.displayName}, in a small group.`}
        breadcrumb="Book a lesson"
      >
        {teacherLink}
      </PageHero>

      <section className="py-16 lg:py-20">
        <div className="container-site">
          {!canBook(user) ? (
            <ConsentGate user={user} />
          ) : (
            <GroupCheckoutFlow
              gigId={gig.id}
              gigTitle={gig.title}
              subject={gig.subject}
              durationMinutes={gig.durationMinutes}
              priceLabel={priceLabel}
              teacherName={teacher.displayName}
              teacherTimezone={teacher.timezone}
              fallbackTimezone={fallbackTimezoneFor(region)}
            />
          )}
        </div>
      </section>
    </>
  );
}

/**
 * Why this account cannot book yet.
 *
 * The same three-way answer the account page gives, in the same order, so a
 * student who is told one thing there is not told something different here.
 */
function ConsentGate({ user }: { user: AuthUser }) {
  if (isSuspended(user)) {
    return (
      <Notice tone="warn" icon={CircleAlert} title="This account is suspended">
        <p>
          Booking, messaging and lessons are closed while we look into it. Reply to any email from
          us and we will explain where things stand.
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
            ? `We have emailed ${user.parentEmail} a link to approve this account. Once they do, booking opens straight away and this lesson will be here waiting.`
            : "We need a parent or guardian to approve this account before booking opens. Your account page shows where that has got to."}
        </p>
        <p className="mt-4">
          <ButtonLink href="/account" variant="outline" size="sm">
            Your account
          </ButtonLink>
        </p>
      </Notice>
    );
  }

  /* Not a state signup can produce: it means a row reached the database with
     no recorded consent. Saying so plainly beats a vague refusal. */
  return (
    <Notice tone="warn" icon={CircleAlert} title="We still need to finish setting this up">
      <p>
        Your consent details are not recorded, so booking stays switched off. Get in touch and we
        will sort it out, and nothing is lost in the meantime.
      </p>
      <p className="mt-4">
        <ButtonLink href="/contact" variant="outline" size="sm">
          Contact us
        </ButtonLink>
      </p>
    </Notice>
  );
}
