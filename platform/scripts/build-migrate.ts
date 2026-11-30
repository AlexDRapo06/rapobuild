/**
 * Applies new database migrations at the end of the production build (Vercel),
 * so nobody has to run `pnpm db:migrate` by hand after a deploy.
 *
 * Only migrations after BASELINE run here: earlier ones were applied to the
 * live database by hand and may not be recorded in app_migrations, so they're
 * never re-run. Each one runs in a transaction with its app_migrations record;
 * if one fails, the build fails and Vercel keeps the current site live.
 * Migrations from BASELINE on must be safe to run twice (`if not exists`).
 *
 * Only runs when VERCEL_ENV=production (or BUILD_MIGRATE=1, for testing).
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createSql } from "../src/lib/db.js";

const BASELINE = "20261130000000";

if (process.env.VERCEL_ENV !== "production" && process.env.BUILD_MIGRATE !== "1") {
  console.log("[migrations] Skipped (not a production build).");
  process.exit(0);
}

const url = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
if (!url) {
  console.error("[migrations] DATABASE_URL is not set for this build. Failing the build so the current site stays live.");
  process.exit(1);
}

const dir = "supabase/migrations";
const files = (await readdir(dir)).filter((f) => f.endsWith(".sql") && f > BASELINE).sort();
const sql = createSql(url, { max: 1 });
try {
  await sql`create table if not exists public.app_migrations (name text primary key, applied_at timestamptz not null default now())`;
  await sql`alter table public.app_migrations enable row level security`;
  const applied = new Set((await sql<{ name: string }[]>`select name from public.app_migrations`).map((r) => r.name));
  let count = 0;
  for (const file of files) {
    if (applied.has(file)) continue;
    const body = await readFile(join(dir, file), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(body);
      await tx`insert into public.app_migrations (name) values (${file}) on conflict (name) do nothing`;
    });
    console.log(`[migrations] Applied ${file}`);
    count++;
  }
  console.log(count ? `[migrations] Done (${count} applied).` : "[migrations] Database is up to date.");
} catch (err) {
  const e = err as { code?: string; message?: string };
  console.error(`[migrations] Failed (${e.code ?? "error"}: ${e.message ?? String(err)}). Failing the build so the current site stays live.`);
  process.exitCode = 1;
} finally {
  await sql.end();
}
