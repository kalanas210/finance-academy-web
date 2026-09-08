"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  Award,
  CircleAlert,
  CircleCheck,
  ImageUp,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Field, TextArea, TextInput } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Notice, Panel, Pill } from "@/components/ui/panel";

const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ACHIEVEMENTS = 8;

export type OwnerAchievement = {
  id: string;
  title: string;
  issuer: string | null;
  year: number | null;
  description: string | null;
  reviewStatus: "pending" | "approved" | "rejected";
  reviewNotes: string | null;
  createdAt: string;
  publishedAt: string | null;
};

type Draft = {
  achievementId: string | null;
  title: string;
  issuer: string;
  year: string;
  description: string;
};

const EMPTY_DRAFT: Draft = {
  achievementId: null,
  title: "",
  issuer: "",
  year: "",
  description: "",
};

function responseError(payload: unknown) {
  if (payload && typeof payload === "object" && "error" in payload) {
    const error = (payload as { error?: unknown }).error;
    if (typeof error === "string") return error;
  }
  return null;
}

export function AchievementsManager({ achievements }: { achievements: OwnerAchievement[] }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const objectUrl = useRef<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | `delete:${string}` | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  useEffect(
    () => () => {
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    },
    [],
  );

  function clearPreview() {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = null;
    setPreview(null);
    setFile(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  function closeEditor() {
    clearPreview();
    setDraft(null);
    setError(null);
  }

  function beginAdd() {
    clearPreview();
    setDraft(EMPTY_DRAFT);
    setError(null);
    setOk(null);
  }

  function beginEdit(item: OwnerAchievement) {
    clearPreview();
    setDraft({
      achievementId: item.id,
      title: item.title,
      issuer: item.issuer ?? "",
      year: item.year ? String(item.year) : "",
      description: item.description ?? "",
    });
    setError(null);
    setOk(null);
  }

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const next = event.target.files?.[0] ?? null;
    clearPreview();
    setError(null);
    if (!next) return;
    if (!ACCEPTED_TYPES.includes(next.type)) {
      setError("Please choose a JPG, PNG or WebP image.");
      return;
    }
    if (next.size > MAX_BYTES) {
      setError("That image is over 5MB. Please choose a smaller one.");
      return;
    }

    const url = URL.createObjectURL(next);
    objectUrl.current = url;
    setFile(next);
    setPreview(url);
  }

  async function save() {
    if (!draft || busy) return;
    if (!draft.title.trim()) {
      setError("Add a title for this achievement.");
      return;
    }
    if (!draft.achievementId && !file) {
      setError("Choose an image of the achievement.");
      return;
    }

    setBusy("save");
    setError(null);
    setOk(null);
    try {
      const body = new FormData();
      if (file) body.set("file", file);
      if (draft.achievementId) body.set("achievementId", draft.achievementId);
      body.set("title", draft.title);
      body.set("issuer", draft.issuer);
      body.set("year", draft.year);
      body.set("description", draft.description);

      const response = await fetch("/api/teacher/achievements", { method: "POST", body });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setError(responseError(payload) ?? "That achievement did not save. Please try again.");
        return;
      }

      const wasEditing = Boolean(draft.achievementId);
      closeEditor();
      setOk(
        wasEditing
          ? "Achievement updated and sent for review."
          : "Achievement added and sent for review.",
      );
      router.refresh();
    } catch {
      setError("We could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  async function remove(item: OwnerAchievement) {
    if (busy || !window.confirm(`Delete “${item.title}”? This cannot be undone.`)) return;

    setBusy(`delete:${item.id}`);
    setError(null);
    setOk(null);
    try {
      const response = await fetch(`/api/teacher/achievements/${item.id}`, { method: "DELETE" });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setError(responseError(payload) ?? "That achievement could not be deleted.");
        return;
      }
      if (draft?.achievementId === item.id) closeEditor();
      setOk("Achievement deleted.");
      router.refresh();
    } catch {
      setError("We could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  const editingItem = draft?.achievementId
    ? achievements.find((item) => item.id === draft.achievementId)
    : null;
  const atLimit = achievements.length >= MAX_ACHIEVEMENTS;

  return (
    <Panel
      title="Public achievements"
      action={
        !draft && !atLimit ? (
          <Button type="button" variant="outline" size="sm" onClick={beginAdd}>
            <Plus className="size-4" /> Add achievement
          </Button>
        ) : undefined
      }
    >
      <Notice tone="warn" icon={CircleAlert}>
        Everything you add here is intended for your public teacher profile. Do not upload identity
        documents, police checks, addresses, student information or anything else private.
      </Notice>

      <p className="mt-4 text-[0.82rem] text-ink-500">
        Add up to {MAX_ACHIEVEMENTS} certificates, awards or professional milestones. New and
        edited items are checked by an admin before they appear publicly.
      </p>

      {error ? (
        <div className="mt-4">
          <Notice tone="warn" icon={CircleAlert} role="alert">
            {error}
          </Notice>
        </div>
      ) : null}
      {ok ? (
        <div className="mt-4">
          <Notice tone="ok" icon={CircleCheck} role="status">
            {ok}
          </Notice>
        </div>
      ) : null}

      {draft ? (
        <div
          className="mt-5 rounded-2xl border border-line bg-canvas p-5 sm:p-6"
          onKeyDown={(event) => {
            /* This manager sits visually between two parts of the existing
               profile form. Its controls intentionally have no names, and
               Enter must not submit that unrelated profile form. */
            if (
              event.key === "Enter" &&
              event.target instanceof HTMLInputElement &&
              event.target.type !== "file"
            ) {
              event.preventDefault();
            }
          }}
        >
          <div className="flex items-center justify-between gap-4">
            <h3 className="text-[1rem] font-semibold text-ink-900">
              {draft.achievementId ? "Edit achievement" : "New achievement"}
            </h3>
            <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={closeEditor}>
              <X className="size-4" /> Cancel
            </Button>
          </div>

          {editingItem?.reviewStatus === "approved" ? (
            <p className="mt-3 text-[0.82rem] leading-relaxed text-ink-500">
              Saving changes to an approved achievement sends it back for review and removes it
              from your public profile until it is approved again.
            </p>
          ) : null}

          <div className="mt-5 grid gap-5">
            <Field label="Image" htmlFor="achievement-file" required={!draft.achievementId}>
              <input
                ref={fileRef}
                id="achievement-file"
                type="file"
                accept={ACCEPTED_TYPES.join(",")}
                disabled={busy !== null}
                onChange={chooseFile}
                className="block w-full cursor-pointer rounded-xl border border-line bg-white px-4 py-3 text-[0.875rem] text-ink-700 transition-colors file:mr-4 file:cursor-pointer file:rounded-[5px] file:border-0 file:bg-accent-400 file:px-4 file:py-2 file:text-[0.8125rem] file:font-semibold file:text-pine-950 hover:border-brand-400 focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-100 disabled:cursor-not-allowed disabled:opacity-55"
              />
            </Field>
            <p className="-mt-3 text-[0.78rem] text-ink-400">
              JPG, PNG or WebP, up to 5MB.
              {draft.achievementId ? " Leave empty to keep the current image." : ""}
            </p>

            {preview || editingItem ? (
              <div className="w-fit overflow-hidden rounded-xl border border-line bg-white">
                <Image
                  src={preview ?? `/api/teacher/achievements/${editingItem?.id}`}
                  alt=""
                  width={240}
                  height={150}
                  unoptimized
                  className="h-36 w-60 object-cover"
                />
              </div>
            ) : null}

            <Field label="Title" htmlFor="achievement-title" required>
              <TextInput
                id="achievement-title"
                value={draft.title}
                maxLength={120}
                disabled={busy !== null}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                placeholder="Certificate in Advanced Mathematics"
              />
            </Field>

            <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_140px]">
              <Field label="Issuer" htmlFor="achievement-issuer">
                <TextInput
                  id="achievement-issuer"
                  value={draft.issuer}
                  maxLength={120}
                  disabled={busy !== null}
                  onChange={(event) => setDraft({ ...draft, issuer: event.target.value })}
                  placeholder="Awarding organisation"
                />
              </Field>
              <Field label="Year" htmlFor="achievement-year">
                <TextInput
                  id="achievement-year"
                  type="number"
                  inputMode="numeric"
                  min={1900}
                  max={new Date().getFullYear()}
                  value={draft.year}
                  disabled={busy !== null}
                  onChange={(event) => setDraft({ ...draft, year: event.target.value })}
                />
              </Field>
            </div>

            <Field label="Description" htmlFor="achievement-description">
              <TextArea
                id="achievement-description"
                rows={4}
                maxLength={500}
                value={draft.description}
                disabled={busy !== null}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                placeholder="Optional context students and parents may find helpful."
              />
            </Field>

            <div>
              <Button type="button" size="md" disabled={busy !== null} onClick={() => void save()}>
                {busy === "save" ? (
                  <>
                    <Loader2 className="size-4 animate-spin" /> Saving
                  </>
                ) : (
                  <>
                    <ImageUp className="size-4" /> Save and send for review
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {achievements.length === 0 && !draft ? (
        <div className="mt-5 rounded-2xl border border-dashed border-line-strong bg-canvas-2 px-6 py-10 text-center">
          <Award className="mx-auto size-7 text-ink-300" />
          <p className="mt-3 text-[0.9rem] text-ink-500">No public achievements added yet.</p>
        </div>
      ) : (
        <ul className="mt-5 grid gap-4">
          {achievements.map((item) => {
            const deleting = busy === `delete:${item.id}`;
            return (
              <li key={item.id} className="rounded-2xl border border-line bg-canvas p-4 sm:p-5">
                <div className="flex flex-col gap-4 sm:flex-row">
                  <div className="h-28 w-full shrink-0 overflow-hidden rounded-xl border border-line bg-white sm:w-40">
                    <Image
                      src={`/api/teacher/achievements/${item.id}`}
                      alt=""
                      width={320}
                      height={224}
                      unoptimized
                      className="size-full object-cover"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="font-semibold text-ink-900">{item.title}</h3>
                        {item.issuer || item.year ? (
                          <p className="mt-1 text-[0.84rem] text-ink-500">
                            {[item.issuer, item.year].filter(Boolean).join(" · ")}
                          </p>
                        ) : null}
                      </div>
                      <AchievementStatus status={item.reviewStatus} />
                    </div>

                    {item.description ? (
                      <p className="mt-3 whitespace-pre-line text-[0.85rem] leading-relaxed text-ink-700">
                        {item.description}
                      </p>
                    ) : null}
                    {item.reviewStatus === "rejected" && item.reviewNotes ? (
                      <div className="mt-3 rounded-xl border border-accent-200 bg-accent-50 px-4 py-3">
                        <p className="text-[0.78rem] font-semibold text-ink-700">Reviewer note</p>
                        <p className="mt-1 whitespace-pre-line text-[0.84rem] text-ink-700">
                          {item.reviewNotes}
                        </p>
                      </div>
                    ) : null}

                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy !== null}
                        onClick={() => beginEdit(item)}
                      >
                        <Pencil className="size-4" /> Edit or replace
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy !== null}
                        onClick={() => void remove(item)}
                      >
                        {deleting ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <Trash2 className="size-4" />
                        )}
                        {deleting ? "Deleting" : "Delete"}
                      </Button>
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {atLimit && !draft ? (
        <p className="mt-4 text-[0.82rem] font-medium text-ink-500">
          You have reached the limit of {MAX_ACHIEVEMENTS}. Delete one before adding another.
        </p>
      ) : null}
    </Panel>
  );
}

function AchievementStatus({ status }: { status: OwnerAchievement["reviewStatus"] }) {
  if (status === "approved") return <Pill tone="ok">Approved and public</Pill>;
  if (status === "rejected") return <Pill tone="warn">Changes needed</Pill>;
  return <Pill tone="muted">Pending review</Pill>;
}
