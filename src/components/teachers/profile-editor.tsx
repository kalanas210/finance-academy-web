"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { ExternalLink, Loader2, Lock } from "lucide-react";
import {
  AchievementsManager,
  type OwnerAchievement,
} from "@/components/teachers/achievements-manager";
import { PhotoUpload } from "@/components/teachers/photo-upload";
import { Field, Select, TextArea, TextInput } from "@/components/booking/fields";
import { Arrow, Button } from "@/components/ui/button";
import { Notice, Panel, Row, Rows } from "@/components/ui/panel";
import { saveTeacherProfileAction, type ActionState } from "@/lib/teacher-actions";
import { countryLabel, CURRICULA, LANGUAGES, SUBJECTS } from "@/lib/teachers";
import { cn } from "@/lib/utils";

/**
 * A teacher editing their own profile.
 *
 * What is editable and what is not is a deliberate line, not an oversight.
 * Presentation belongs to the teacher: their headline, their bio, what they
 * teach, the photo. Identity does not: the name we verified, the country that
 * decided which police check they needed, and the public URL a student may
 * already have bookmarked. Those go through an admin, because the point of
 * verifying somebody is that the verified facts then hold still.
 *
 * The prop is a narrow shape rather than the profile row, because `adminNotes`
 * is the reviewers' private scratchpad and must never travel to the browser.
 */

export type TeacherProfileSummary = {
  slug: string;
  displayName: string;
  headline: string | null;
  bio: string | null;
  photoPath: string | null;
  introVideoUrl: string | null;
  subjects: string[];
  curricula: string[];
  languages: string[];
  country: string | null;
  timezone: string;
  isLive: boolean;
};

const EMPTY: ActionState = {};

const TIMEZONES = [
  "Pacific/Auckland",
  "Australia/Sydney",
  "Australia/Melbourne",
  "Australia/Brisbane",
  "Asia/Colombo",
  "Asia/Dubai",
  "Europe/London",
  "UTC",
];

/** A multi-select rendered as chips, the same shape the wizard uses. */
function ChipGroup({
  name,
  options,
  selected,
  onToggle,
  error,
}: {
  name: string;
  options: readonly string[];
  selected: string[];
  onToggle: (value: string) => void;
  error?: string;
}) {
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((option) => {
          const on = selected.includes(option);
          return (
            <label
              key={option}
              className={cn(
                "flex cursor-pointer items-center gap-2.5 rounded-[6px] border px-3 py-2.5 text-[0.875rem] font-medium transition-colors",
                on
                  ? "border-brand-500 bg-brand-50 text-pine-800"
                  : "border-line-strong text-ink-700 hover:border-brand-400",
              )}
            >
              <input
                type="checkbox"
                name={name}
                value={option}
                checked={on}
                onChange={() => onToggle(option)}
                className="size-4 accent-brand-600"
              />
              {option}
            </label>
          );
        })}
      </div>
      {error ? <p className="mt-2 text-[0.78rem] font-medium text-red-600">{error}</p> : null}
    </>
  );
}

export function ProfileEditor({
  profile,
  achievements,
}: {
  profile: TeacherProfileSummary;
  achievements: OwnerAchievement[];
}) {
  const [state, formAction, pending] = useActionState(saveTeacherProfileAction, EMPTY);

  const [subjects, setSubjects] = useState(profile.subjects);
  const [curricula, setCurricula] = useState(profile.curricula);
  const [languages, setLanguages] = useState(profile.languages);

  const toggle = (list: string[], set: (next: string[]) => void) => (value: string) =>
    set(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

  const errors = state.fieldErrors ?? {};
  const publicUrl = `/teachers/${profile.slug}`;

  return (
    <div className="grid gap-6">
      {state.ok ? <Notice tone="ok">{state.ok}</Notice> : null}
      {state.error ? <Notice tone="warn">{state.error}</Notice> : null}

      <Panel title="Your photo">
        <PhotoUpload photoPath={profile.photoPath} displayName={profile.displayName} />
      </Panel>

      <Panel title="Verified details">
        <Notice tone="info" icon={Lock}>
          These were checked when your application was approved, so they are not editable here.
          Contact us if any of them need to change.
        </Notice>
        <div className="mt-5">
          <Rows>
            <Row label="Name students see" value={profile.displayName} />
            <Row label="Where you live" value={countryLabel(profile.country)} />
            <Row
              label="Your public page"
              value={
                <Link
                  href={publicUrl}
                  className="inline-flex items-center gap-1.5 font-semibold text-brand-700 underline-offset-4 hover:underline"
                >
                  {publicUrl}
                  <ExternalLink className="size-3.5" />
                </Link>
              }
            />
          </Rows>
        </div>
      </Panel>

      <form action={formAction}>
        <Panel title="How you introduce yourself">
          <div className="grid gap-5">
            <Field
              label="Headline"
              htmlFor="headline"
              hint="One line under your name. What do you teach, and to whom?"
              error={errors.headline}
            >
              <TextInput
                id="headline"
                name="headline"
                defaultValue={profile.headline ?? ""}
                maxLength={160}
                placeholder="NCEA Accounting and Economics, Levels 2 and 3"
                error={errors.headline}
              />
            </Field>

            <Field
              label="About you"
              htmlFor="bio"
              hint="A few paragraphs. Students and parents read this before they book."
              error={errors.bio}
            >
              <TextArea
                id="bio"
                name="bio"
                rows={8}
                defaultValue={profile.bio ?? ""}
                maxLength={4000}
                error={errors.bio}
              />
            </Field>

            <Field
              label="Introduction video"
              htmlFor="introVideoUrl"
              hint="Optional. A full https:// link to a short video of you."
              error={errors.introVideoUrl}
            >
              <TextInput
                id="introVideoUrl"
                name="introVideoUrl"
                type="url"
                defaultValue={profile.introVideoUrl ?? ""}
                placeholder="https://"
                error={errors.introVideoUrl}
              />
            </Field>

            <Field
              label="Your time zone"
              htmlFor="timezone"
              hint="Lesson times are shown to each student in their own zone."
              error={errors.timezone}
            >
              <Select
                id="timezone"
                name="timezone"
                defaultValue={profile.timezone}
                error={errors.timezone}
              >
                {TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz.replace("_", " ")}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </Panel>

        <div className="mt-6">
          <AchievementsManager achievements={achievements} />
        </div>

        <div className="mt-6 grid gap-6">
          <Panel title="Subjects you teach">
            <ChipGroup
              name="subjects"
              options={SUBJECTS}
              selected={subjects}
              onToggle={toggle(subjects, setSubjects)}
              error={errors.subjects}
            />
          </Panel>

          <Panel title="Curricula you know">
            <ChipGroup
              name="curricula"
              options={CURRICULA}
              selected={curricula}
              onToggle={toggle(curricula, setCurricula)}
            />
          </Panel>

          <Panel title="Languages you teach in">
            <ChipGroup
              name="languages"
              options={LANGUAGES}
              selected={languages}
              onToggle={toggle(languages, setLanguages)}
            />
          </Panel>

          <div>
            <Button type="submit" size="lg" disabled={pending}>
              {pending ? (
                <>
                  <Loader2 className="size-4 animate-spin" /> Saving
                </>
              ) : (
                <>
                  Save changes <Arrow />
                </>
              )}
            </Button>
            <p className="mt-3 text-[0.82rem] text-ink-500">
              Changes appear on your public page straight away.
            </p>
          </div>
        </div>
      </form>
    </div>
  );
}
