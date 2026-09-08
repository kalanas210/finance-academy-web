"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";
import { useActionState, useEffect, useState } from "react";
import { Field, TextArea } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Empty, Notice, Panel, Pill } from "@/components/ui/panel";
import {
  decideAchievementAction,
  type AchievementActionState,
} from "@/lib/teacher-achievements-actions";

export type AdminAchievement = {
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

const EMPTY: AchievementActionState = {};

export function AchievementModerationPanel({
  achievements,
}: {
  achievements: AdminAchievement[];
}) {
  return (
    <Panel title="Public achievements">
      <p className="mb-5 text-[0.85rem] leading-relaxed text-ink-500">
        These images and details are intended for the teacher&apos;s public profile. They are
        separate from the private identity and safety documents below.
      </p>

      {achievements.length === 0 ? (
        <Empty>This teacher has not added any public achievements.</Empty>
      ) : (
        <ul className="grid gap-5">
          {achievements.map((item) => (
            <AchievementReview key={item.id} item={item} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function AchievementReview({ item }: { item: AdminAchievement }) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(decideAchievementAction, EMPTY);
  const [decision, setDecision] = useState<"approved" | "rejected" | "">("");
  const [reviewNotes, setReviewNotes] = useState(item.reviewNotes ?? "");
  const errors = state.fieldErrors ?? {};

  useEffect(() => {
    if (state.ok) router.refresh();
  }, [router, state.ok]);

  return (
    <li className="rounded-2xl border border-line bg-canvas p-4 sm:p-5">
      <div className="grid gap-5 sm:grid-cols-[180px_minmax(0,1fr)]">
        <a
          href={`/api/teacher/achievements/${item.id}`}
          target="_blank"
          rel="noreferrer"
          className="block h-32 overflow-hidden rounded-xl border border-line bg-white focus:outline-none focus:ring-4 focus:ring-brand-100 sm:h-36"
          aria-label={`Open full image for ${item.title}`}
        >
          <Image
            src={`/api/teacher/achievements/${item.id}`}
            alt=""
            width={360}
            height={288}
            unoptimized
            className="size-full object-cover transition-transform duration-200 hover:scale-[1.02]"
          />
        </a>

        <div className="min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold text-ink-900">{item.title}</h3>
              {item.issuer || item.year ? (
                <p className="mt-1 text-[0.84rem] text-ink-500">
                  {[item.issuer, item.year].filter(Boolean).join(" · ")}
                </p>
              ) : null}
            </div>
            <ReviewStatus status={item.reviewStatus} />
          </div>

          {item.description ? (
            <p className="mt-3 whitespace-pre-line text-[0.85rem] leading-relaxed text-ink-700">
              {item.description}
            </p>
          ) : null}
          <p className="mt-3 text-[0.78rem] text-ink-400">
            Added {formatDay(item.createdAt)}
            {item.publishedAt ? ` · Published ${formatDay(item.publishedAt)}` : ""}
          </p>
          {item.reviewNotes ? (
            <div className="mt-3 rounded-xl border border-line bg-white px-4 py-3">
              <p className="text-[0.78rem] font-semibold text-ink-700">Current review note</p>
              <p className="mt-1 whitespace-pre-line text-[0.84rem] text-ink-700">
                {item.reviewNotes}
              </p>
            </div>
          ) : null}
        </div>
      </div>

      {item.reviewStatus === "pending" ? (
        <form action={formAction} className="mt-5 grid gap-4 border-t border-line pt-5">
          {state.error ? (
            <Notice tone="warn" icon={CircleAlert} role="alert">
              {state.error}
            </Notice>
          ) : null}
          {state.ok ? (
            <Notice tone="ok" icon={CircleCheck} role="status">
              {state.ok}
            </Notice>
          ) : null}

          <input type="hidden" name="achievementId" value={item.id} />

          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="mb-2 text-[0.8rem] font-semibold text-ink-700">Decision</legend>
            <label className="flex cursor-pointer gap-3 rounded-xl border border-line bg-white p-3.5 transition-colors has-[:checked]:border-brand-400 has-[:checked]:bg-brand-50">
              <input
                type="radio"
                name="decision"
                value="approved"
                checked={decision === "approved"}
                required
                disabled={pending}
                onChange={() => setDecision("approved")}
                className="mt-0.5 size-4 shrink-0 accent-brand-600"
              />
              <span>
                <span className="block text-[0.9rem] font-semibold text-ink-900">Approve</span>
                <span className="mt-1 block text-[0.8rem] leading-relaxed text-ink-500">
                  Publishes this item on the teacher&apos;s profile.
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer gap-3 rounded-xl border border-line bg-white p-3.5 transition-colors has-[:checked]:border-brand-400 has-[:checked]:bg-brand-50">
              <input
                type="radio"
                name="decision"
                value="rejected"
                checked={decision === "rejected"}
                required
                disabled={pending}
                onChange={() => setDecision("rejected")}
                className="mt-0.5 size-4 shrink-0 accent-brand-600"
              />
              <span>
                <span className="block text-[0.9rem] font-semibold text-ink-900">Reject</span>
                <span className="mt-1 block text-[0.8rem] leading-relaxed text-ink-500">
                  Keeps it private and sends the teacher your note.
                </span>
              </span>
            </label>
          </fieldset>

          <Field
            label="Review note"
            htmlFor={`achievement-note-${item.id}`}
            error={errors.reviewNotes}
            required={decision === "rejected"}
            hint="Required when rejecting. The teacher can read this note."
          >
            <TextArea
              id={`achievement-note-${item.id}`}
              name="reviewNotes"
              rows={3}
              value={reviewNotes}
              required={decision === "rejected"}
              disabled={pending}
              error={errors.reviewNotes}
              onChange={(event) => setReviewNotes(event.target.value)}
            />
          </Field>

          <div>
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? (
                <>
                  <Loader2 className="size-4 animate-spin" /> Saving
                </>
              ) : (
                "Save review"
              )}
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

function ReviewStatus({ status }: { status: AdminAchievement["reviewStatus"] }) {
  if (status === "approved") return <Pill tone="ok">Approved</Pill>;
  if (status === "rejected") return <Pill tone="muted">Rejected</Pill>;
  return <Pill tone="warn">Pending review</Pill>;
}

function formatDay(value: string) {
  return new Date(value).toLocaleDateString("en-NZ", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
