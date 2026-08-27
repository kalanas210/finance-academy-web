"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { ImageUp, Loader2, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The teacher's profile photo.
 *
 * The route is the authority on what it accepts, and it re-checks the type
 * and the size on the server. The checks here exist so a teacher who picks a
 * 12MB camera file learns that in the file picker rather than after a slow
 * upload that ends in a refusal.
 */

const ACCEPT = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 5 * 1024 * 1024;

/** Reads the route's `{ error }` body without trusting its shape. */
function errorFrom(payload: unknown) {
  if (payload && typeof payload === "object" && "error" in payload) {
    const value = (payload as { error?: unknown }).error;
    if (typeof value === "string") return value;
  }
  return null;
}

export function PhotoUpload({
  photoPath,
  displayName,
}: {
  photoPath: string | null;
  displayName: string;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  /* Held outside state so the old blob can be released the moment a new file
     is chosen, without an effect that would fight the render. */
  const objectUrl = useRef<string | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /* photoPath is stored with its area prefix, and the route carries the one
     segment after it. */
  const saved = photoPath ? `/api/uploads/profiles/${photoPath.replace("profiles/", "")}` : null;
  const shown = preview ?? saved;

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const next = event.target.files?.[0] ?? null;

    if (objectUrl.current) {
      URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = null;
    }

    setOk(null);
    setPreview(null);
    setFile(null);

    if (!next) {
      setError(null);
      return;
    }
    if (!ACCEPT.includes(next.type)) {
      setError("Please choose a JPG, PNG or WebP image.");
      return;
    }
    if (next.size > MAX_BYTES) {
      setError("That file is over 5MB. Please choose a smaller one.");
      return;
    }

    const url = URL.createObjectURL(next);
    objectUrl.current = url;
    setError(null);
    setFile(next);
    setPreview(url);
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;

    setBusy(true);
    setError(null);
    setOk(null);

    try {
      const body = new FormData();
      body.append("file", file);

      const response = await fetch("/api/teacher/photo", { method: "POST", body });
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        setError(errorFrom(payload) ?? "That photo did not save. Please try again.");
        return;
      }

      /* The preview stays on screen: it is the photo that just saved, so
         holding it avoids a flash of the old one while the server catches up. */
      setOk("Saved. Students will see this photo on your profile.");
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      router.refresh();
    } catch {
      setError("We could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={upload} className="flex flex-wrap items-start gap-6">
      <div className="size-32 shrink-0 overflow-hidden rounded-2xl border border-line bg-canvas-2">
        {shown ? (
          <Image
            src={shown}
            alt={`${displayName}, profile photo`}
            width={128}
            height={128}
            /* A blob: URL has nothing for the optimiser to fetch. */
            unoptimized={Boolean(preview)}
            className="size-32 object-cover"
          />
        ) : (
          <span className="grid size-full place-items-center text-ink-300">
            <UserRound className="size-10" />
          </span>
        )}
      </div>

      <div className="min-w-[min(100%,17rem)] flex-1">
        <input
          ref={inputRef}
          id="teacher-photo"
          type="file"
          accept={ACCEPT.join(",")}
          onChange={choose}
          className="sr-only"
        />

        <div className="flex flex-wrap items-center gap-3">
          <label
            htmlFor="teacher-photo"
            className={cn(
              "group inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-[6px] border border-line-strong bg-white px-5 text-[0.8125rem] font-semibold text-ink-900 transition-colors duration-200",
              "hover:border-brand-500 hover:text-brand-700",
            )}
          >
            <ImageUp className="size-4" />
            {saved || preview ? "Choose a different photo" : "Choose a photo"}
          </label>

          {file ? (
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? (
                <>
                  <Loader2 className="size-4 animate-spin" /> Saving
                </>
              ) : (
                "Save photo"
              )}
            </Button>
          ) : null}
        </div>

        {file ? (
          <p className="mt-3 text-[0.8rem] text-ink-400">
            {file.name}, {(file.size / 1024 / 1024).toFixed(1)}MB. Not saved until you press save.
          </p>
        ) : (
          <p className="mt-3 text-[0.8rem] leading-relaxed text-ink-400">
            JPG, PNG or WebP, up to 5MB. A clear photo of your face, looking at the camera, works
            best.
          </p>
        )}

        {error ? (
          <p role="alert" className="mt-3 text-[0.85rem] font-medium text-accent-600">
            {error}
          </p>
        ) : null}
        {ok ? (
          <p role="status" className="mt-3 text-[0.85rem] font-medium text-brand-700">
            {ok}
          </p>
        ) : null}
      </div>
    </form>
  );
}
