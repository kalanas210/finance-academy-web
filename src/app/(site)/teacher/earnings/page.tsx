import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { TeacherEarnings } from "@/components/teachers/teacher-earnings";
import {
  ledgerRowsForTeacher,
  ledgerTotalsForTeacher,
  payoutDetailsForTeacher,
  payoutHistoryForTeacher,
} from "@/lib/payouts";
import { requireUser } from "@/lib/session";
import { profileForUser } from "@/lib/teacher-queries";

/**
 * What this teacher has earned, and where we send it.
 *
 * The gate is repeated from the layout rather than trusted, matching the house
 * convention `admin/layout.tsx` writes out: a page rendered on its own, or a
 * layout that stops being reached, must still refuse.
 */

export const metadata: Metadata = {
  title: "Earnings",
  robots: { index: false, follow: false },
};

export default async function TeacherEarningsPage() {
  const user = await requireUser("/teacher/earnings");
  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") redirect("/account/teach");

  const [rows, totals, history, payoutDetails] = await Promise.all([
    ledgerRowsForTeacher(profile.id),
    ledgerTotalsForTeacher(profile.id),
    payoutHistoryForTeacher(profile.id),
    payoutDetailsForTeacher(profile.id),
  ]);

  return <TeacherEarnings rows={rows} totals={totals} history={history} payoutDetails={payoutDetails} />;
}
