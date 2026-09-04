"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, Loader2 } from "lucide-react";

import { Field } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";

/**
 * Paying by bank transfer.
 *
 * Self-contained rather than intent-shaped like `<StripePayment>`: there is
 * no PaymentIntent to confirm here, only a file to upload. It owns the file
 * picker outright (the exact markup and classes
 * `src/components/teachers/document-upload.tsx` already uses, so a bank
 * slip looks like every other upload on this site) and posts straight to
 * `POST /api/orders/bank-transfer`. On success it sends the reader to their
 * new order, exactly like the Stripe and simulated paths already do.
 *
 * Two modes: a brand new order (`courseId`/`hours`/`comment` picked on
 * `/courses`), or a re-upload against one an admin has already rejected
 * (`orderId` alone, from the order detail page).
 */

/** Kept in step with MAX_DOCUMENT_BYTES in src/lib/storage.ts. */
const MAX_BYTES = 10 * 1024 * 1024;

const ACCEPTED = "JPG, PNG, WebP, HEIC or PDF, up to 10MB";

export type BankTransferPaymentProps =
  | { mode: "new"; courseId: string; hours: number; comment?: string }
  | { mode: "reupload"; orderId: string };

export function BankTransferPayment(props: BankTransferPaymentProps) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!file || busy) return;

    if (file.size > MAX_BYTES) {
      setError(`That file is larger than 10MB. Please send a smaller ${ACCEPTED} file.`);
      return;
    }

    setBusy(true);
    setError(null);

    try {
      const body = new FormData();
      body.set("file", file);
      if (props.mode === "new") {
        body.set("courseId", props.courseId);
        body.set("hours", String(props.hours));
        if (props.comment) body.set("comment", props.comment);
      } else {
        body.set("orderId", props.orderId);
      }

      const response = await fetch("/api/orders/bank-transfer", { method: "POST", body });
      const payload: { reference?: string; error?: string } = await response.json().catch(() => ({}));

      if (!response.ok || !payload.reference) {
        setError(payload.error ?? "That did not upload. Please try again in a moment.");
        setBusy(false);
        return;
      }

      router.push(`/account/orders/${payload.reference}`);
    } catch {
      setError("We could not reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      <Notice tone="info">
        Pay by bank transfer, then upload a photo or PDF of the receipt. An admin checks it by
        hand, and this order moves to paid once they confirm it arrived.
      </Notice>

      <Field label="Upload your transfer slip" htmlFor="bank-transfer-file" hint={`${ACCEPTED}.`}>
        <input
          ref={fileRef}
          id="bank-transfer-file"
          type="file"
          accept="image/*,application/pdf"
          disabled={busy}
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            setError(null);
          }}
          className="block w-full cursor-pointer rounded-xl border border-line bg-white px-4 py-3 text-[0.875rem] text-ink-700 transition-colors file:mr-4 file:cursor-pointer file:rounded-[5px] file:border-0 file:bg-accent-400 file:px-4 file:py-2 file:text-[0.8125rem] file:font-semibold file:text-pine-950 hover:border-brand-400 focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-100 disabled:cursor-not-allowed disabled:opacity-55"
        />
      </Field>

      {error ? (
        <Notice tone="warn" icon={CircleAlert} role="alert">
          {error}
        </Notice>
      ) : null}

      <Button type="button" disabled={!file || busy} onClick={submit} className="justify-self-start">
        {busy ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Uploading
          </>
        ) : (
          "Submit slip"
        )}
      </Button>
    </div>
  );
}
