import type { Metadata } from "next";
import { GuardrailForm } from "@/components/admin/guardrail-form";
import { Panel } from "@/components/ui/panel";
import { requireAdmin } from "@/lib/session";
import { guardrails } from "@/lib/teacher-queries";

/**
 * Price limits, per currency.
 *
 * The gig editor checks a teacher's four prices against these four pairs and
 * refuses anything outside them, so this screen is the only place the range
 * is decided. Nothing on this page converts one currency into another, and
 * nothing downstream does either.
 */

export const metadata: Metadata = { title: "Price limits" };

export default async function AdminGuardrailsPage() {
  await requireAdmin("/admin");

  const rows = await guardrails();

  return (
    <div className="max-w-2xl">
      <h2 className="text-[1.375rem] sm:text-[1.5rem]">What a teacher may charge</h2>
      <p className="mt-4 text-[1.0625rem] leading-relaxed text-ink-500">
        These are the limits the gig editor enforces. Every gig carries four prices, one for each
        currency, and each price is checked against its own pair below.
      </p>
      <p className="mt-3 text-[0.9375rem] leading-relaxed text-ink-500">
        There is no conversion between them. A rupee limit says nothing about the dollar one, so
        set each currency to what makes sense in the market it serves.
      </p>

      <div className="mt-8">
        <Panel title="Limits">
          <GuardrailForm rows={rows} />
        </Panel>
      </div>
    </div>
  );
}
