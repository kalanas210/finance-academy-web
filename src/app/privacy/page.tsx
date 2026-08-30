import type { Metadata } from "next";
import Link from "next/link";
import { Eye, FileText, ShieldAlert } from "lucide-react";

import { PageHero } from "@/components/layout/page-hero";
import { Notice, Panel } from "@/components/ui/panel";
import { Reveal } from "@/components/ui/reveal";
import { site } from "@/lib/site";

/**
 * The two things this build actually does to somebody's messages, said plainly.
 *
 * This page is deliberately NOT a privacy policy. A policy is a legal document
 * that has to cover retention periods, lawful bases, sub-processors, transfers
 * and a data subject's rights, and inventing that text would be worse than
 * having none: it would read as a promise the client had made and could be held
 * to, without a lawyer ever having seen it. So the page carries exactly the two
 * facts the chat build creates and says out loud that the full policy is still
 * being written.
 *
 * Both disclosures are here because the product genuinely does them and a
 * student or a parent has to be able to find that out before they type
 * anything. The admin conversation viewer writes an audit row on every open
 * precisely so the first of them is true rather than aspirational.
 *
 * Public and indexed, so no `robots` override.
 */

export const metadata: Metadata = {
  title: "Privacy",
  description:
    "How messages on Lemon Learning are handled: administrators can read conversations as a child safety measure, and messages are automatically screened for contact details and links to other apps.",
};

export default function PrivacyPage() {
  return (
    <>
      <PageHero
        breadcrumb="Privacy"
        eyebrow="Privacy"
        title={
          <>
            How we handle your <span className="mark-lemon">messages</span>
          </>
        }
        copy="Two things about this platform are worth knowing before you send a message, and neither of them is buried in the small print. Here they are in plain words."
      />

      <section className="py-16 lg:py-24">
        <div className="container-site">
          <div className="mx-auto grid max-w-3xl gap-6">
            <Reveal>
              <Notice tone="info" icon={FileText} title="The full policy is still being written">
                A complete privacy policy is with our lawyers and will replace this page when it is
                ready. What is on this page is factual and current: it describes what the site
                actually does today. It is not the whole policy, and it is not legal advice.
              </Notice>
            </Reveal>

            <Reveal delay={0.06}>
              <Panel title="Administrators at Lemon Learning can read your messages">
                <div className="grid gap-4 text-[0.9375rem] leading-relaxed text-ink-700">
                  <p>
                    Messages between a student and a teacher are not private between the two of
                    them. Our administrators can search for a conversation and read all of it,
                    including anything that was blocked before it arrived.
                  </p>
                  <p>
                    This is a child safety measure and it is the reason chat happens here rather
                    than on WhatsApp or Discord. Most of our students are at school, some of them
                    are thirteen, and a platform that could not look at what an adult had written
                    to a child would have no way of acting when something went wrong.
                  </p>
                  <p>
                    It is not anonymous. Every time an administrator opens a conversation, or plays
                    the recording of a lesson, that is written to a permanent record along with who
                    they were and when they did it. Administrators cannot write in your
                    conversation, they cannot join a lesson, and there is no way for them to reply
                    as you or as your teacher.
                  </p>
                </div>

                <p className="mt-6 flex items-start gap-2.5 text-[0.85rem] leading-relaxed text-ink-500">
                  <Eye className="mt-0.5 size-4 shrink-0 text-brand-600" />
                  <span>
                    Lessons are recorded automatically, kept for thirty days and then deleted. The
                    lesson page says so while you are in the room, and the consent your parent or
                    guardian approves covers it.
                  </span>
                </p>
              </Panel>
            </Reveal>

            <Reveal delay={0.12}>
              <Panel title="Messages are screened automatically before they are delivered">
                <div className="grid gap-4 text-[0.9375rem] leading-relaxed text-ink-700">
                  <p>
                    Every message is checked, by software rather than by a person, for phone
                    numbers, email addresses, and links or handles for other apps such as WhatsApp,
                    Telegram, Discord, Skype, Zoom and Google Meet.
                  </p>
                  <p>
                    A message containing any of those is not delivered. It is stored, the person who
                    wrote it is told straight away that it did not go, and the person it was
                    addressed to never sees it, never gets an email about it and never sees a badge
                    for it. Administrators can read it.
                  </p>
                  <p>
                    The point is not to stop people talking. It is that a lesson arranged off the
                    platform has no recording, no safeguarding record and no way for anybody to
                    step in, so contact details stay here. If a message of yours is held back by
                    mistake, say the same thing without the number or the link and it will go
                    through.
                  </p>
                </div>

                <p className="mt-6 flex items-start gap-2.5 text-[0.85rem] leading-relaxed text-ink-500">
                  <ShieldAlert className="mt-0.5 size-4 shrink-0 text-accent-600" />
                  <span>
                    You can report any message or lesson from the message itself. A report reaches
                    an administrator, the person who wrote the thing is told within 48 hours and
                    gets 48 hours to answer, and then it is taken down or kept. Every step of that
                    is timestamped.
                  </span>
                </p>
              </Panel>
            </Reveal>

            <Reveal delay={0.18}>
              <Panel title="Asking us about your data">
                <p className="text-[0.9375rem] leading-relaxed text-ink-700">
                  If you want to know what we hold about you, or you want it corrected or deleted,
                  email{" "}
                  <a
                    href={`mailto:${site.email}`}
                    className="font-semibold text-brand-700 underline-offset-4 hover:underline"
                  >
                    {site.email}
                  </a>{" "}
                  and a person will answer. If you are under sixteen, ask your parent or guardian to
                  email us from the address they approved your account with.
                </p>
                <p className="mt-4 text-[0.9375rem] leading-relaxed text-ink-700">
                  Anything else about the site is on the{" "}
                  <Link
                    href="/contact"
                    className="font-semibold text-brand-700 underline-offset-4 hover:underline"
                  >
                    contact page
                  </Link>
                  .
                </p>
              </Panel>
            </Reveal>
          </div>
        </div>
      </section>
    </>
  );
}
