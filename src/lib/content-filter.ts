/**
 * The chat content filter.
 *
 * One pure function, `screenMessage`, decides whether a message is delivered or
 * soft-blocked. It has no imports, no `server-only` and no database access, so
 * the composer can run it in the browser for an instant warning and the write
 * path can run it again on the server, where the answer actually counts. The
 * browser copy is a courtesy; the server copy is the rule.
 *
 * What "soft-blocked" means is defined in the write path, not here: the row is
 * still written with `blocked = true` and these labels in `filter_matches`, the
 * recipient never sees it, no email is sent, no unread badge moves and
 * `last_message_at` does not change. This module only answers "is there contact
 * information in this text".
 *
 * ── The tradeoff, stated plainly ─────────────────────────────────────────────
 *
 * This filter is deliberately tuned to under-block rather than over-block.
 *
 * The people on both ends are a schoolchild and their tutor talking about
 * homework. A false positive tells a fourteen year old that the sentence they
 * just wrote about page 45 of their textbook looks like they were trying to
 * break a safety rule, and the next thing they do is stop typing. A false
 * negative lets one phone number through to a conversation an admin can read in
 * full, where a report control sits on every message and every match is already
 * logged. The second failure is recoverable and the first one is not, so where
 * the two are in tension this file chooses the second.
 *
 * That choice is why the rules below refuse several obvious tightenings:
 *
 *  - a phone number needs at least seven digits AND one run of three or more
 *    consecutive digits, so "1 2 3 4 5 6 7" typed out in a counting exercise is
 *    not a phone number and neither is "3.1 3.2 3.3 3.4 3.5";
 *  - a bare domain needs a lowercase TLD from a fixed list, so the missing
 *    space in "Sure.It works" is not a website;
 *  - "zoom" and "meet" are ordinary English and are only matched with a second
 *    word beside them, because "zoom in on the diagram" and "let us meet on
 *    Tuesday" are exactly what this chat is for;
 *  - a bare "@name" is not matched at all. Addressing somebody by name is not a
 *    contact route, and "@" only counts when a domain follows it.
 *
 * ── Known gaps, on purpose ───────────────────────────────────────────────────
 *
 * Numbers spelled as words ("zero seven seven one..."), single digits spaced
 * one per line, letters substituted for digits ("O7 7l 234..."), and an image
 * of a business card all pass. Closing them costs more false positives than the
 * gap is worth: an adult determined to move a child off the platform will get a
 * number through eventually, and the defence that actually matters is that the
 * whole conversation is readable by an admin and reportable by the child.
 *
 * ── Worked examples ──────────────────────────────────────────────────────────
 *
 * Blocked                                     | Label
 * --------------------------------------------|--------------------
 * "call me on 077 123 4567"                    | phone_number
 * "0771234567"                                 | phone_number
 * "+64 21 123 4567" / "(09) 123 4567"          | phone_number
 * "+61 412 345 678"                            | phone_number
 * "sam.perera@gmail.com"                       | email_address
 * "sam dot perera (at) gmail (dot) com"        | email_address
 * "https://example.com/room/12"                | web_link
 * "just go to gmail.com"                       | bare_domain
 * "whats app me" / "WhatsApp" / "wa.me/9477"   | whatsapp
 * "my telegram is open" / "t.me/sam"           | telegram
 * "discord.gg/abcd" / "on Discord"             | discord
 * "add me on Skype"                            | skype
 * "I will send a zoom link" / "zoom.us/j/123"  | zoom
 * "message me on Viber"                        | off_platform_app
 *
 * Deliberately NOT blocked
 * ------------------------------------------------------------------
 * "let us start at 3.30 and finish by 4.45"
 * "read page 45, then exercises 3.1 to 3.5"
 * "chapter 12, questions 1 to 20"
 * "the exam is on 2026-08-30" / "30.08.2026"
 * "she sat NCEA between 2024-2026"
 * "that package is LKR 25000, or 12000.50 with the discount"
 * "pi to eight places is 3.14159265"
 * "zoom in on the diagram in figure 2"
 * "we can meet on Tuesday" / "google meeting times that suit you"
 * "here's the meet.google.com link for our 3pm" / "see you on the Meet link"
 * "ISBN 9780140449136 is the edition I use"
 *
 * Google Meet is the platform's own scheduling mechanism (S12, BUILD-
 * PLAYBOOK-V2.md section 6.4): every real lesson's Meet link comes from a
 * Calendar invite both sides already hold, so a Meet reference in chat is
 * ordinary scheduling chatter, not an off-platform-contact attempt, and this
 * filter no longer treats it as one.
 */

/* ────────────────────────────────────────────────────────────────────────────
   The public shape
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * What went into `messages.filter_matches`.
 *
 * Stored as plain strings in a jsonb column, so a label that is later renamed
 * leaves old rows readable rather than breaking them. `filterMatchLabel()`
 * below is what turns one into words for a screen, and it answers for an
 * unknown string too.
 */
export type FilterMatchLabel =
  | "phone_number"
  | "email_address"
  | "web_link"
  | "bare_domain"
  | "whatsapp"
  | "telegram"
  | "discord"
  | "skype"
  | "zoom"
  | "off_platform_app";

export type ContentFilterResult = {
  /** True when at least one rule matched. The write path stores, never delivers. */
  blocked: boolean;
  /**
   * Every label that matched, in a stable order and never repeated. Goes
   * straight into `messages.filter_matches`, which is typed `string[]`.
   */
  matches: FilterMatchLabel[];
};

/**
 * What the sender is told when their own message is held back.
 *
 * Friendly on purpose, and it never says "blocked" or "violation": the reader
 * is usually a child who has done nothing wrong beyond trying to be helpful.
 * No em dashes, matching the rest of the site copy.
 */
export const BLOCKED_MESSAGE_NOTICE =
  "Contact details and links to other apps stay on Lemon Learning, so this message was not sent. Everything about the lesson, including the join link, is here in the chat and on your bookings page.";

/** The same thing in one line, for a list row or a pill tooltip. */
export const BLOCKED_MESSAGE_SHORT = "Held back: contact details stay on the platform.";

/** The longest message the composer accepts, and the server cap on the column. */
export const MAX_MESSAGE_LENGTH = 4_000;

/**
 * How much of a body is scanned.
 *
 * The composer caps a message well below this. The cap exists so that a request
 * that got past the composer cannot hand the scanner a megabyte of text.
 */
export const MAX_SCAN_LENGTH = 10_000;

/* ────────────────────────────────────────────────────────────────────────────
   Rule 1: phone numbers

   Written the way people actually write them: spaces, dashes, dots, brackets,
   a +country code, and the Sri Lankan 07x form with no separators at all. The
   candidate scan is deliberately loose and the decision is made afterwards by
   counting, because a regex tight enough to mean "phone number" and loose
   enough to catch every layout is a regex nobody can read or safely edit.
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Any run of digits held together by the separators a phone number uses.
 *
 * Commas are NOT separators, which is what stops "LKR 1,250,000" from reading
 * as a thirteen digit number. Slashes are not separators either, which is what
 * stops "30/08/2026" from forming a run at all.
 */
const PHONE_CANDIDATE = /\+?\d[\d\s().-]{5,22}\d/g;

/** yyyy-mm-dd and dd-mm-yyyy, in either dot, dash or slash form. */
const DATE_LIKE = [
  /^\s*\d{4}[-./]\d{1,2}[-./]\d{1,2}\s*$/,
  /^\s*\d{1,2}[-./]\d{1,2}[-./]\d{2,4}\s*$/,
];

/** "2024-2026". Eight digits, and a school year range is common in this chat. */
const YEAR_RANGE = /^\s*(?:19|20)\d{2}\s*[-–]\s*(?:19|20)\d{2}\s*$/;

/**
 * A number written with a decimal point, e.g. "12000.50" or "3.14159265".
 *
 * Any number of decimal places, not one or two. Capping it at two meant a money
 * amount was recognised and a maths answer was not: "3.14159265" is nine digits
 * with "141" inside it, so it survived every other test and a tutor sending pi
 * to eight places was told their message looked like a phone number and it was
 * never delivered. No phone number anywhere takes the shape "digits, one point,
 * digits", so widening this lets no real one through.
 */
const DECIMAL_AMOUNT = /^\s*\d+\.\d+\s*$/;

/**
 * Text immediately before a digit run that makes it something other than a
 * phone number. Read from the tail of what came before the match, so it costs
 * nothing when there is no match.
 */
const NUMERIC_CONTEXT = /(?:rs\.?|lkr|nzd|aud|usd|nz\$|a\$|us\$|[$£€]|isbn|invoice|ref)\s*$/i;

/** How many digits a phone number has, at the extremes, worldwide. */
const MIN_PHONE_DIGITS = 7;
const MAX_PHONE_DIGITS = 15;

function looksLikePhone(raw: string): boolean {
  /* `lastIndex` on a /g regex is state, so the pattern is rebuilt per call
     rather than shared. A module-level /g regex reused across calls is the
     classic source of "it matched last time and not this time". */
  const scanner = new RegExp(PHONE_CANDIDATE.source, "g");

  let match: RegExpExecArray | null;
  while ((match = scanner.exec(raw)) !== null) {
    const candidate = match[0];
    const digits = candidate.replace(/\D/g, "");

    /* Too short to be a number anybody could ring, or too long to be one at
       all. Seven is what rules out "page 45", "3.30", "chapter 12" and every
       price under a million without a single special case. */
    if (digits.length < MIN_PHONE_DIGITS || digits.length > MAX_PHONE_DIGITS) continue;

    /* Every real phone number has at least one group of three digits together.
       A list of single digits does not, which is how "1 2 3 4 5 6 7" and
       "3.1 3.2 3.3 3.4 3.5" stay out of trouble. */
    if (!/\d{3}/.test(candidate)) continue;

    if (DATE_LIKE.some((pattern) => pattern.test(candidate))) continue;
    if (YEAR_RANGE.test(candidate)) continue;
    if (DECIMAL_AMOUNT.test(candidate)) continue;

    /* A price or an ISBN, told apart by what was written in front of it. */
    const before = raw.slice(Math.max(0, match.index - 10), match.index);
    if (NUMERIC_CONTEXT.test(before)) continue;

    return true;
  }

  return false;
}

/* ────────────────────────────────────────────────────────────────────────────
   Rule 2: email addresses
   ──────────────────────────────────────────────────────────────────────────── */

const EMAIL_PATTERNS = [
  /* The ordinary form. */
  /[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})*\.[a-z]{2,24}/i,
  /* "sam (at) gmail (dot) com", in round, square or curly brackets, and with
     or without the bracketed "dot". The bracket is what makes this safe: a
     bare " at " would match "meet me at school" all day long. */
  /[a-z0-9._%+-]{1,64}\s*[([{]\s*at\s*[)\]}]\s*[a-z0-9-]{1,63}(?:\s*(?:\.|[([{]\s*dot\s*[)\]}])\s*[a-z0-9-]{1,63})+/i,
];

/* ────────────────────────────────────────────────────────────────────────────
   Rule 3: links and bare domains
   ──────────────────────────────────────────────────────────────────────────── */

const LINK_PATTERNS = [/\bhttps?:\/\/\S+/i, /\bwww\.[a-z0-9-]{1,63}\.[a-z]{2,24}/i];

/**
 * The top level domains a bare "gmail.com" is recognised by.
 *
 * A fixed list, not `[a-z]{2,}`, and the English-word country codes are missing
 * on purpose: `.it`, `.in`, `.is`, `.at`, `.be`, `.us`, `.so`, `.to`, `.no`,
 * `.my` and `.id` would each turn a missing space after a full stop into a
 * website. "Sure.It works" is a typo, not a link.
 */
const TLDS = [
  "com", "net", "org", "io", "co", "me", "gg", "live", "app", "link", "xyz",
  "info", "biz", "site", "online", "store", "shop", "club", "edu", "gov", "tv",
  "cc", "tk", "ml", "ga", "cf", "uk", "nz", "au", "lk", "ru", "cn", "jp", "kr",
  "sg", "ae", "za", "pk", "bd", "np", "ca", "de", "fr", "es", "nl", "pl", "br",
  "ch", "dk", "fi", "se", "ie", "il", "hk", "tw", "th", "vn", "eu", "ph",
];

/**
 * A bare domain: a label, a dot, and a known TLD.
 *
 * The TLD group is matched case sensitively (no `i` flag) while the label is
 * not, so "Gmail.com" is a domain and "Sure.It" is not. The leading group is a
 * plain character class rather than a lookbehind because the TypeScript target
 * is ES2017 and lookbehind is ES2018.
 */
const BARE_DOMAIN = new RegExp(
  `(^|[^\\w@./-])([A-Za-z][A-Za-z0-9-]{0,62})\\.(?:${TLDS.join("|")})(?![A-Za-z0-9-])`,
);

/* ────────────────────────────────────────────────────────────────────────────
   Rule 4: off-platform apps

   Two passes, and which pass a keyword belongs to is the whole design.

   The SQUASHED pass strips every non-alphanumeric character from the message,
   so "whats app", "what's app", "w-h-a-t-s-a-p-p" and "TeleGram" all collapse
   onto one spelling. That is right for app names nobody says by accident.

   The RAW pass keeps word boundaries and needs a second word beside the first.
   That is right for "zoom" and "meet", which are ordinary English: squashing
   "google meeting times" would produce "googlemeeting", which contains
   "googlemeet", and a teacher offering to find a time would be told off.
   ──────────────────────────────────────────────────────────────────────────── */

type SquashRule = { label: FilterMatchLabel; needles: string[] };

/**
 * App names, matched after every space and punctuation mark is stripped.
 *
 * Only whole app names belong here, never their short link domains. "t.me" and
 * "wa.me" squash to "tme" and "wame", and "tme" is a substring of "let me",
 * which would block half the messages on the site. Those live in RAW_RULES
 * below, where the dot survives.
 */
const SQUASHED_RULES: SquashRule[] = [
  { label: "whatsapp", needles: ["whatsapp", "whatzapp"] },
  { label: "telegram", needles: ["telegram"] },
  { label: "discord", needles: ["discord"] },
  { label: "skype", needles: ["skype"] },
  /* Same risk, not named in the brief, so they share one honest label rather
     than pretending to a precision the list does not have. "signal" and "imo"
     are left out: both are ordinary words and the false positives are certain. */
  {
    label: "off_platform_app",
    needles: ["viber", "snapchat", "instagram", "facebookmessenger", "messengerapp", "kakaotalk", "wechat", "botim"],
  },
];

type RawRule = { label: FilterMatchLabel; patterns: RegExp[] };

/**
 * The rules that need the original spacing and punctuation.
 *
 * Short link domains, and the two words that are also ordinary English. "zoom
 * in", "zoom out" and "zoom into the graph" are what this chat is for, and so
 * is "we can meet on Tuesday", so neither word is ever enough on its own.
 */
const RAW_RULES: RawRule[] = [
  { label: "whatsapp", patterns: [/\bwa\.me\b/i, /\bchat\.whatsapp\.com\b/i] },
  { label: "telegram", patterns: [/\bt\.me\b/i, /\btelegram\.me\b/i] },
  { label: "discord", patterns: [/\bdiscord\.gg\b/i] },
  { label: "skype", patterns: [/\bjoin\.skype\.com\b/i, /\blive:[a-z0-9._-]{4,}/i] },
  {
    label: "zoom",
    patterns: [
      /\bzoom\.us\b/i,
      /\bzoom\s*(?:link|call|meeting|meet|invite|room|id|session|details)\b/i,
      /\b(?:on|via|over|through|join|use|using|start|do)\s+zoom\b/i,
    ],
  },
];

/* ────────────────────────────────────────────────────────────────────────────
   The one exported check
   ──────────────────────────────────────────────────────────────────────────── */

/** Everything that is not a letter or a digit, for the squashed pass. */
function squash(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/**
 * Screens one message body.
 *
 * Pure, synchronous, and safe to call on untrusted input of any length: every
 * pattern is anchored on characters rather than on nested quantifiers, so there
 * is no catastrophic backtracking to trigger. The body is capped before
 * scanning anyway, since the composer caps it too.
 *
 * Returns `{ blocked: false, matches: [] }` for anything empty.
 */
export function screenMessage(body: string): ContentFilterResult {
  const matches: FilterMatchLabel[] = [];

  const raw = (body ?? "").slice(0, MAX_SCAN_LENGTH);
  if (!raw.trim()) return { blocked: false, matches };

  const squashed = squash(raw);

  const add = (label: FilterMatchLabel) => {
    if (!matches.includes(label)) matches.push(label);
  };

  if (looksLikePhone(raw)) add("phone_number");
  if (EMAIL_PATTERNS.some((pattern) => pattern.test(raw))) add("email_address");
  if (LINK_PATTERNS.some((pattern) => pattern.test(raw))) add("web_link");
  if (BARE_DOMAIN.test(raw)) add("bare_domain");

  for (const rule of SQUASHED_RULES) {
    if (rule.needles.some((needle) => squashed.includes(needle))) add(rule.label);
  }

  for (const rule of RAW_RULES) {
    if (rule.patterns.some((pattern) => pattern.test(raw))) add(rule.label);
  }

  return { blocked: matches.length > 0, matches };
}

/**
 * A stored label in words, for the sender's warning and the admin viewer.
 *
 * Takes a plain string rather than the union, because it reads rows written by
 * an older version of this file and an unrecognised label must render as
 * something rather than crash a page.
 */
export function filterMatchLabel(label: string): string {
  switch (label) {
    case "phone_number":
      return "a phone number";
    case "email_address":
      return "an email address";
    case "web_link":
      return "a web link";
    case "bare_domain":
      return "a website address";
    case "whatsapp":
      return "WhatsApp";
    case "telegram":
      return "Telegram";
    case "discord":
      return "Discord";
    case "skype":
      return "Skype";
    case "zoom":
      return "Zoom";
    case "off_platform_app":
      return "another messaging app";
    default:
      return "contact details";
  }
}

/**
 * The matched labels as one readable clause, e.g. "a phone number and Zoom".
 *
 * Used by the sender's warning so the notice can say what was spotted without
 * three surfaces each writing their own list joiner.
 */
export function describeMatches(labels: readonly string[]): string {
  const words = labels.map(filterMatchLabel);
  if (words.length === 0) return "contact details";
  if (words.length === 1) return words[0];
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}
