import type { Metadata } from "next";
import { CircleAlert, Clock3 } from "lucide-react";

import { BookingList } from "@/components/bookings/booking-list";
import { PageHero } from "@/components/layout/page-hero";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { Notice, Panel } from "@/components/ui/panel";
import { bookingsForStudent } from "@/lib/booking-queries";
import { canBook, requireUser } from "@/lib/session";

/**
 * Every lesson this student has booked.
 *
 * `/account` has no layout of its own, deliberately: the root layout must never
 * read `cookies()` or `headers()`, and an account layout that called
 * `requireUser` would do exactly that for every route beneath it. So each page
 * under here renders its own `PageHero`, and the breadcrumb says "Bookings".
 *
 * The way in is a card in the `/account` aside rather than a link in the site
 * header. The header is a client component and the session cookie is httpOnly,
 * so the header physically cannot tell whether anybody is signed in, and a
 * "Your bookings" link that is always there would take signed-out visitors to a
 * login screen for no stated reason.
 */

export const metadata: Metadata = {
  title: "Your bookings",
  robots: { index: false, follow: false },
};

export default async function AccountBookingsPage() {
  const user = await requireUser("/account/bookings");

  const [upcoming, past] = await Promise.all([
    bookingsForStudent(user.id, { scope: "upcoming" }),
    /* Older than a couple of dozen and nobody scrolls; the detail pages stay
       reachable by reference either way. */
    bookingsForStudent(user.id, { scope: "past", limit: 25 }),
  ]);

  const blocked = !canBook(user);

  return (
    <>
      <PageHero
        eyebrow="Your lessons"
        title="Your bookings"
        copy="What is coming up, what has been, and where to change something."
        breadcrumb="Bookings"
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
                    : "Booking is not open on this account yet"
                }
              >
                {user.status === "suspended"
                  ? "You can still see anything already booked. Reply to any email from us and we will explain where things stand."
                  : "You can see anything already booked, but new bookings stay switched off until a parent or guardian approves this account."}
              </Notice>
            ) : null}

            <Panel
              title="Coming up"
              action={
                <ButtonLink href="/teachers" size="sm">
                  Find a teacher <Arrow />
                </ButtonLink>
              }
            >
              <BookingList
                items={upcoming}
                viewer="student"
                hrefBase="/account/bookings"
                empty="Nothing booked yet. Browse the teachers and pick a time that suits you."
              />
            </Panel>

            <Panel title="Earlier lessons">
              <BookingList
                items={past}
                viewer="student"
                hrefBase="/account/bookings"
                empty="Once you have had a lesson, it will show up here."
              />
            </Panel>
          </div>
        </div>
      </section>
    </>
  );
}
