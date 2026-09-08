import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthCard, AuthCardLink, FormNotice } from "@/components/auth/auth-card";
import { LoginForm } from "@/components/auth/login-form";
import { authConfigured } from "@/lib/auth";
import { getCurrentUser, safeNext } from "@/lib/session";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to your Lemon Learning account.",
  robots: { index: false, follow: true },
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const destination = safeNext(next);

  if (await getCurrentUser()) redirect(destination);

  return (
    <AuthCard
      eyebrow="Welcome back"
      title="Sign in to your account"
      footer={
        <>
          New here? <AuthCardLink href="/signup">Create an account</AuthCardLink>
        </>
      }
    >
      {authConfigured() ? null : (
        <FormNotice tone="info">
          Accounts are switched off in this environment. Start Postgres with docker compose up -d
          and set DATABASE_URL in .env.local to enable them.
        </FormNotice>
      )}
      <LoginForm next={destination === "/account" ? undefined : destination} />
    </AuthCard>
  );
}
