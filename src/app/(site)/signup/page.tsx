import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthCard, AuthCardLink, FormNotice } from "@/components/auth/auth-card";
import { SignupForm } from "@/components/auth/signup-form";
import { authConfigured } from "@/lib/auth";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = {
  title: "Create an account",
  description:
    "Create a Lemon Learning student account. Students aged 13 and over are welcome, and under 16s need a parent or guardian to approve the account.",
  robots: { index: false, follow: true },
};

export default async function SignupPage() {
  if (await getCurrentUser()) redirect("/account");

  return (
    <AuthCard
      eyebrow="Join Lemon Learning"
      title="Create your student account"
      copy="Everyone starts as a student. Teaching with us is a separate application you can make from your account later."
      footer={
        <>
          Already have an account? <AuthCardLink href="/login">Sign in</AuthCardLink>
        </>
      }
    >
      {authConfigured() ? null : (
        <FormNotice tone="info">
          Accounts are switched off in this environment. Start Postgres with docker compose up -d
          and set DATABASE_URL in .env.local to enable them.
        </FormNotice>
      )}
      <SignupForm />
    </AuthCard>
  );
}
