"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, FileText, Loader2, Trash2 } from "lucide-react";
import { Field, TextInput } from "@/components/booking/fields";
import { Button, ButtonLink } from "@/components/ui/button";
import { Pill } from "@/components/ui/panel";
import { parseDateOfBirth } from "@/lib/age";
import { deleteDocumentAction } from "@/lib/teacher-actions";
import type { TeacherDocument } from "@/lib/db/schema";
import type { DocumentKind, DocumentSpec } from "@/lib/teachers";

/**
 * One required document, with whatever state it is currently in.
 *
 * The upload goes to a Route Handler rather than a server action, because a
 * photograph of a passport routinely runs past the 1MB body limit actions
 * carry. That means the browser posts it itself, so the uploading, failed and
 * finished states all live here, and a success ends in router.refresh() so the
 * page re-reads what is on file rather than this component guessing.
 */

/** Kept in step with MAX_DOCUMENT_BYTES in src/lib/storage.ts. */
const MAX_BYTES = 10 * 1024 * 1024;

const ACCEPTED = "JPG, PNG, WebP, HEIC or PDF, up to 10MB";

type Props = {
  kind: DocumentKind;
  spec: DocumentSpec;
  existing: TeacherDocument | undefined;
};

export function DocumentUpload({ kind, spec, existing }: Props) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [expiresAt, setExpiresAt] = useState(existing?.expiresAt ?? "");

  const fileId = `doc-${kind}-file`;
  const expiryId = `doc-${kind}-expiry`;
  const showUploader = !existing || replacing;

  /* The file picker stays shut until the expiry is in, because a browser that
     has already read a 9MB file will not hand it over a second time without
     the applicant choosing it again. Better to ask in the right order. */
  const expiryReady = !spec.expires || /^\d{4}-\d{2}-\d{2}$/.test(expiresAt);

  async function upload(file: File) {
    /* Checked here as well as on the server, so somebody on a slow phone is
       told immediately rather than after uploading ten megabytes. */
    if (file.size > MAX_BYTES) {
      setError(`That file is larger than 10MB. Please send a smaller ${ACCEPTED} file.`);
      return;
    }
    if (spec.expires && !/^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) {
      setError("Please fill in the expiry date shown on the document, then choose the file again.");
      return;
    }

    setError(null);
    setBusy(true);

    try {
      const body = new FormData();
      body.set("kind", kind);
      body.set("file", file);
      if (spec.expires) body.set("expiresAt", expiresAt);

      const response = await fetch("/api/teacher/documents", { method: "POST", body });
      const payload: unknown = await response.json().catch(() => null);
      const message =
        payload && typeof payload === "object" && "error" in payload
          ? String((payload as { error: unknown }).error)
          : null;

      if (!response.ok) {
        setError(message ?? "That did not upload. Please try again in a moment.");
        return;
      }

      setReplacing(false);
      if (fileRef.current) fileRef.current.value = "";
      router.refresh();
    } catch {
      setError("We could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-line bg-canvas p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <h3 className="text-[1.0625rem] font-semibold text-ink-900">{spec.label}</h3>
        {existing ? (
          <Pill tone="ok">
            <Check className="size-3" strokeWidth={3} /> On file
          </Pill>
        ) : (
          <Pill tone="muted">Not yet</Pill>
        )}
      </div>

      <p className="mt-1.5 max-w-prose text-[0.875rem] leading-relaxed text-ink-500">{spec.help}</p>

      {existing ? (
        <div className="mt-4 rounded-xl border border-line bg-white p-4">
          <p className="flex items-center gap-2 text-[0.9rem] font-semibold text-ink-900">
            <FileText className="size-4 shrink-0 text-brand-600" />
            <span className="min-w-0 truncate">{existing.originalFilename ?? "Your document"}</span>
          </p>
          <p className="mt-1.5 text-[0.8rem] text-ink-400">
            Uploaded {formatDay(existing.createdAt)}
            {existing.expiresAt ? `, expires ${formatDay(existing.expiresAt)}` : ""}
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <ButtonLink
              href={`/api/teacher/documents/${existing.id}`}
              target="_blank"
              rel="noreferrer"
              variant="outline"
              size="sm"
            >
              View
            </ButtonLink>
            {!replacing ? (
              <Button type="button" variant="outline" size="sm" onClick={() => setReplacing(true)}>
                Replace
              </Button>
            ) : (
              <Button type="button" variant="ghost" size="sm" onClick={() => setReplacing(false)}>
                Keep the one I sent
              </Button>
            )}
            <form action={deleteDocumentAction}>
              <input type="hidden" name="documentId" value={existing.id} />
              <Button type="submit" variant="ghost" size="sm">
                <Trash2 className="size-4" /> Remove
              </Button>
            </form>
          </div>
        </div>
      ) : null}

      {showUploader ? (
        <div className="mt-4 grid gap-4">
          {spec.expires ? (
            <Field
              label="Expiry date shown on the document"
              htmlFor={expiryId}
              required
              hint="Fill this in first, then choose the file. We use it to remind you before the check lapses."
            >
              <TextInput
                id={expiryId}
                type="date"
                value={expiresAt}
                onChange={(event) => setExpiresAt(event.target.value)}
              />
            </Field>
          ) : null}

          <Field
            label="Choose a file"
            htmlFor={fileId}
            hint={expiryReady ? `${ACCEPTED}.` : "Add the expiry date above first."}
          >
            <input
              ref={fileRef}
              id={fileId}
              type="file"
              accept="image/*,application/pdf"
              disabled={busy || !expiryReady}
              aria-describedby={`${fileId}-hint`}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void upload(file);
              }}
              className="block w-full cursor-pointer rounded-xl border border-line bg-white px-4 py-3 text-[0.875rem] text-ink-700 transition-colors file:mr-4 file:cursor-pointer file:rounded-[5px] file:border-0 file:bg-accent-400 file:px-4 file:py-2 file:text-[0.8125rem] file:font-semibold file:text-pine-950 hover:border-brand-400 focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-100 disabled:cursor-not-allowed disabled:opacity-55"
            />
          </Field>

          {busy ? (
            <p className="flex items-center gap-2 text-[0.85rem] font-medium text-ink-700">
              <Loader2 className="size-4 animate-spin text-brand-600" /> Uploading, please keep this
              page open.
            </p>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p className="mt-3 rounded-xl border border-accent-200 bg-accent-50 px-4 py-3 text-[0.85rem] leading-relaxed text-ink-800">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A date the applicant reads.
 *
 * Fixed to UTC on purpose. This renders on the server and again in the
 * browser, and a timestamp read in two different zones can land on two
 * different days, which React reports as a hydration mismatch.
 */
function formatDay(value: Date | string) {
  const date = typeof value === "string" ? parseDateOfBirth(value) : value;
  if (!date) return typeof value === "string" ? value : "";

  return date.toLocaleDateString("en-NZ", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
