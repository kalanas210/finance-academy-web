import Link from "next/link";
import { Field, Select, TextInput } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";

/**
 * The browse filters.
 *
 * A plain GET form, with no client component and no router push behind it.
 * The page is server rendered from `searchParams`, so submitting the form is
 * a normal navigation: it works with JavaScript switched off, the result is a
 * URL a student can send to a parent, and the back button does the obvious
 * thing. Nothing here needs state, so nothing here is a client component.
 */

export type Facets = {
  subjects: string[];
  curricula: string[];
  languages: string[];
};

export type ActiveFilters = {
  subject?: string;
  curriculum?: string;
  language?: string;
  q?: string;
};

export function TeacherFilters({
  facets,
  active,
}: {
  facets: Facets;
  active: ActiveFilters;
}) {
  const hasFilters = Boolean(active.subject || active.curriculum || active.language || active.q);

  return (
    <form
      method="get"
      action="/teachers"
      role="search"
      aria-label="Filter teachers"
      className="rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Subject" htmlFor="subject">
          <Select id="subject" name="subject" defaultValue={active.subject ?? ""}>
            <option value="">Any subject</option>
            {facets.subjects.map((subject) => (
              <option key={subject} value={subject}>
                {subject}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Curriculum" htmlFor="curriculum">
          <Select id="curriculum" name="curriculum" defaultValue={active.curriculum ?? ""}>
            <option value="">Any curriculum</option>
            {facets.curricula.map((curriculum) => (
              <option key={curriculum} value={curriculum}>
                {curriculum}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Language" htmlFor="language">
          <Select id="language" name="language" defaultValue={active.language ?? ""}>
            <option value="">Any language</option>
            {facets.languages.map((language) => (
              <option key={language} value={language}>
                {language}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Keyword" htmlFor="q" hint="Try a name, a subject or a topic.">
          <TextInput
            id="q"
            name="q"
            type="search"
            placeholder="Accounting, exam technique, Perera"
            defaultValue={active.q ?? ""}
          />
        </Field>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
        <Button type="submit" size="sm">
          Apply filters
        </Button>
        {hasFilters ? (
          <Link
            href="/teachers"
            className="text-[0.875rem] font-semibold text-ink-500 transition-colors hover:text-brand-700"
          >
            Clear filters
          </Link>
        ) : null}
      </div>
    </form>
  );
}
