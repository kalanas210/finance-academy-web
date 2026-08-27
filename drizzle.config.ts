import { loadEnvConfig } from "@next/env";
import { defineConfig } from "drizzle-kit";

/* drizzle-kit reads .env, but every secret in this project lives in .env.local
   because that is the file Next reads. Loading Next's own env resolver here
   keeps a single source of truth instead of a duplicate .env for the CLI. */
loadEnvConfig(process.cwd());

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/lib/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/lemon",
  },
  verbose: true,
  strict: true,
});
