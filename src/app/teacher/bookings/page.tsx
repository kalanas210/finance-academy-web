import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { TeacherBookings } from "@/components/teachers/teacher-bookings";
import {
  bookingCountsForTeacher,
  bookingsForTeacher,
} from "@/lib/booking-queries";
import { requireUser } from "@/lib/session";
import { profileForUser } from "@/lib/teacher-queries";

/**
 * Who has booked this teacher.
 *
 * The gate is repeated from the layout rather than trusted, which is the house
 * convention here and is written out in `admin/layout.tsx`: a page rendered on
 * its own, or a layout that stops being reached, must still refuse.
 */

export const metadata: Metadata = {
  title: "Your schedule",
  robots: { index: false, follow: false },
};

export default async function TeacherBookingsPage() {
  const user = await requireUser("/teacher/bookings");
  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") redirect("/account/teach");

  const [upcoming, past, counts] = await Promise.all([
    bookingsForTeacher(profile.id, { scope: "upcoming" }),
    bookingsForTeacher(profile.id, { scope: "past", limit: 25 }),
    bookingCountsForTeacher(profile.id),
  ]);

  return <TeacherBookings upcoming={upcoming} past={past} counts={counts} />;
}
