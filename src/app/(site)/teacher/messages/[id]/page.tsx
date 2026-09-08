import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";

import { chatPostRefusal } from "@/components/chat/consent-refusal";
import { Thread } from "@/components/chat/thread";
import { Notice, Panel, Row, Rows } from "@/components/ui/panel";
import { asViewer } from "@/lib/chat/access";
import { threadForViewer } from "@/lib/chat/queries";
import { canBook, requireUser } from "@/lib/session";
import { profileForUser } from "@/lib/teacher-queries";

/**
 * One conversation, from the teacher's side.
 *
 * The same `Thread` the student reads. This page used to also show the offer
 * composer and the brief a student wrote when asking for a custom plan; custom
 * offers are gone entirely (S12 slice 4), so there is nothing left here but the
 * thread itself and the "who is in it" panel.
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

  const view = await threadForViewer(id, asViewer(user));
  if (!view) notFound();

  /* A teacher can also be somebody else's student. If this thread is one of
     those, it belongs on the account side, where the page speaks to a student. */
  if (view.role === "student") redirect(`/account/messages/${id}`);

  /* An admin used to be redirected to the oversight screen from here, for two
     reasons that are both still true: every line below addresses the teacher in
     this thread, and an admin's read has to be the audited one. S13 made the
     branch unreachable rather than wrong - administrators hold a separate
     session against `admin_users` and cannot sign in here at all, so
     `threadForViewer` has no way to award this page the `admin` role. */

  const canPost = view.role === "teacher" && canBook(user);
  const refusal = view.role === "teacher" && !canBook(user) ? chatPostRefusal(user) : null;

  return (
    <div className="grid gap-6">
      <p className="text-[0.85rem]">
        <Link href="/teacher/messages" className="text-ink-500 transition-colors hover:text-ink-900">
          Back to your messages
        </Link>
      </p>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid gap-6">
          <Thread
            conversationId={view.conversationId}
            role={view.role}
            otherName={view.otherName}
            timezone={view.timezone}
            messages={view.messages}
            serverNow={view.serverNow}
            canPost={canPost}
            postRefusal={refusal}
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
