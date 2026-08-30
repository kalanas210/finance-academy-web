import type { Metadata } from "next";
import Link from "next/link";
import { CircleAlert, Clock3, ShieldCheck } from "lucide-react";

import { ConversationList } from "@/components/chat/conversation-list";
import { PageHero } from "@/components/layout/page-hero";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { Notice, Panel } from "@/components/ui/panel";
import { conversationsForStudent } from "@/lib/chat/queries";
import { canBook, requireUser } from "@/lib/session";

/**
 * Every teacher this student is talking to.
 *
 * `/account` has no layout of its own, deliberately: the root layout must never
 * read `cookies()` or `headers()`, and an account layout calling `requireUser`
 * would do exactly that for every route beneath it. So this page renders its own
 * `PageHero`, the same way the bookings pages do, and the way in is a card in
 * the `/account` aside rather than a link in the site header.
 *
 * A student can arrive here with an empty list and no way to fill it, which is
 * the whole reason the empty copy names what would: a conversation exists only
 * once a booking links this student to a teacher, or once they have asked one
 * for a custom plan. There are no cold messages on this platform in either
 * direction, and this page is where that becomes visible rather than mysterious.
 */

export const metadata: Metadata = {
  title: "Messages",
  robots: { index: false, follow: false },
};

export default async function AccountMessagesPage() {
  const user = await requireUser("/account/messages");
  const conversations = await conversationsForStudent(user.id);

  /* The same gate as booking and as joining a lesson, asked the same way.
     Reading what is already there stays open; writing is what closes. */
  const blocked = !canBook(user);

  return (
    <>
      <PageHero
        eyebrow="Your lessons"
        title="Messages"
        copy="Everything you and your teachers have said, in one place."
        breadcrumb="Messages"
      />

      <section className="py-16 lg:py-20">
        <div className="container-site">
          <div className="grid gap-6">
            {blocked ? (
              <Notice
                tone="warn"
                icon={user.status === "suspended" ? CircleAlert : Clock3}
                title={
                  user.status === "suspended"
                    ? "This account is suspended"
                    : "Messaging is not open on this account yet"
                }
              >
                {user.status === "suspended"
                  ? "You can still read anything already here. Reply to any email from us and we will explain where things stand."
                  : "You can read anything already here, but sending a message stays switched off until a parent or guardian approves this account."}
              </Notice>
            ) : null}

            <Panel
              title="Your conversations"
              action={
                <ButtonLink href="/teachers" size="sm">
                  Find a teacher <Arrow />
                </ButtonLink>
              }
            >
              <ConversationList
                items={conversations}
                hrefBase="/account/messages"
                viewer="student"
                empty="No conversations yet. Book a lesson with a teacher, or ask one for a custom plan, and the thread opens here."
              />
            </Panel>

            <Notice tone="info" icon={ShieldCheck} title="How messages work here">
              <p>
                You can message a teacher once you have booked a lesson with them, or after you have
                sent them a request for a custom plan. Nobody can start a conversation with you out
                of the blue.
              </p>
              <p className="mt-3">
                Phone numbers, email addresses and links to other apps are not delivered, so
                everything about your lessons stays here where it can be looked at if something goes
                wrong. Our team can read these conversations, which is a child safety measure and is
                written up on our{" "}
                <Link href="/privacy" className="font-semibold text-brand-700 underline-offset-4 hover:underline">
                  privacy page
                </Link>
                .
              </p>
            </Notice>
          </div>
        </div>
      </section>
    </>
  );
}
