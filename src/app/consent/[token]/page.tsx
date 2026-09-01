import type { Metadata } from "next";
import { eq, sql } from "drizzle-orm";
import { AuthCard, FormNotice } from "@/components/auth/auth-card";
import { ConsentForm } from "@/components/auth/consent-form";
import { getDb } from "@/lib/db";
import { consents, user as userTable } from "@/lib/db/schema";
/* The retention period a parent is being asked to agree to, read from the one
   constant the deletion sweep acts on. This page IS the promise. */
import { RECORDING_RETENTION_DAYS } from "@/lib/whereby";
import { Check } from "lucide-react";

export const metadata: Metadata = {
  title: "Approve a student account",
  robots: { index: false, follow: false },
};

/**
 * The link a parent or guardian gets by email.
 *
 * It is deliberately readable without signing in: a parent has no account of
 * their own, and asking them to make one to approve a child's would kill the
 * flow. The 32-character token in the URL is the only credential, and it is
 * single purpose: it approves one account and nothing else.
 */
export default async function ConsentPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = getDb();

  if (!db) {
    return (
      <AuthCard eyebrow="Parent or guardian approval" title="Approval is unavailable">
        <FormNotice tone="info">
          The database is not configured in this environment, so approval links cannot be checked
          yet.
        </FormNotice>
      </AuthCard>
    );
  }

  const [row] = await db
    .select({
      id: consents.id,
      status: consents.status,
      /* Evaluated by Postgres. Reading the clock in a component body is both
         impure and a second source of truth next to the approval action,
         which already compares against the database. */
      expired: sql<boolean>`${consents.expiresAt} is not null and ${consents.expiresAt} < now()`,
      parentName: consents.parentName,
      studentName: userTable.name,
      studentEmail: userTable.email,
    })
    .from(consents)
    .innerJoin(userTable, eq(userTable.id, consents.userId))
    .where(eq(consents.token, token))
    .limit(1);

  /* An expired link is answered plainly rather than showing a button that is
     going to be refused anyway. */
  if (row?.expired) {
    return (
      <AuthCard
        eyebrow="Parent or guardian approval"
        title="That link has expired"
        copy="Approval links last two weeks. Ask your child to sign in and request a new one, and we will email it to you straight away."
      >
        <FormNotice tone="notice">
          Nothing has changed. The account stays as it is until a fresh link is approved.
        </FormNotice>
      </AuthCard>
    );
  }

  if (!row) {
    return (
      <AuthCard
        eyebrow="Parent or guardian approval"
        title="That link is not valid"
        copy="It may have already been used, or the address may have been copied incompletely. Check the email once more, or reply to it and we will send a fresh one."
      >
        <FormNotice>We could not find an account waiting on this link.</FormNotice>
      </AuthCard>
    );
  }

  const first = row.studentName.split(/\s+/)[0];

  return (
    <AuthCard
      eyebrow="Parent or guardian approval"
      title={`${first} would like to learn with us`}
      copy={
        row.status === "approved"
          ? undefined
          : `${row.studentName} created a student account with ${row.studentEmail} and gave your address as their parent or guardian.`
      }
    >
      <ConsentForm token={token} studentName={first} alreadyApproved={row.status === "approved"}>
        <div className="mb-2">
          <p className="text-[0.9375rem] leading-relaxed text-ink-700">
            Because they are under 16, we need your approval first. You would be agreeing to three
            things:
          </p>
          <ul className="mt-4 grid gap-3">
            {[
              {
                title: "The account itself",
                copy: `${first} holding a student account with Lemon Learning.`,
              },
              {
                title: "The information we keep",
                copy: "Their name, email, date of birth and lesson history, used to run the account and nothing else.",
              },
              {
                title: "Lesson recording",
                copy: `Every lesson is recorded automatically for safety, kept for ${RECORDING_RETENTION_DAYS} days, then deleted. Only our admin team can view a recording, and every view is logged.`,
              },
            ].map((item) => (
              <li key={item.title} className="flex gap-3">
                <Check className="mt-[2px] size-4 shrink-0 text-brand-600" />
                <span>
                  <span className="text-[0.9375rem] font-semibold text-ink-900">{item.title}. </span>
                  <span className="text-[0.9375rem] leading-relaxed text-ink-500">{item.copy}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </ConsentForm>
    </AuthCard>
  );
}
