/**
 * Seeds the six mock teachers the marketplace launches with.
 *
 * Run with `npm run seed:mock`.
 *
 * This is a plain Node script, not a Next route, so it cannot import anything
 * marked "server-only": that rules out @/lib/db, @/lib/teacher-queries and
 * @/lib/storage. It opens its own postgres connection instead and closes it
 * again at the end.
 *
 * The profiles are written with `isMock` set, which is the flag /admin reads
 * to decide a teacher may be deleted. Nothing here has a password row in
 * `account`, so none of these six can be signed in as. That is deliberate:
 * they are shop-window content, not accounts.
 *
 * Re-running is safe. Everything the previous run created is removed first,
 * matched two ways so a profile an admin has already deleted from /admin does
 * not leave an orphaned `user` row behind to collide on its unique email.
 */

import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

import { randomBytes } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import { eq, inArray, like } from "drizzle-orm";
import postgres from "postgres";
import * as schema from "../src/lib/db/schema";
import { slugify } from "../src/lib/teachers";

const { teacherApplicationEvents, teacherProfiles, user } = schema;

/** Every seeded address shares this shape, which is also how they are found again. */
const MOCK_EMAIL_DOMAIN = "lemonlearning.example";
const MOCK_EMAIL_PATTERN = `mock.%@${MOCK_EMAIL_DOMAIN}`;

/* ────────────────────────────────────────────────────────────────────────────
   The data
   ──────────────────────────────────────────────────────────────────────────── */

type SeedTeacher = {
  name: string;
  slug: string;
  headline: string;
  bio: string;
  subjects: string[];
  curricula: string[];
  languages: string[];
  country: "NZ" | "AU" | "LK";
  region: "nz" | "au" | "lk";
  timezone: string;
  dateOfBirth: string;
  /** How many days ago the application was approved. */
  approvedDaysAgo: number;
};

const TEACHERS: SeedTeacher[] = [
  {
    name: "Claire Donnelly",
    slug: "claire-donnelly",
    headline: "NCEA Accounting and Economics, Levels 1 to 3",
    bio: [
      "I have taught Accounting and Economics in Auckland secondary schools for eleven years, the last six as a head of department. Most students come to me somewhere between Level 1 and Level 3, usually because the internals went fine and the externals did not, and we work backwards from the exam paper until the marking schedule stops being a mystery.",
      "Lessons are quiet and practical. We work through past papers, I show you what an Excellence answer looks like sitting next to a Merit one, and you leave with something specific to do before the next session. I am happy to talk a plan through with parents, and I will say so honestly if I think your child needs less tutoring rather than more.",
    ].join("\n\n"),
    subjects: ["Accounting", "Economics", "Commerce"],
    curricula: ["NCEA", "Cambridge"],
    languages: ["English"],
    country: "NZ",
    region: "nz",
    timezone: "Pacific/Auckland",
    dateOfBirth: "1984-03-19",
    approvedDaysAgo: 47,
  },
  {
    name: "Hemi Tait",
    slug: "hemi-tait",
    headline: "Business Studies and Commerce for NCEA, plus Cambridge IGCSE",
    bio: [
      "Before teaching I spent nine years in commercial roles at a Wellington logistics firm, which is where most of my examples still come from. I moved into the classroom in 2016 and now teach Business Studies and Commerce, mainly at Levels 1 and 2, with a smaller Cambridge IGCSE group each year.",
      "Students tell me the theory sticks once it has a real company attached to it, so that is how I teach it. We start from a business you already know, pull it apart, and only then put the exam language back on top. If you are sitting an external in a few weeks, say so when you book and we will spend the time on structure and timing instead.",
    ].join("\n\n"),
    subjects: ["Business Studies", "Commerce", "Economics"],
    curricula: ["NCEA", "Cambridge"],
    languages: ["English"],
    country: "NZ",
    region: "nz",
    timezone: "Pacific/Auckland",
    dateOfBirth: "1987-11-02",
    approvedDaysAgo: 33,
  },
  {
    name: "Daniel Kwok",
    slug: "daniel-kwok",
    headline: "HSC Economics and Business Studies, aimed at Band 6",
    bio: [
      "I sat the HSC in Sydney, went on to an economics degree at UNSW, and have tutored Year 11 and 12 students in the same two subjects ever since. I have marked practice papers for a large tutoring centre, so I spend most of my time on the gap between an answer that is correct and an answer that scores.",
      "I teach in English and Mandarin, and about half my students use both inside one lesson, which is fine by me. Expect a short diagnostic in the first session, a shared set of notes we build up across the term, and honest feedback on essays. I do not hand out model answers to memorise, because markers can tell.",
    ].join("\n\n"),
    subjects: ["Economics", "Business Studies", "Statistics"],
    curricula: ["HSC", "IB"],
    languages: ["English", "Mandarin"],
    country: "AU",
    region: "au",
    timezone: "Australia/Sydney",
    dateOfBirth: "1993-06-27",
    approvedDaysAgo: 61,
  },
  {
    name: "Georgia Fielder",
    slug: "georgia-fielder",
    headline: "VCE and QCE Accounting, from the general journal to the final exam",
    bio: [
      "I am a CPA who spent seven years in audit at a mid-tier firm in Melbourne before deciding I liked explaining the work more than doing it. I now teach VCE Accounting full time, with a handful of Queensland students sitting QCE, and I still keep a few bookkeeping clients so the examples stay current.",
      "Accounting rewards students who are tidy and quietly punishes those who are not, so we start with layout and working discipline before anything else. If you are behind, we go back to the general journal and rebuild from there, however far back that turns out to be. Parents get a short written note after every third lesson, so nobody is left guessing about progress.",
    ].join("\n\n"),
    subjects: ["Accounting", "Financial Accounting", "Business Studies"],
    curricula: ["VCE", "QCE"],
    languages: ["English"],
    country: "AU",
    region: "au",
    timezone: "Australia/Melbourne",
    dateOfBirth: "1989-09-14",
    approvedDaysAgo: 19,
  },
  {
    name: "Nadeesha Perera",
    slug: "nadeesha-perera",
    headline: "A/L and O/L Accounting and Business Studies, taught from Colombo",
    bio: [
      "I have taught the local A/L Accounting syllabus and O/L Business and Accounting Studies since 2014. My students are mostly from Colombo and Gampaha, though since moving online I have a steady group of Sri Lankan families in Melbourne and Dubai who wanted the local syllabus rather than a substitute for it.",
      "I teach in Sinhala and English, and most students end up mixing the two once we are into the theory. Every lesson finishes with a short set of questions, marked before the next one, because past paper practice is the part students skip and the part that decides the grade. When the model papers come out I rework the plan around them.",
    ].join("\n\n"),
    subjects: ["Accounting", "Business Studies", "Commerce"],
    curricula: ["A/L", "O/L", "Cambridge"],
    languages: ["English", "Sinhala"],
    country: "LK",
    region: "lk",
    timezone: "Asia/Colombo",
    dateOfBirth: "1990-01-23",
    approvedDaysAgo: 74,
  },
  {
    name: "Thivakar Sivanathan",
    slug: "thivakar-sivanathan",
    headline: "A/L Economics, and management accounting for CIMA students",
    bio: [
      "I read economics at the University of Peradeniya and finished my CIMA qualification while working in a manufacturing finance team in Colombo. These days I split the week between A/L Economics students and adults sitting the CIMA operational papers, and the two feed each other more than you would expect.",
      "I teach in Tamil and English. My A/L students get a lot of diagram work, because the graph is usually where the marks are hiding, and my CIMA students get a lot of timed practice under exam conditions. I am direct about what is not working yet, but I will not let anyone leave a session more confused than they arrived.",
    ].join("\n\n"),
    subjects: ["Economics", "Management Accounting", "Corporate Finance"],
    curricula: ["A/L", "Cambridge", "IB"],
    languages: ["English", "Tamil"],
    country: "LK",
    region: "lk",
    timezone: "Asia/Colombo",
    dateOfBirth: "1986-07-08",
    approvedDaysAgo: 12,
  },
];

/* ────────────────────────────────────────────────────────────────────────────
   Helpers
   ──────────────────────────────────────────────────────────────────────────── */

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

/**
 * A 32-character alphanumeric id, the shape Better Auth mints for itself.
 *
 * `user.id` is a text column rather than a uuid precisely because Better Auth
 * owns that table, so a seeded row has to look like one of theirs.
 */
function betterAuthId() {
  const bytes = randomBytes(32);
  let id = "";
  for (const byte of bytes) id += ID_ALPHABET[byte % ID_ALPHABET.length];
  return id;
}

function daysAgo(days: number) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

/* ────────────────────────────────────────────────────────────────────────────
   Run
   ──────────────────────────────────────────────────────────────────────────── */

const connectionString =
  process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/lemon";

const sql = postgres(connectionString, { max: 1 });
const db = drizzle(sql, { schema });

async function main() {
  /* Clear the previous run before writing anything, so this is safe to run
     over and over. Two passes, because they catch different leftovers:

       1. by the isMock flag, which is the real definition of seeded content
       2. by the reserved email pattern, which catches a `user` row whose
          profile an admin already deleted from /admin

     Deleting the `user` row is enough on its own. teacher_profiles cascades
     from user, and teacher_application_events cascades from the profile, so
     one delete takes the whole tree with it. */
  const existing = await db
    .select({ userId: teacherProfiles.userId, id: teacherProfiles.id })
    .from(teacherProfiles)
    .where(eq(teacherProfiles.isMock, true));

  if (existing.length > 0) {
    await db.delete(user).where(
      inArray(
        user.id,
        existing.map((row) => row.userId),
      ),
    );
  }

  const orphans = await db
    .delete(user)
    .where(like(user.email, MOCK_EMAIL_PATTERN))
    .returning({ id: user.id });

  /* Belt and braces: a mock profile whose user row somehow survived both
     passes would otherwise collide on the unique slug. */
  await db.delete(teacherProfiles).where(eq(teacherProfiles.isMock, true));

  for (const teacher of TEACHERS) {
    const userId = betterAuthId();
    const approvedAt = daysAgo(teacher.approvedDaysAgo);
    const submittedAt = daysAgo(teacher.approvedDaysAgo + 6);

    await db.insert(user).values({
      id: userId,
      name: teacher.name,
      email: `mock.${teacher.slug}@${MOCK_EMAIL_DOMAIN}`,
      emailVerified: false,
      dateOfBirth: teacher.dateOfBirth,
      region: teacher.region,
      timezone: teacher.timezone,
      isStudent: true,
      isTeacher: true,
      isAdmin: false,
      status: "active",
      consentStatus: "approved",
    });

    const [profile] = await db
      .insert(teacherProfiles)
      .values({
        userId,
        slug: slugify(teacher.slug),
        displayName: teacher.name,
        headline: teacher.headline,
        bio: teacher.bio,
        subjects: teacher.subjects,
        curricula: teacher.curricula,
        languages: teacher.languages,
        country: teacher.country,
        timezone: teacher.timezone,
        status: "approved",
        isLive: true,
        isMock: true,
        agreementAcceptedAt: submittedAt,
        childSafetyDeclaredAt: submittedAt,
        draftStep: 5,
        submittedAt,
        /* Deliberately NOT set. verifiedAt is what renders the "Verified"
           badge, and nobody has read a document for these people, because
           they have none. Publishing an invented person under a badge that
           says we checked their identity and police record would be a false
           child-safety claim on the one page a parent reads before choosing
           who is alone with their child. */
        verifiedAt: null,
      })
      .returning({ id: teacherProfiles.id });

    if (!profile) throw new Error(`Could not create the profile for ${teacher.name}.`);

    /* The paper trail /admin renders as a timeline. Seeded teachers were not
       approved by a real admin, so actorId stays null and the note says so. */
    await db.insert(teacherApplicationEvents).values({
      teacherProfileId: profile.id,
      fromStatus: "under_review",
      toStatus: "approved",
      note: "Approved as seeded launch content. This profile was created by the mock seed, not by a real application.",
      actorId: null,
      createdAt: approvedAt,
    });
  }

  const removed = existing.length + orphans.length;
  console.log(
    removed > 0
      ? `Removed ${removed} mock ${removed === 1 ? "teacher" : "teachers"} from a previous run.`
      : "No mock teachers were left over from a previous run.",
  );
  console.log(`Seeded ${TEACHERS.length} teachers (NZ 2, AU 2, LK 2).`);
  console.log(
    "They are approved, live and flagged as mock, so /admin can delete them. S12: no gigs are seeded any more (the gigs table is dropped) - an admin assigns each one's teachable subjects from /admin/teachers/[id] instead.",
  );
  console.log(`Browse them at /teachers, for example /teachers/${TEACHERS[0]?.slug ?? ""}.`);
}

/* Wrapped in a function rather than run with a top-level await, because the
   package has no `"type": "module"` and tsx therefore compiles this to CJS,
   where a top-level await is a build error. Setting `process.exitCode` rather
   than calling `process.exit()` lets the connection close cleanly first. */
async function run() {
  try {
    await main();
  } catch (error) {
    console.error("The seed did not finish.");
    console.error(error instanceof Error ? error.message : error);
    console.error(
      `Check that Postgres is running (docker compose up -d) and that the migrations have been applied (npm run db:migrate). Connecting to: ${connectionString.replace(/:\/\/[^@]*@/, "://***@")}`,
    );
    process.exitCode = 1;
  } finally {
    await sql.end();
  }
}

void run();
