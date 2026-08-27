import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { GigEditor, type EditorGig } from "@/components/teachers/gig-editor";
import { fxHint } from "@/lib/fx";
import { requireUser } from "@/lib/session";
import { gigsFor, guardrails, profileForUser } from "@/lib/teacher-queries";

export const metadata: Metadata = {
  title: "Your lessons",
  robots: { index: false, follow: false },
};

export default async function TeacherGigsPage() {
  const user = await requireUser("/teacher/gigs");
  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") redirect("/account/teach");

  /* fxHint() reaches the network, and the two queries do not depend on it, so
     they run together rather than one after the other. */
  const [rows, limits, fx] = await Promise.all([
    gigsFor(profile.id),
    guardrails(),
    fxHint(),
  ]);

  const gigs: EditorGig[] = rows.map((row) => ({
    id: row.id,
    title: row.title,
    description: row.description ?? "",
    subject: row.subject,
    curricula: row.curricula,
    durationMinutes: row.durationMinutes,
    type: row.type,
    seatCapacity: row.seatCapacity,
    status: row.status,
    prices: {
      LKR: row.priceLkr,
      NZD: row.priceNzd,
      AUD: row.priceAud,
      USD: row.priceUsd,
    },
  }));

  return (
    <GigEditor
      gigs={gigs}
      guardrails={limits}
      /* A Date crosses the boundary, but an ISO string is unambiguous about
         what the component is allowed to do with it: format it, nothing more. */
      fx={{ rates: fx.rates, asOf: fx.asOf.toISOString(), stale: fx.stale }}
    />
  );
}
