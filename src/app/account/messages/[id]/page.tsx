import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";

import { chatPostRefusal } from "@/components/chat/consent-refusal";
import { CustomRequestCard } from "@/components/chat/custom-request-card";
import { ReportControl } from "@/components/chat/report-control";
import { Thread } from "@/components/chat/thread";
import { PageHero } from "@/components/layout/page-hero";
import { Notice, Panel, Row, Rows } from "@/components/ui/panel";
import { threadForViewer } from "@/lib/chat/queries";
import { canBook, requireUser } from "@/lib/session";

/**
 * One conversation, from the student's side.
 *
 * The read is `threadForViewer`, which answers null unless this account is the
 * conversation's student, its teacher, or an admin, and a null becomes a 404
 * rather than a 403. That is the same choice `bookingByReference` makes and for
 * the same reason: a page that said "forbidden" for a real id and "not found"
 * for an invented one would confirm which conversations exist.
 *
 * A teacher who lands on this url is sent to their own portal instead. Both
 * pages render the same `Thread`, but the surrounding page speaks to one reader
 * or the other, and a teacher reading "your teacher" about themselves is the
 * sort of small wrongness that makes a product feel unfinished.
 */

export const metadata: Metadata = {
  title: "Messages",
  robots: { index: false, follow: false },
};

export default async function AccountThreadPage({
  params,
}: {
  /* A Promise, as every dynamic segment is in this version of Next. Spelled out
     rather than taken from the generated `PageProps` helper, matching the other
     signed-in pages: that helper is built from the routes the dev server has
     already compiled, and a brand new route has not been compiled the first
     time anybody type-checks it. */
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireUser(`/account/messages/${id}`);

  const view = await threadForViewer(id, { id: user.id, isAdmin: Boolean(user.isAdmin) });
  if (!view) notFound();

  if (view.role === "teacher") redirect(`/teacher/messages/${id}`);

  /*
   * And an admin who is neither the student nor the teacher goes to the
   * oversight screen.
   *
   * `participationFor` awards the `admin` role on any conversation, so without
   * this an admin pasting a thread url rendered the whole student page written
   * at them: "everything you and your teacher have said", "a lesson you booked",
   * and a report control offering to file into the queue they themselves triage,
   * over a thread telling them to say hello. Worse, that read wrote no audit row
   * while `/privacy` promises on a public page that every admin opening a
   * conversation is recorded. `/admin/conversations/<id>` is worded for this
   * reader, shows the held-back messages, and writes the row.
   */
  if (view.role === "admin") redirect(`/admin/conversations/${id}`);

  /* Reading stays open to everybody who is in the thread. Writing is what the
     age gate closes, and it closes it here exactly as it closes checkout. */
  const canPost = view.role === "student" && canBook(user);
  const refusal = view.role === "student" && !canBook(user) ? chatPostRefusal(user) : null;

  return (
    <>
      <PageHero
        eyebrow="Your lessons"
        title={view.otherName}
        copy={
          view.source === "custom_request"
            ? "Your request for a custom plan, and everything since."
            : "Everything you and your teacher have said about your lessons."
        }
        breadcrumb="Messages"
      />

      <section className="py-16 lg:py-20">
        <div className="container-site">
          <p className="mb-8 text-[0.85rem]">
            <Link
              href="/account/messages"
              className="text-ink-500 transition-colors hover:text-ink-900"
            >
              Back to your messages
            </Link>
          </p>

          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="grid gap-6">
              {/* Above the messages rather than among them: the request is not
                  a message, it is the reason this conversation is allowed to
                  exist, and it is what the offer below answers. */}
              {view.customRequest ? <CustomRequestCard request={view.customRequest} /> : null}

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
                /* Only a teacher sends an offer, so the student's side never
                   shows the composer and needs no gig list to build one. */
                canOffer={false}
                gigOptions={[]}
              />
            </div>

            <aside className="grid content-start gap-6">
              <Panel title="This conversation">
                <Rows>
                  <Row
                    label="Teacher"
                    value={
                      view.teacherSlug ? (
                        <Link
                          href={`/teachers/${view.teacherSlug}`}
                          className="transition-colors hover:text-brand-700"
                        >
                          {view.teacherName}
                        </Link>
                      ) : (
                        view.teacherName
                      )
                    }
                  />
                  <Row
                    label="Opened by"
                    value={
                      view.source === "custom_request"
                        ? "Your request for a custom plan"
                        : "A lesson you booked"
                    }
                  />
                </Rows>
                <p className="pt-4 text-[0.85rem] leading-relaxed text-ink-500">
                  Your lessons, times and payments all live on your bookings page. Nothing here
                  changes a booking.
                </p>
              </Panel>

              <Notice tone="info" icon={ShieldCheck} title="Staying safe here">
                <p>
                  Phone numbers, email addresses and links to other apps are not delivered. If
                  somebody asks you to talk somewhere else, that is worth telling us about.
                </p>
                <p className="mt-3">
                  Our team can read these conversations. It is written up on our{" "}
                  <Link
                    href="/privacy"
                    className="font-semibold text-brand-700 underline-offset-4 hover:underline"
                  >
                    privacy page
                  </Link>
                  .
                </p>
              </Notice>

              <Panel title="Something wrong?">
                <p className="text-[0.9rem] leading-relaxed text-ink-700">
                  You can report a single message from the message itself. Use this for anything
                  about the teacher rather than about one thing they said.
                </p>
                <div className="mt-5">
                  <ReportControl
                    targetType="profile"
                    teacherProfileId={view.teacherProfileId}
                    tone="button"
                  />
                </div>
              </Panel>
            </aside>
          </div>
        </div>
      </section>
    </>
  );
}
