"use client";

import { useActionState, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Check,
  CircleAlert,
  CircleCheck,
  Loader2,
  Send,
  ShieldCheck,
} from "lucide-react";
import { Field, Select, TextArea, TextInput } from "@/components/booking/fields";
import { Arrow, Button } from "@/components/ui/button";
import { Notice, Panel, Row, Rows } from "@/components/ui/panel";
import { DocumentUpload } from "@/components/teachers/document-upload";
import {
  saveApplicationAction,
  submitApplicationAction,
  type ActionState,
} from "@/lib/teacher-actions";
import {
  countryLabel,
  CURRICULA,
  documentSpec,
  LANGUAGES,
  safetyRequirement,
  SUBJECTS,
  TEACHER_COUNTRIES,
  UNIVERSAL_DOCUMENTS,
  type MissingDocuments,
} from "@/lib/teachers";
import { cn } from "@/lib/utils";
import type { TeacherDocument } from "@/lib/db/schema";
import type { ApplicationProfile } from "@/lib/teacher-queries";

/**
 * The teacher application, in four steps.
 *
 * Everything the applicant types lives in React state rather than in the DOM,
 * for two reasons. The country decides which safety document step three asks
 * for, so it has to be readable the moment it changes. And steps one and two
 * share a single form: the save action reads the whole form every time, so a
 * form holding only half the answers would quietly blank the other half.
 * Only one step is ever on screen, but the fields for both are always mounted.
 */

const STEP_LABELS = ["About you", "What you teach", "Documents", "Review"] as const;
const LAST_STEP = STEP_LABELS.length - 1;

const EMPTY: ActionState = {};

type Props = {
  /* Deliberately NOT the whole teacher_profiles row. The reviewers' private
     `adminNotes` column lives on that row, and everything a client component
     receives is serialised into the page's own payload where the applicant
     can read it. `profileForUser` is the narrowed read. */
  profile: ApplicationProfile;
  documents: TeacherDocument[];
  missing: MissingDocuments;
};

export function ApplicationWizard({ profile, documents, missing }: Props) {
  const [step, setStep] = useState(() =>
    Math.min(Math.max(profile.draftStep, 0), LAST_STEP),
  );

  const [displayName, setDisplayName] = useState(profile.displayName);
  const [country, setCountry] = useState(profile.country ?? "");
  const [timezone, setTimezone] = useState(profile.timezone);
  const [headline, setHeadline] = useState(profile.headline ?? "");
  const [bio, setBio] = useState(profile.bio ?? "");
  const [introVideoUrl, setIntroVideoUrl] = useState(profile.introVideoUrl ?? "");
  const [subjects, setSubjects] = useState<string[]>(profile.subjects);
  const [curricula, setCurricula] = useState<string[]>(profile.curricula);
  const [languages, setLanguages] = useState<string[]>(profile.languages);

  const [agreement, setAgreement] = useState(false);
  const [childSafety, setChildSafety] = useState(false);

  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});

  const [saveState, save, saving] = useActionState(saveApplicationAction, EMPTY);
  const [submitState, submit, submitting] = useActionState(submitApplicationAction, EMPTY);

  const errors = { ...saveState.fieldErrors, ...localErrors };
  const submitErrors = submitState.fieldErrors ?? {};

  const safety = safetyRequirement(country);
  const requiredKinds = [...UNIVERSAL_DOCUMENTS, ...safety.anyOf];
  const missingLabels = [
    ...missing.universal.map((kind) => documentSpec(kind).label),
    ...(missing.safety ? [missing.safety.title] : []),
  ];

  /* The same three rules the save action applies, run before the browser
     posts, so a missing name is caught on the step it belongs to rather than
     after the applicant has already moved on. */
  function checkStep(index: number) {
    const found: Record<string, string> = {};

    if (index === 0) {
      if (!displayName.trim()) found.displayName = "Please give the name students will see.";
      if (!country) found.country = "Please choose where you live.";
    }
    if (index === 1 && introVideoUrl.trim() && !/^https:\/\/\S+$/i.test(introVideoUrl.trim())) {
      found.introVideoUrl = "Please paste a full https:// link, or leave this empty.";
    }
    return found;
  }

  function handleSave(formData: FormData) {
    const found = checkStep(step);
    setLocalErrors(found);
    if (Object.keys(found).length > 0) return;

    save(formData);
    setStep(Math.min(step + 1, LAST_STEP));
  }

  function toggle(current: string[], value: string) {
    return current.includes(value)
      ? current.filter((item) => item !== value)
      : [...current, value];
  }

  const banner = saveState.error ?? submitState.error;

  return (
    <div className="grid gap-8">
      <Stepper current={step} />

      {banner ? (
        <Notice tone="warn" icon={CircleAlert}>
          {banner}
        </Notice>
      ) : null}

      {/* Steps one and two. One form, so every save carries every answer. */}
      <form action={handleSave} className={step > 1 ? "hidden" : "grid gap-6"}>
        <input type="hidden" name="step" value={step + 1} />

        <Panel title="About you" className={step === 0 ? undefined : "hidden"}>
          <div className="grid gap-5">
            <p className="text-[0.9375rem] leading-relaxed text-ink-500">
              This is what a student sees before they book with you. Write it the way you would
              introduce yourself to a parent.
            </p>

            <Field
              label="Name students will see"
              htmlFor="a-display-name"
              required
              error={errors.displayName}
              hint="Your full name, or the name you teach under."
            >
              <TextInput
                id="a-display-name"
                name="displayName"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                error={errors.displayName}
                autoComplete="name"
              />
            </Field>

            <div className="grid gap-5 sm:grid-cols-2">
              <Field
                label="Where you live"
                htmlFor="a-country"
                required
                error={errors.country}
                hint="This decides which safety check we ask you for."
              >
                <Select
                  id="a-country"
                  name="country"
                  value={country}
                  onChange={(event) => setCountry(event.target.value)}
                  error={errors.country}
                >
                  <option value="">Please choose</option>
                  {TEACHER_COUNTRIES.map((option) => (
                    <option key={option.code} value={option.code}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field
                label="Your time zone"
                htmlFor="a-timezone"
                hint="For example Pacific/Auckland, Australia/Sydney or Asia/Colombo."
              >
                <TextInput
                  id="a-timezone"
                  name="timezone"
                  value={timezone}
                  onChange={(event) => setTimezone(event.target.value)}
                  placeholder="Pacific/Auckland"
                />
              </Field>
            </div>

            <Field
              label="One line about your teaching"
              htmlFor="a-headline"
              hint="Short and specific beats clever. Around ten words."
            >
              <TextInput
                id="a-headline"
                name="headline"
                value={headline}
                onChange={(event) => setHeadline(event.target.value)}
                placeholder="NCEA and Cambridge accounting, twelve years in the classroom"
                maxLength={160}
              />
            </Field>

            <Field
              label="About you"
              htmlFor="a-bio"
              hint="What you teach, who you teach, and what a lesson with you is like."
            >
              <TextArea
                id="a-bio"
                name="bio"
                rows={7}
                value={bio}
                onChange={(event) => setBio(event.target.value)}
                maxLength={4000}
              />
            </Field>
          </div>
        </Panel>

        <Panel title="What you teach" className={step === 1 ? undefined : "hidden"}>
          <div className="grid gap-7">
            <p className="text-[0.9375rem] leading-relaxed text-ink-500">
              Students filter on these, so pick everything you can genuinely teach and nothing you
              cannot.
            </p>

            <ChipGroup
              legend="Subjects"
              name="subjects"
              options={SUBJECTS}
              selected={subjects}
              onToggle={(value) => setSubjects((current) => toggle(current, value))}
              note={
                subjects.length === 0
                  ? "Choose at least one. You will need one of these before you can send the application."
                  : undefined
              }
            />

            <ChipGroup
              legend="Curricula"
              name="curricula"
              options={CURRICULA}
              selected={curricula}
              onToggle={(value) => setCurricula((current) => toggle(current, value))}
              hint="The exam systems you have taught to."
            />

            <ChipGroup
              legend="Languages you teach in"
              name="languages"
              options={LANGUAGES}
              selected={languages}
              onToggle={(value) => setLanguages((current) => toggle(current, value))}
            />

            <Field
              label="Introduction video"
              htmlFor="a-intro-video"
              error={errors.introVideoUrl}
              hint="Optional. A YouTube or Vimeo link, if you have one. Students book faster when they have seen you."
            >
              <TextInput
                id="a-intro-video"
                name="introVideoUrl"
                type="url"
                inputMode="url"
                value={introVideoUrl}
                onChange={(event) => setIntroVideoUrl(event.target.value)}
                placeholder="https://youtu.be/..."
                error={errors.introVideoUrl}
              />
            </Field>
          </div>
        </Panel>

        <div className="flex flex-wrap items-center gap-3">
          {step === 1 ? (
            <Button type="button" variant="outline" onClick={() => setStep(0)}>
              <ArrowLeft className="size-4" /> Back
            </Button>
          ) : null}

          <Button type="submit" disabled={saving}>
            {saving ? (
              <>
                <Loader2 className="size-4 animate-spin" /> Saving
              </>
            ) : (
              <>
                Save and continue <Arrow />
              </>
            )}
          </Button>

          {!saving && saveState.ok ? (
            <p className="flex items-center gap-1.5 text-[0.85rem] font-medium text-brand-700">
              <CircleCheck className="size-4" /> {saveState.ok}
            </p>
          ) : null}
        </div>
      </form>

      {/* Step three. Outside the form above, because each document carries its
          own upload and delete controls and forms cannot nest. */}
      <div className={step === 2 ? "grid gap-6" : "hidden"}>
        <Panel title="Documents">
          <div className="grid gap-6">
            <p className="text-[0.9375rem] leading-relaxed text-ink-500">
              You are applying to teach children, so we check who you are and that you are cleared
              to work with them. Only our admin team ever opens these files, they are never shown on
              your public profile, and we hold them so we can answer a parent who asks.
            </p>

            {missingLabels.length > 0 ? (
              <Notice tone="warn" icon={CircleAlert} title="Still to come">
                <ul className="grid gap-1">
                  {missingLabels.map((label) => (
                    <li key={label}>{label}</li>
                  ))}
                </ul>
              </Notice>
            ) : (
              <Notice tone="ok" icon={CircleCheck} title="That is everything we need">
                You can move on to the last step and send it to us.
              </Notice>
            )}

            <div className="grid gap-4">
              {UNIVERSAL_DOCUMENTS.map((kind) => (
                <DocumentUpload
                  key={kind}
                  kind={kind}
                  spec={documentSpec(kind)}
                  existing={documents.find((document) => document.kind === kind)}
                />
              ))}
            </div>

            <div className="rounded-2xl border border-line-strong bg-canvas-2 p-5 sm:p-6">
              <h3 className="flex items-center gap-2 text-[1.0625rem] font-semibold text-ink-900">
                <ShieldCheck className="size-5 shrink-0 text-brand-600" />
                {safety.title}
              </h3>
              <p className="mt-2 max-w-prose text-[0.9rem] leading-relaxed text-ink-700">
                {safety.copy}
              </p>
              {safety.anyOf.length > 1 ? (
                <p className="mt-2 text-[0.85rem] font-medium text-pine-700">
                  Either one of these is enough. You do not need both.
                </p>
              ) : null}

              <div className="mt-5 grid gap-4">
                {safety.anyOf.map((kind) => (
                  <DocumentUpload
                    key={kind}
                    kind={kind}
                    spec={documentSpec(kind)}
                    existing={documents.find((document) => document.kind === kind)}
                  />
                ))}
              </div>
            </div>
          </div>
        </Panel>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" onClick={() => setStep(1)}>
            <ArrowLeft className="size-4" /> Back
          </Button>
          <Button type="button" onClick={() => setStep(3)}>
            Continue to review <Arrow />
          </Button>
        </div>
      </div>

      {/* Step four. */}
      <form action={submit} className={step === 3 ? "grid gap-6" : "hidden"}>
        <Panel title="Check this over">
          <div className="grid gap-6">
            <Rows>
              <Row label="Name students will see" value={displayName || "Not given yet"} />
              <Row label="Where you live" value={countryLabel(country)} />
              <Row label="Time zone" value={timezone} />
              <Row label="One line" value={headline || "Not given"} />
              <Row label="Subjects" value={listOr(subjects, "None chosen yet")} />
              <Row label="Curricula" value={listOr(curricula, "None chosen")} />
              <Row label="Languages" value={listOr(languages, "None chosen")} />
              <Row
                label="Introduction video"
                value={introVideoUrl ? "Added" : "Not added"}
              />
            </Rows>

            {bio ? (
              <div className="rounded-xl border border-line bg-canvas p-5">
                <p className="text-[0.8rem] font-semibold text-ink-700">About you</p>
                <p className="mt-2 whitespace-pre-line text-[0.9375rem] leading-relaxed text-ink-800">
                  {bio}
                </p>
              </div>
            ) : null}

            {submitErrors.profile || submitErrors.subjects ? (
              <Notice tone="warn" icon={CircleAlert} title="Something is still missing">
                {submitErrors.profile ?? submitErrors.subjects}
              </Notice>
            ) : null}

            <div>
              <h3 className="text-[1.0625rem] font-semibold text-ink-900">Your documents</h3>
              <ul className="mt-3 grid gap-2">
                {requiredKinds.map((kind) => {
                  const held = documents.some((document) => document.kind === kind);
                  return (
                    <li
                      key={kind}
                      className="flex items-start gap-2.5 text-[0.9375rem] text-ink-800"
                    >
                      <span
                        className={cn(
                          "mt-[3px] grid size-4 shrink-0 place-items-center rounded-full",
                          held ? "bg-brand-100 text-brand-700" : "bg-canvas-2 text-ink-400",
                        )}
                      >
                        {held ? <Check className="size-2.5" strokeWidth={3.5} /> : null}
                      </span>
                      <span className={held ? undefined : "text-ink-500"}>
                        {documentSpec(kind).label}
                        {held ? "" : ", not yet sent"}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {submitErrors.documents ? (
                <p className="mt-3 text-[0.85rem] font-medium text-ink-800">
                  {submitErrors.documents} Step three is where you add them.
                </p>
              ) : null}
            </div>
          </div>
        </Panel>

        <Panel title="Two things to agree to">
          <div className="grid gap-4">
            <Consent
              id="a-agreement"
              name="agreement"
              checked={agreement}
              onChange={setAgreement}
              error={submitErrors.agreement}
              title="The teacher agreement"
            >
              I accept the Lemon Learning teacher agreement. It covers how lessons are booked and
              paid for, the 20% platform commission taken from each lesson, and that every lesson is
              recorded automatically, kept for 30 days, then deleted.
            </Consent>

            <Consent
              id="a-child-safety"
              name="childSafety"
              checked={childSafety}
              onChange={setChildSafety}
              error={submitErrors.childSafety}
              title="Child safety declaration"
            >
              I declare that I am not disqualified or prohibited from working with children anywhere
              I have lived, that the documents I have sent are mine and are genuine, and that I will
              tell Lemon Learning straight away if any of that ever changes.
            </Consent>
          </div>
        </Panel>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" onClick={() => setStep(2)}>
            <ArrowLeft className="size-4" /> Back
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting ? (
              <>
                <Loader2 className="size-4 animate-spin" /> Sending
              </>
            ) : (
              <>
                Send my application <Send className="size-4" />
              </>
            )}
          </Button>
          {!submitting && submitState.ok ? (
            <p className="flex items-center gap-1.5 text-[0.85rem] font-medium text-brand-700">
              <CircleCheck className="size-4" /> {submitState.ok}
            </p>
          ) : null}
        </div>

        <p className="text-[0.85rem] leading-relaxed text-ink-500">
          Nothing is sent to us until you press the button. After that the application locks while
          we read it, and we will email you either way.
        </p>
      </form>
    </div>
  );
}

/* ── Small pieces, local to the wizard ──────────────────────────────────── */

/** Progress across the four steps. A read-out, not a set of shortcuts. */
function Stepper({ current }: { current: number }) {
  const pct = (current / LAST_STEP) * 100;

  return (
    <div>
      <div className="sm:hidden">
        <div className="flex items-baseline justify-between gap-4">
          <p className="text-[1.0625rem] text-ink-900">{STEP_LABELS[current]}</p>
          <p className="text-[0.8rem] font-semibold text-ink-400">
            Step {current + 1} of {STEP_LABELS.length}
          </p>
        </div>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-line">
          <div
            className="h-full rounded-full bg-[linear-gradient(90deg,var(--color-brand-600),var(--color-accent-400))] transition-all duration-500 ease-[cubic-bezier(.16,1,.3,1)]"
            style={{ width: `${Math.max(pct, 8)}%` }}
          />
        </div>
      </div>

      <ol className="relative hidden items-center justify-between sm:flex">
        <span className="absolute inset-x-0 top-[18px] h-px bg-line" />
        <span
          className="absolute left-0 top-[18px] h-px bg-brand-500 transition-all duration-500 ease-[cubic-bezier(.16,1,.3,1)]"
          style={{ width: `${pct}%` }}
        />
        {STEP_LABELS.map((label, index) => {
          const done = index < current;
          const active = index === current;
          return (
            <li key={label} className="relative flex flex-col items-center gap-2.5">
              <span
                className={cn(
                  "grid size-9 place-items-center rounded-full border-2 bg-white text-[0.8rem] font-bold transition-colors duration-300",
                  done && "border-brand-500 bg-brand-500 text-white",
                  active && "border-pine-800 bg-pine-800 text-white",
                  !done && !active && "border-line text-ink-400",
                )}
                aria-current={active ? "step" : undefined}
              >
                {done ? <Check className="size-4" strokeWidth={3} /> : index + 1}
              </span>
              <span
                className={cn(
                  "whitespace-nowrap text-[0.8rem] font-medium transition-colors",
                  active ? "text-ink-900" : done ? "text-brand-600" : "text-ink-400",
                )}
              >
                {label}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** A multi-select rendered as chips, so a long list stays scannable. */
function ChipGroup({
  legend,
  hint,
  note,
  name,
  options,
  selected,
  onToggle,
}: {
  legend: string;
  hint?: string;
  /** A quiet nudge below the group, for a choice that is not yet made. */
  note?: string;
  name: string;
  options: readonly string[];
  selected: string[];
  onToggle: (value: string) => void;
}) {
  return (
    <fieldset>
      <legend className="text-[0.8rem] font-semibold text-ink-700">{legend}</legend>
      {hint ? <p className="mt-1 text-[0.78rem] text-ink-400">{hint}</p> : null}

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {options.map((option) => {
          const checked = selected.includes(option);
          return (
            <label
              key={option}
              className={cn(
                "flex cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-[0.9rem] transition-colors has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-brand-100",
                checked
                  ? "border-brand-500 bg-brand-50 text-pine-800"
                  : "border-line-strong text-ink-700 hover:border-brand-400",
              )}
            >
              <input
                type="checkbox"
                name={name}
                value={option}
                checked={checked}
                onChange={() => onToggle(option)}
                className="sr-only"
              />
              <span
                className={cn(
                  "grid size-4 shrink-0 place-items-center rounded-[4px] border transition-colors",
                  checked ? "border-brand-500 bg-brand-500 text-white" : "border-line-strong bg-white",
                )}
              >
                {checked ? <Check className="size-2.5" strokeWidth={3.5} /> : null}
              </span>
              {option}
            </label>
          );
        })}
      </div>

      {note ? <p className="mt-2.5 text-[0.78rem] text-ink-500">{note}</p> : null}
    </fieldset>
  );
}

/** One of the two things an applicant has to agree to before we take this. */
function Consent({
  id,
  name,
  title,
  checked,
  onChange,
  error,
  children,
}: {
  id: string;
  name: string;
  title: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className={cn(
          "flex cursor-pointer gap-3.5 rounded-xl border p-5 transition-colors has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-brand-100",
          checked ? "border-brand-500 bg-brand-50" : "border-line-strong bg-canvas hover:border-brand-400",
        )}
      >
        <input
          id={id}
          name={name}
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          className="sr-only"
        />
        <span
          className={cn(
            "mt-0.5 grid size-5 shrink-0 place-items-center rounded-[5px] border transition-colors",
            checked ? "border-brand-500 bg-brand-500 text-white" : "border-line-strong bg-white",
          )}
        >
          {checked ? <Check className="size-3" strokeWidth={3.5} /> : null}
        </span>
        <span>
          <span className="block text-[0.9375rem] font-semibold text-ink-900">{title}</span>
          <span className="mt-1.5 block text-[0.875rem] leading-relaxed text-ink-700">
            {children}
          </span>
        </span>
      </label>
      {error ? <p className="mt-2 text-[0.8rem] font-medium text-ink-800">{error}</p> : null}
    </div>
  );
}

function listOr(values: string[], fallback: string) {
  return values.length > 0 ? values.join(", ") : fallback;
}
