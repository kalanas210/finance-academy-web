import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";

import { chatPostRefusal } from "@/components/chat/consent-refusal";
import { CustomRequestCard } from "@/components/chat/custom-request-card";
import { Thread } from "@/components/chat/thread";
import { Notice, Panel, Row, Rows } from "@/components/ui/panel";
import { offerComposerContext } from "@/lib/chat/offers";
import { threadForViewer } from "@/lib/chat/queries";
import { canBook, requireUser } from "@/lib/session";
import { profileForUser } from "@/lib/teacher-queries";

/**
 * One conversation, from the teacher's side.
 *
 * The same `Thread` the student reads, with two differences that only exist on
 * this side: the offer composer, and the brief the student wrote when they
 * asked for a custom plan.
 *
 * The offer composer needs a currency, and it comes from the student's own
 * request rather than from anything on this page. A teacher in Colombo looking
 * at a student in Auckland cannot resolve that student's region from their own
 * request, and quoting in the wrong currency would either be an invented
 * exchange rate or a bill in rupees for somebody who pays in dollars. S6 freezes
 * `budget_currency` onto the request at the moment it is made, even when no
 * budget amount was given, precisely so there is an answer.
 *
 * This page does not work that out itself. `offerComposerContext` does, and it
 * is the same function's answer that `sendOffer` prices against, so the currency
 * the teacher is shown and the currency the offer is written in cannot drift
 * apart. It also re-reads that this really is the conversation's teacher, which
 * is a second lock on the redirect above rather than a substitute for it.
 */

export const metadata: Metadata = {
  title: "Messages",
  robots: { index: false, follow: false },
};

export default async function TeacherThreadPage({
  params,
}: {
  /* A Promise, as every dynamic segment is in this version of Next. Spelled out
     rather than taken from the generated `PageProps` helper: that helper is
     built from routes the dev server has already compiled, and a brand new one
     has not been the first time anybody type-checks it. */
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireUser(`/teacher/messages/${id}`);
  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") redirect("/account/teach");

  const view = await threadForViewer(id, { id: user.id, isAdmin: Boolean(user.isAdmin) });
  if (!view) notFound();

  /* A teacher can also be somebody else's student. If this thread is one of
     those, it belongs on the account side, where the page speaks to a student. */
  if (view.role === "student") redirect(`/account/messages/${id}`);

  /* And an admin who is neither belongs on the oversight screen, which is worded
     for that reader, shows the held-back messages, and writes the
     `conversation.viewed` row `/privacy` promises on a public page. Every line
     below this one addresses the teacher in this thread. */
  if (view.role === "admin") redirect(`/admin/conversations/${id}`);

  const canPost = view.role === "teacher" && canBook(user);
  const refusal = view.role === "teacher" && !canBook(user) ? chatPostRefusal(user) : null;

  const request = view.customRequest;

  /*
   * A plan answers a request, so the request itself is what the composer hangs
   * on, not `source`.
   *
   * `source` records what FIRST opened the thread and is deliberately never
   * rewritten, so a student who booked a lesson and later asked for a custom
   * plan has a conversation reading `source = "booking"` with a real request
   * attached to it. Reading `source` here left that teacher looking at the whole
   * brief with no way to answer it and nothing on the page to say why, on what
   * is the ordinary sequence for any returning student. Everything underneath
   * was already ready: `offerCurrencyFor` resolves a currency, and `sendOffer`
   * would have taken the write.
   */
  const canOffer = view.role === "teacher" && request !== null;

  /*
   * Everything the offer composer needs, from the one server helper that owns
   * the question.
   *
   * This page used to work the currency out for itself as
   * `customRequest.budgetCurrency`, which was right most of the time and was a
   * second definition of a fact `offerCurrencyFor` already owns: the request's
   * frozen currency, else the newest non-cancelled booking with this pair, else
   * USD. Two definitions meant a thread could show "no currency, no composer"
   * while `sendOffer` would have priced it perfectly well, and the teacher would
   * have had no way to tell which was right.
   *
   * It also re-reads that the caller really is this conversation's teacher and
   * returns null otherwise, and it supplies the live one-to-one gigs, so the
   * page no longer keeps its own copy of the "live AND one_on_one" filter
   * either. Group gigs are S7; `booking_holds.gig_id` is not null, so a gig-less
   * offer could never become a booking.
   */
  const composer = canOffer ? await offerComposerContext(id, { id: user.id }) : null;

  const gigOptions = composer?.gigs ?? [];

  const offerContext = composer
    ? {
        currency: composer.currency,
        teacherTimezone: composer.teacherTimezone,
        /* The thread's zone is the one the student's lessons are booked in, so
           proposed times are shown as the student will read them. */
        studentTimezone: composer.studentTimezone,
        /* Sessions and duration are an opening DRAFT the teacher edits, not a
           quote: a request for "two a week" is a rhythm, and four weeks of it
           is the reasonable first guess `offerComposerContext` makes and
           clamps to MAX_OFFER_SESSIONS. */
        prefill: composer.prefill,
      }
    : null;

  return (
    <div className="grid gap-6">
      <p className="text-[0.85rem]">
        <Link href="/teacher/messages" className="text-ink-500 transition-colors hover:text-ink-900">
          Back to your messages
        </Link>
      </p>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid gap-6">
          {/* Above the messages rather than among them. A teacher scrolling
              back through forty messages to find the budget is a teacher who
              guesses, and the offer composer below is filled in from this. */}
          {request ? <CustomRequestCard request={request} studentName={view.studentName} /> : null}

          <Thread
            conversationId={view.conversationId}
            role={view.role}
            otherName={view.otherName}
            timezone={view.timezone}
            messages={view.messages}
            offers={view.offers}
            serverNow={view.serverNow}
            canPost={canPost}
            postRefusal={refusal}
            canOffer={canOffer}
            gigOptions={gigOptions}
            offerContext={offerContext}
          />
        </div>

        <aside className="grid content-start gap-6">
          <Panel title="This conversation">
            <Rows>
              <Row label="Student" value={view.studentName} />
              <Row
                label="Opened by"
                value={
                  view.source === "custom_request"
                    ? "Their request for a custom plan"
                    : "A lesson they booked"
                }
              />
            </Rows>
          </Panel>

          {canOffer && !composer ? (
            <Notice tone="warn" title="The plan form is not available">
              We could not load what the plan form needs, so it is not shown right now. You can
              still talk it through here, and it should be back in a few minutes.
            </Notice>
          ) : null}

          {/* There is deliberately no "publish a lesson first" notice here.
              `OfferComposer` renders exactly that, in place, where the form
              would be. Two boxes with the same title, one of them pointing at
              itself as the place the form will appear, is worse than one. */}

          <Notice tone="info" icon={ShieldCheck} title="What is expected here">
            <p>
              Keep everything about the lesson on Lemon Learning. Phone numbers, email addresses and
              links to other apps are not delivered, and our team can read every conversation.
            </p>
            <p className="mt-3">
              Both are in the teacher agreement, and both are written up on our{" "}
              <Link
                href="/privacy"
                className="font-semibold text-brand-700 underline-offset-4 hover:underline"
              >
                privacy page
              </Link>
              .
            </p>
          </Notice>
        </aside>
      </div>
    </div>
  );
}
