/**
 * One-time data load that runs at the end of the production build (Vercel),
 * so the live database gets the Nov 10, 2026 camp changes without anyone
 * running pnpm camps:upsert / pnpm miami config by hand:
 *   - Sudbury winter camp and Brooks School added, Walpole hidden (other camps
 *     are left exactly as the dashboard has them)
 *   - the Miami combine becomes the Boston College Combine at Middlesex School
 *
 * Runs once: a marker in public.settings stops it running again, so later edits
 * in the dashboard are never overwritten by a redeploy. It refuses to touch the
 * combine if anyone already registered for (or holds a spot in) the old Miami
 * combine; the build then fails and Vercel keeps the current site live.
 *
 * Only runs when VERCEL_ENV=production (or LOAD_SEASON_DATA=1, for testing).
 */
import { readFile } from "node:fs/promises";
import { CampsFile, MiamiFile, upsertCamps, upsertMiami } from "../src/admin/config.js";
import { createSql } from "../src/lib/db.js";

const MARKER = "data_load:2026-11-10-boston-combine";
const DATES_MARKER = "data_load:2026-11-11-combine-back-to-july";
const MIDDLESEX_MARKER = "data_load:2026-11-19-middlesex-summer";
const TABOR_MARKER = "data_load:2026-11-22-tabor-summer";
const BROOKS_RIVIER_MARKER = "data_load:2026-12-08-brooks-price-rivier-dates";
const COMBINE_PRICE_MARKER = "data_load:2026-12-14-combine-600-team-code";
const SUDBURY_DAYS_MARKER = "data_load:2026-12-17-sudbury-mon-wed-only";
// The combine's team code: $100 off the $600 price, so teams pay $500 a player.
const TEAM_CODE = { code: "FOOTYUP2027", amountCents: 10000, description: "College Combine team rate: $500 per player ($100 off $600)" };
// Only the camps that changed, so dashboard edits to the others are kept.
const CHANGED_CAMPS = ["winter_walpole", "winter_sudbury", "brooks_2027"];

if (process.env.VERCEL_ENV !== "production" && process.env.LOAD_SEASON_DATA !== "1") {
  console.log(`[season data] Skipped (not a production build).`);
  process.exit(0);
}

const url = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
if (!url) {
  console.error("[season data] DATABASE_URL is not set for this build, so the new camp data can't be loaded. Failing the build so the current site stays live.");
  process.exit(1);
}

const allCamps = CampsFile.parse(JSON.parse(await readFile("data/camps.json", "utf8")));
const camps = { camps: allCamps.camps.filter((c) => CHANGED_CAMPS.includes(c.slug)) };
if (camps.camps.length !== CHANGED_CAMPS.length) {
  console.error("[season data] data/camps.json is missing one of: " + CHANGED_CAMPS.join(", "));
  process.exit(1);
}
const middlesex = { camps: allCamps.camps.filter((c) => c.slug === "middlesex_2027") };
if (middlesex.camps.length !== 1) {
  console.error("[season data] data/camps.json is missing middlesex_2027");
  process.exit(1);
}
const tabor = { camps: allCamps.camps.filter((c) => c.slug === "tabor_2027") };
if (tabor.camps.length !== 1) {
  console.error("[season data] data/camps.json is missing tabor_2027");
  process.exit(1);
}
const miami = MiamiFile.parse(JSON.parse(await readFile("data/miami.json", "utf8")));

const sql = createSql(url, { max: 1 });
try {
  const [done] = await sql<{ value: unknown }[]>`select value from public.settings where key = ${MARKER}`;
  if (done) {
    console.log(`[season data] Already loaded (${JSON.stringify(done.value)}). Nothing to do.`);
  } else {
    const [usage] = await sql<{ regs: number; holds: number }[]>`
      select (select count(*)::int from public.registrations where miami_group is not null) as regs,
             (select count(*)::int from public.holds where miami_group is not null and status = 'active' and expires_at > now()) as holds`;
    if (usage!.regs > 0 || usage!.holds > 0) {
      console.error(
        `[season data] Stopped: the old Miami combine has ${usage!.regs} registration(s) and ${usage!.holds} active hold(s). ` +
          "Loading the Boston combine would move them to the new dates, so nothing was changed. Failing the build so the current site stays live.",
      );
      process.exit(1);
    }
    await sql.begin(async (tx) => {
      for (const line of await upsertCamps(tx, camps)) console.log(`[season data] Saved ${line}`);
      await upsertMiami(tx, miami);
      console.log("[season data] Saved the Boston College Combine settings.");
      await tx`insert into public.settings (key, value) values (${MARKER}, ${tx.json({ loadedAt: new Date().toISOString() })})`;
    });
    console.log("[season data] Done.");
  }

  // Nov 11, 2026: the combine briefly went live as June 9–11 by mistake; this
  // puts the dates from data/miami.json (July 9–11) back. Only the dates and
  // the closing time change, so any dashboard edits to the combine are kept.
  const [datesDone] = await sql<{ value: unknown }[]>`select value from public.settings where key = ${DATES_MARKER}`;
  if (datesDone) {
    console.log(`[season data] Combine dates already set back to July (${JSON.stringify(datesDone.value)}).`);
  } else {
    await sql.begin(async (tx) => {
      for (const g of miami.groups) {
        await tx`update public.miami_groups set starts_on = ${g.startsOn ?? null}, ends_on = ${g.endsOn ?? null} where grp = ${g.grp}`;
      }
      const days = miami.groups.flatMap((g) => [g.startsOn, g.endsOn]).filter((d): d is string => Boolean(d)).sort();
      await tx`update public.miami_event set starts_on = ${days[0] ?? null}, ends_on = ${days.at(-1) ?? null}, closes_at = ${miami.event.closesAt ?? null}`;
      await tx`insert into public.settings (key, value) values (${DATES_MARKER}, ${tx.json({ loadedAt: new Date().toISOString() })})`;
    });
    console.log(`[season data] Combine dates set to ${miami.groups[0]?.startsOn} – ${miami.groups[0]?.endsOn}, registration closes ${miami.event.closesAt}.`);
  }

  // Nov 19, 2026: add the Middlesex School summer camp (five weeks). Only this
  // camp is written, so dashboard edits to every other camp are kept.
  const [middlesexDone] = await sql<{ value: unknown }[]>`select value from public.settings where key = ${MIDDLESEX_MARKER}`;
  if (middlesexDone) {
    console.log(`[season data] Middlesex summer camp already loaded (${JSON.stringify(middlesexDone.value)}).`);
  } else {
    await sql.begin(async (tx) => {
      for (const line of await upsertCamps(tx, middlesex)) console.log(`[season data] Saved ${line}`);
      await tx`insert into public.settings (key, value) values (${MIDDLESEX_MARKER}, ${tx.json({ loadedAt: new Date().toISOString() })})`;
    });
  }

  // Nov 22, 2026: add the Tabor Academy summer camp (Aug 9–12). Only this camp
  // is written, so dashboard edits to every other camp are kept.
  const [taborDone] = await sql<{ value: unknown }[]>`select value from public.settings where key = ${TABOR_MARKER}`;
  if (taborDone) {
    console.log(`[season data] Tabor summer camp already loaded (${JSON.stringify(taborDone.value)}).`);
  } else {
    await sql.begin(async (tx) => {
      for (const line of await upsertCamps(tx, tabor)) console.log(`[season data] Saved ${line}`);
      await tx`insert into public.settings (key, value) values (${TABOR_MARKER}, ${tx.json({ loadedAt: new Date().toISOString() })})`;
    });
  }
  // Dec 8, 2026: Brooks School weeks drop to $600, and Rivier moves to
  // Aug 2–6, 2027. Only those fields change, so other dashboard edits are kept.
  const [brDone] = await sql<{ value: unknown }[]>`select value from public.settings where key = ${BROOKS_RIVIER_MARKER}`;
  if (brDone) {
    console.log(`[season data] Brooks price / Rivier dates already loaded (${JSON.stringify(brDone.value)}).`);
  } else {
    const brooks = allCamps.camps.find((c) => c.slug === "brooks_2027");
    const rivier = allCamps.camps.find((c) => c.slug === "rivier_2027")?.sessions.find((s) => s.slug === "full");
    if (!brooks || !rivier) {
      console.error("[season data] data/camps.json is missing brooks_2027 or rivier_2027/full");
      process.exit(1);
    }
    await sql.begin(async (tx) => {
      for (const s of brooks.sessions) {
        await tx`update public.sessions set name = ${s.name}, price_cents = ${s.priceCents}
                 where slug = ${s.slug} and camp_id = (select id from public.camps where slug = 'brooks_2027')`;
      }
      await tx`update public.sessions set name = ${rivier.name}, starts_on = ${rivier.startsOn ?? null}, ends_on = ${rivier.endsOn ?? null}
               where slug = 'full' and camp_id = (select id from public.camps where slug = 'rivier_2027')`;
      await tx`insert into public.settings (key, value) values (${BROOKS_RIVIER_MARKER}, ${tx.json({ loadedAt: new Date().toISOString() })})`;
    });
    console.log("[season data] Brooks weeks set to $600; Rivier set to Aug 2–6, 2027.");
  }

  // Dec 14, 2026: the College Combine drops to $600 (both groups, and the price
  // step), and teams get $500 a player with the FOOTYUP2027 code (a "College
  // Combine only" promo code, $100 off). Only the prices change, so other
  // combine settings are kept; the code is added only if it doesn't exist yet,
  // so a code already edited in the dashboard is left alone. Players who
  // already paid keep what they paid.
  const [combineDone] = await sql<{ value: unknown }[]>`select value from public.settings where key = ${COMBINE_PRICE_MARKER}`;
  if (combineDone) {
    console.log(`[season data] Combine $600 / team code already loaded (${JSON.stringify(combineDone.value)}).`);
  } else {
    const tiers = miami.event.priceTiers ?? [];
    const groupPrices = miami.groups.map((g) => ({ grp: g.grp, codeHolder: g.priceCodeHolderCents ?? null, public: g.pricePublicCents ?? null }));
    if (tiers.length !== 1 || tiers[0]!.cents !== 60000 || groupPrices.some((g) => g.codeHolder !== 60000 || g.public !== 60000)) {
      console.error("[season data] data/miami.json doesn't have the $600 combine price everywhere; nothing was changed.");
      process.exit(1);
    }
    if (TEAM_CODE.amountCents >= tiers[0]!.cents) {
      console.error("[season data] The team code discount must be less than the combine price; nothing was changed.");
      process.exit(1);
    }
    await sql.begin(async (tx) => {
      await tx`update public.miami_event set price_tiers = ${tx.json(tiers)}`;
      for (const g of groupPrices) {
        const updated = await tx`update public.miami_groups set price_code_holder_cents = ${g.codeHolder}, price_public_cents = ${g.public} where grp = ${g.grp} returning grp`;
        if (updated.length !== 1) throw new Error(`Combine group '${g.grp}' is missing from the database`);
      }
      await tx`
        insert into public.promo_codes (code, description, kind, amount, scope, active)
        values (${TEAM_CODE.code}, ${TEAM_CODE.description}, 'amount', ${TEAM_CODE.amountCents}, 'miami', true)
        on conflict (code) do nothing`;
      await tx`insert into public.settings (key, value) values (${COMBINE_PRICE_MARKER}, ${tx.json({ loadedAt: new Date().toISOString() })})`;
    });
    console.log(`[season data] Combine set to $600; team code ${TEAM_CODE.code} ($100 off, College Combine only) is in place.`);
  }

  // Dec 17, 2026: Sudbury winter camp runs Monday Dec 28 and Wednesday Dec 30
  // only, $125 a day. The full-camp ($475), Tuesday and Thursday sessions are
  // closed (not deleted, so anyone already registered stays linked); Monday and
  // Wednesday are kept open at $125. Only status and price change.
  const [sudburyDone] = await sql<{ value: unknown }[]>`select value from public.settings where key = ${SUDBURY_DAYS_MARKER}`;
  if (sudburyDone) {
    console.log(`[season data] Sudbury Mon/Wed-only already loaded (${JSON.stringify(sudburyDone.value)}).`);
  } else {
    const sudbury = allCamps.camps.find((c) => c.slug === "winter_sudbury");
    const open = sudbury?.sessions.filter((s) => s.status === "open") ?? [];
    const closed = sudbury?.sessions.filter((s) => s.status === "closed") ?? [];
    if (open.map((s) => s.slug).join() !== "dec28,dec30" || closed.map((s) => s.slug).join() !== "full,dec29,dec31" || open.some((s) => s.priceCents !== 12500)) {
      console.error("[season data] data/camps.json doesn't have Sudbury as Mon Dec 28 / Wed Dec 30 at $125 with full, dec29, dec31 closed; nothing was changed.");
      process.exit(1);
    }
    await sql.begin(async (tx) => {
      for (const s of [...open, ...closed]) {
        const updated = await tx`update public.sessions set status = ${s.status}, price_cents = ${s.priceCents}
                 where slug = ${s.slug} and camp_id = (select id from public.camps where slug = 'winter_sudbury') returning id`;
        if (updated.length !== 1) throw new Error(`Sudbury session '${s.slug}' is missing from the database`);
      }
      await tx`insert into public.settings (key, value) values (${SUDBURY_DAYS_MARKER}, ${tx.json({ loadedAt: new Date().toISOString() })})`;
    });
    console.log("[season data] Sudbury set to Mon Dec 28 and Wed Dec 30 only ($125 a day); full camp, Tue and Thu closed.");
  }
} finally {
  await sql.end();
}
