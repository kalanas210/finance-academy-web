import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

/**
 * The database connection.
 *
 * Postgres is optional in the same way PayHere and Google Calendar are: with
 * no DATABASE_URL the site still boots and every marketing page renders. What
 * changes is that persistence becomes a logged no-op, so a fresh clone can be
 * demoed before anyone runs Docker. Call `dbConfigured()` before touching the
 * database, exactly as the API routes call `payhereConfigured()`.
 */

export function dbConfigured() {
  return Boolean(process.env.DATABASE_URL);
}

/** What `docker compose up -d` gives you, and the fallback when nothing is set. */
const LOCAL_URL = "postgres://postgres:postgres@localhost:5432/lemon";

/* Next's dev server re-evaluates modules on every hot reload. Without a global
   handle each reload would open a fresh pool and Postgres would run out of
   connections after a dozen edits. */
const globalForDb = globalThis as unknown as {
  __lemonPg?: ReturnType<typeof postgres>;
  __lemonDb?: ReturnType<typeof buildDb>;
};

/**
 * True when this process is one of Vercel's short-lived function instances
 * rather than the long-lived VPS container this app is actually deployed on.
 *
 * `VERCEL` is set to `"1"` by Vercel's own runtime; nothing else sets it, and
 * off Vercel every branch below keeps the exact numbers the VPS has always
 * run with. It exists because the client demo is hosted there (see
 * DEPLOY-VERCEL.md) and two of postgres.js's defaults are wrong for that
 * shape of process in ways that only show up under load.
 */
const SERVERLESS = process.env.VERCEL === "1";

/**
 * True when DATABASE_URL points at a connection POOLER (PgBouncer or
 * equivalent) rather than at Postgres itself.
 *
 * Neon's pooled endpoint is `...-pooler.<region>.aws.neon.tech`, and Supabase
 * and PgBouncer generally advertise themselves with `pgbouncer=true`. Both
 * run in transaction mode, where a client gets a different backend for every
 * statement, so a named prepared statement created on one is simply not there
 * on the next and postgres.js fails with `prepared statement "s1" does not
 * exist` on the SECOND query of a session rather than the first. That is what
 * makes this worth detecting from the URL instead of leaving to an env var
 * somebody has to remember: the failure looks intermittent.
 */
function isPooled(url: string) {
  return url.includes("-pooler.") || url.includes("pgbouncer=true");
}

function client() {
  if (!globalForDb.__lemonPg) {
    const url = process.env.DATABASE_URL ?? LOCAL_URL;
    globalForDb.__lemonPg = postgres(url, {
      /* One long-lived process can hold ten connections and reuse them. A
         hundred concurrent function instances each holding ten cannot: the
         free Neon and Supabase tiers cap total connections well below that,
         and the failure is `too many clients already` on a page load rather
         than anything gradual. A serverless instance handles one request at a
         time, so one connection is all it can use anyway. */
      max: SERVERLESS ? 1 : 10,
      /* Prepared statements stay on when the app talks to Postgres directly,
         which is what the VPS does and what a direct Neon endpoint is too.
         See `isPooled` for why a transaction pooler cannot have them. */
      prepare: !isPooled(url),
    });
  }
  return globalForDb.__lemonPg;
}

function buildDb() {
  return drizzle(client(), { schema });
}

/**
 * The Drizzle client, unconditionally.
 *
 * postgres.js opens no socket until the first query, so building this costs
 * nothing when the database is absent. It exists because Better Auth needs an
 * adapter at module load, before any request has told us whether Postgres is
 * reachable. Everywhere else, prefer `getDb()` and handle the null.
 */
export function unsafeDb() {
  if (!globalForDb.__lemonDb) globalForDb.__lemonDb = buildDb();
  return globalForDb.__lemonDb;
}

/**
 * Returns the Drizzle client, or null when no DATABASE_URL is set.
 *
 * Nothing is connected until the first query, so importing this module from a
 * route that never touches the database costs nothing.
 */
export function getDb() {
  if (!dbConfigured()) return null;
  return unsafeDb();
}

/**
 * The raw postgres.js handle behind Drizzle, for LISTEN and nothing else.
 *
 * Added by S6. Drizzle has no LISTEN, because LISTEN is not a query: it is a
 * connection that stays open and pushes rows at you. postgres.js answers that
 * with `sql.listen(channel, handler)`, which builds its OWN single-connection
 * sub-client (`max: 1`, no idle timeout, no lifetime recycling) and re-issues
 * every LISTEN after a drop. Calling it on this handle therefore costs nothing
 * from the pool of ten, and inherits the reconnect and backoff already written
 * and tested in the driver.
 *
 * Returns null when there is no DATABASE_URL, so the chat bus degrades the same
 * way every other integration does: no live delivery, and the polling fallback
 * carries the conversation.
 *
 * Nothing else may use this. Every query in the app goes through Drizzle, and a
 * second query surface is how a schema stops being the single description of
 * the database. `src/lib/chat/bus.ts` is the only caller.
 */
export function pgListenClient() {
  if (!dbConfigured()) return null;
  return client();
}

/**
 * The same client, but it throws instead of returning null. Use it in code
 * that has already checked `dbConfigured()` and would rather not re-narrow.
 */
export function requireDb() {
  const db = getDb();
  if (!db) {
    throw new Error("DATABASE_URL is not set. Run `docker compose up -d` and set it in .env.local.");
  }
  return db;
}

/**
 * The three database handle types.
 *
 * Anything that writes bookings, holds or ledger rows has to be callable both
 * on its own and from inside a `db.transaction` callback, because fulfilment
 * does five writes that must commit or fail together while cancellation does a
 * different five. Drizzle's transaction handle is a different type from the
 * client, so without `DbOrTx` every such helper would need two copies. These
 * are derived rather than written out: the postgres-js driver's generics are
 * long, and a hand-written version would drift the first time the schema or
 * the driver changes.
 */

/** The Drizzle client. */
export type Db = ReturnType<typeof requireDb>;

/** The transaction handle handed to a db.transaction callback. */
export type DbTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Either. Every helper that may run inside a transaction takes this. */
export type DbOrTx = Db | DbTx;

export { schema };
export * from "./schema";
