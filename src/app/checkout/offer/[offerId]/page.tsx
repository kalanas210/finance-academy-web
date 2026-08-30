import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CircleAlert, Clock3 } from "lucide-react";

import { OfferCheckoutFlow } from "@/components/checkout/offer-checkout-flow";
import { PageHero } from "@/components/layout/page-hero";
import { ButtonLink } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import type { AuthUser } from "@/lib/auth";
import { fallbackTimezoneFor } from "@/lib/booking/timezones";
import { offerPreviewForStudent } from "@/lib/chat/offers";
import { getRegion } from "@/lib/region-server";
import { canBook, isRestricted, isSuspended, requireUser } from "@/lib/session";

export const metadata: Metadata = {
  title: "Your custom plan",
  /* One student's own plan has nothing for a crawler, and the page is
     signed-in only in any case. */
  robots: { index: false, follow: false },
};

/**
 * Paying for a custom plan.
 *
 * Three gates run here, in this order, and each is the only place its rule is
 * decided on this page.
 *
 * `requireUser` first, so a signed-out reader signs in and comes straight back.
 *
 * `offerPreviewForStudent` second. It answers only to the student of the
 * conversation the plan belongs to, so an admin, the teacher who wrote it and a
 * stranger guessing ids all get the same 404, which says nothing about whether
 * the plan exists. An adult spending a child's money is not a moderation
 * feature, the same way S5 refused an admin a lesson room url.
 *
 * `canBook` third. A 13 to 15 account whose parent has not approved it can read
 * this page and cannot pay from it, and the refusal is the same three sentences
 * checkout and the lesson page give. It is enforced again on the server inside
 * `startOfferCheckout`, because a page that renders a form is not a permission
 * check.
 *
 * The static `offer` segment outranks the sibling `[gigId]` route, so
 * `/checkout/offer/<id>` reaches here rather than being read as a gig id.
 */
export default async function OfferCheckoutPage(props: {
  params: Promise<{ offerId: string }>;
}) {
  /* `params` is a Promise in this version of Next, and it is typed inline
     rather than taken from the generated PageProps helper: that helper is built
     from routes the dev server has already compiled, and a brand new route has
     not been. */
  const { offerId } = await props.params;

  const user = await requireUser(`/checkout/offer/${offerId}`);
  const offer = await offerPreviewForStudent(offerId, user.id);
  if (!offer) notFound();

  const region = await getRegion();
  const conversationHref = `/account/messages/${offer.conversationId}`;

  /* Read once, here, rather than inline: "now" has to mean the same instant
     everywhere on this page, and the React Compiler will not have a clock read
     in the middle of a render. The server's answer is the one that counts
     anyway, since `startOfferCheckout` re-checks the expiry before it reserves
     anything. */
  const now = new Date();
  const expired = Boolean(offer.expiresAt && Date.parse(offer.expiresAt) <= now.getTime());

  const back = (
    <p className="mt-8 text-[0.9rem]">
      <Link
        href={conversationHref}
        className="font-semibold text-brand-700 underline-offset-4 hover:underline"
      >
        Back to your messages with {offer.teacherName}
      </Link>
    </p>
  );

  return (
    <>
      <PageHero
        eyebrow="Your custom plan"
        title={
          offer.sessionsCount === 1
            ? `One lesson with ${offer.teacherName}`
            : `${offer.sessionsCount} lessons with ${offer.teacherName}`
        }
        copy={`${offer.totalLabel} for the whole plan, at the price your teacher set.`}
        breadcrumb="Custom plan"
      >
        {back}
      </PageHero>

      <section className="py-16 lg:py-20">
        <div className="container-site">
          {!canBook(user) ? (
            <ConsentGate user={user} />
          ) : offer.status !== "sent" ? (
            <Notice tone="info" icon={CircleAlert} title="This plan is no longer open">
              <p>
                {offer.status === "accepted"
                  ? "This plan has already been paid for. Every session is on your bookings page, with its own join link."
                  : "This plan has been answered or taken back, so it cannot be paid for now. Your teacher can send a new one whenever you like."}
              </p>
              <p className="mt-4 flex flex-wrap gap-3">
                <ButtonLink href={conversationHref} variant="outline" size="sm">
                  Back to your messages
                </ButtonLink>
                {offer.status === "accepted" ? (
                  <ButtonLink href="/account/bookings" size="sm">
                    Your bookings
                  </ButtonLink>
                ) : null}
              </p>
            </Notice>
          ) : expired ? (
            <Notice tone="warn" icon={Clock3} title="This plan has expired">
              <p>
                It was open for a set time and that time has passed. Ask {offer.teacherName} to send
                it again and it will be here waiting, with nothing lost in the meantime.
              </p>
              <p className="mt-4">
                <ButtonLink href={conversationHref} size="sm">
                  Back to your messages
                </ButtonLink>
              </p>
            </Notice>
          ) : (
            <OfferCheckoutFlow
              offerId={offer.id}
              teacherName={offer.teacherName}
              sessionsCount={offer.sessionsCount}
              durationMinutes={offer.durationMinutes}
              /* Rendered here, on the server, from the offer row. The figure
                 actually charged is read from that same row again inside the
                 accept endpoint. Nothing about money is decided in a browser. */
              totalLabel={offer.totalLabel}
              fallbackTimezone={fallbackTimezoneFor(region)}
              conversationHref={conversationHref}
            />
          )}
        </div>
      </section>
    </>
  );
}

/**
 * Why this account cannot pay for a plan yet.
 *
 * The same three-way answer, in the same order and the same words, that the
 * account page, single-lesson checkout and the lesson page all give. A student
 * told one thing there and something else here has every reason to distrust
 * both, which is why S5 copied these verbatim rather than paraphrasing and S6
 * does the same.
 */
function ConsentGate({ user }: { user: AuthUser }) {
  if (isSuspended(user)) {
    return (
      <Notice tone="warn" icon={CircleAlert} title="This account is suspended">
        <p>
          Booking, messaging and lessons are closed while we look into it, and paying for a plan
          with it. Reply to any email from us and we will explain where things stand.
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
            ? `We have emailed ${user.parentEmail} a link to approve this account. Once they do, this plan can be accepted straight away and it will be here waiting.`
            : "We need a parent or guardian to approve this account before a plan can be accepted. Your account page shows where that has got to."}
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
        Your consent details are not recorded, so paying for a plan stays switched off. Get in touch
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
