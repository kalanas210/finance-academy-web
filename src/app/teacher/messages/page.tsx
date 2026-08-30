import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";

import { ConversationList } from "@/components/chat/conversation-list";
import { Reveal } from "@/components/ui/reveal";
import { Notice, Panel } from "@/components/ui/panel";
import { conversationsForTeacher } from "@/lib/chat/queries";
import { requireUser } from "@/lib/session";
import { profileForUser } from "@/lib/teacher-queries";

/**
 * Every student this teacher is talking to.
 *
 * No hero: `teacher/layout.tsx` already supplies the band, the nav and
 * `container-site`, so a page under it renders a bare grid. The gate is
 * repeated from that layout rather than trusted, which is the house convention
 * and is written out in `teacher/bookings/page.tsx`: a page rendered on its own,
 * or a layout that stops being reached, must still refuse. It matters more here
 * than elsewhere, because `src/proxy.ts` matches only `/account` and `/admin`,
 * so nothing bounces an unapproved applicant off `/teacher/*` before this line.
 */

export const metadata: Metadata = {
  title: "Messages",
  robots: { index: false, follow: false },
};

export default async function TeacherMessagesPage() {
  const user = await requireUser("/teacher/messages");
  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") redirect("/account/teach");

  const conversations = await conversationsForTeacher(profile.id);

  return (
    <div className="grid gap-6">
      <Reveal>
        <Panel title="Your conversations">
          <ConversationList
            items={conversations}
            hrefBase="/teacher/messages"
            viewer="teacher"
            empty="No conversations yet. A thread opens here when a student books one of your lessons, or asks you for a custom plan."
          />
        </Panel>
      </Reveal>

      <Reveal delay={0.06}>
        <Notice tone="info" icon={ShieldCheck} title="What students can and cannot do here">
          <p>
            A student can only reach you once they have booked a lesson with you or sent you a
            request for a custom plan. You cannot start a conversation with a student, which is
            deliberate: most of the people on the other end of these threads are children.
          </p>
          <p className="mt-3">
            Phone numbers, email addresses and links to other apps are not delivered, and our team
            can read every conversation. Both are written up on our{" "}
            <Link
              href="/privacy"
              className="font-semibold text-brand-700 underline-offset-4 hover:underline"
            >
              privacy page
            </Link>
            , and both are part of the teacher agreement you signed.
          </p>
        </Notice>
      </Reveal>
    </div>
  );
}
