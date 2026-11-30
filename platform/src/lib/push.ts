/**
 * Phone notifications for admins over standard Web Push (RFC 8030), with VAPID
 * (RFC 8292) and aes128gcm payload encryption (RFC 8291) done with node:crypto.
 * The usual `web-push` package is MPL-2.0, which is outside the license list.
 */
import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from "node:crypto";
import type { Db } from "./db.js";
import type { Deps } from "./deps.js";
import { logError } from "./http.js";

export type PushTopic = "signups" | "waitlist" | "training" | "summary";

export interface PushMessage {
  title: string;
  body: string;
  /** Dashboard tab to open when the notification is tapped. */
  tab?: string;
  /** Notifications with the same tag replace each other. */
  tag?: string;
}

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

const b64 = (buf: Uint8Array) => Buffer.from(buf).toString("base64url");
const unb64 = (s: string) => Buffer.from(s, "base64url");

let cachedKeys: VapidKeys | undefined;

/** The server's VAPID keys (base64url raw P-256 public point and private scalar), created once and stored. */
export async function vapidKeys(db: Db): Promise<VapidKeys> {
  if (cachedKeys) return cachedKeys;
  const [row] = await db<{ public_key: string; private_key: string }[]>`select public_key, private_key from public.push_keys`;
  if (row) return (cachedKeys = { publicKey: row.public_key, privateKey: row.private_key });
  const jwk = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ format: "jwk" });
  const publicKey = b64(Buffer.concat([Buffer.from([4]), unb64(jwk.x!), unb64(jwk.y!)]));
  // Two first calls at once: the second insert is ignored and both read the winner.
  await db`insert into public.push_keys (public_key, private_key) values (${publicKey}, ${jwk.d!}) on conflict (id) do nothing`;
  const [saved] = await db<{ public_key: string; private_key: string }[]>`select public_key, private_key from public.push_keys`;
  return (cachedKeys = { publicKey: saved!.public_key, privateKey: saved!.private_key });
}

/** The `Authorization: vapid ...` header for one push service. */
export function vapidAuthorization(keys: VapidKeys, endpoint: string, subject: string): string {
  const pub = unb64(keys.publicKey);
  const key = createPrivateKey({
    format: "jwk",
    key: { kty: "EC", crv: "P-256", x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33, 65)), d: keys.privateKey },
  });
  const header = b64(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64(Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const signature = sign("sha256", Buffer.from(`${header}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${header}.${claims}.${b64(signature)}, k=${keys.publicKey}`;
}

/** Encrypts a payload for one subscription (RFC 8291, single aes128gcm record). */
export function encryptPayload(target: Pick<PushTarget, "p256dh" | "auth">, plaintext: Buffer): Buffer {
  const uaPublic = unb64(target.p256dh);
  const authSecret = unb64(target.auth);
  const ecdh = createECDH("prime256v1");
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, authSecret, keyInfo, 32));
  const salt = randomBytes(16);
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  // 0x02 marks the last (and only) record.
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

/** Sends one notification. Returns "gone" when the browser has dropped the subscription. */
export async function sendPush(keys: VapidKeys, subject: string, target: PushTarget, message: PushMessage): Promise<"sent" | "gone" | "failed"> {
  const res = await fetch(target.endpoint, {
    method: "POST",
    headers: {
      authorization: vapidAuthorization(keys, target.endpoint, subject),
      "content-encoding": "aes128gcm",
      "content-type": "application/octet-stream",
      ttl: "86400",
      urgency: "high",
    },
    body: new Uint8Array(encryptPayload(target, Buffer.from(JSON.stringify(message)))),
    signal: AbortSignal.timeout(8000),
  });
  if (res.status === 404 || res.status === 410) return "gone";
  if (!res.ok) {
    logError("push.send", { name: "PushRejected", code: String(res.status) });
    return "failed";
  }
  return "sent";
}

export function pushSubject(deps: Deps) {
  return `mailto:${deps.env.emailFrom}`;
}

/** Sends to the given subscriptions, forgetting the ones the browser has dropped. Never throws. */
export async function deliver(deps: Deps, targets: (PushTarget & { id: string })[], message: PushMessage) {
  if (!targets.length) return { sent: 0, removed: 0 };
  const keys = await vapidKeys(deps.db);
  const results = await Promise.all(
    targets.map((t) => sendPush(keys, pushSubject(deps), t, message).catch((err) => (logError("push.send", err), "failed" as const))),
  );
  const gone = targets.filter((_, i) => results[i] === "gone").map((t) => t.id);
  const sent = targets.filter((_, i) => results[i] === "sent").map((t) => t.id);
  if (gone.length) await deps.db`delete from public.push_subscriptions where id = any(${gone}::uuid[])`;
  if (sent.length) await deps.db`update public.push_subscriptions set last_sent_at = now() where id = any(${sent}::uuid[])`;
  return { sent: sent.length, removed: gone.length };
}

/** Notifies every admin device that turned this topic on. Never fails the caller. */
export async function notifyAdmins(deps: Deps, topic: PushTopic, message: PushMessage) {
  try {
    const targets = await deps.db<(PushTarget & { id: string })[]>`
      select s.id, s.endpoint, s.p256dh, s.auth
        from public.push_subscriptions s join public.admin_users a on a.user_id = s.user_id
       where case ${topic}::text when 'signups' then s.notify_signups when 'waitlist' then s.notify_waitlist
                                 when 'training' then s.notify_training else s.notify_summary end`;
    return await deliver(deps, targets, message);
  } catch (err) {
    logError("push.notify", err);
    return { sent: 0, removed: 0 };
  }
}

const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: cents % 100 ? 2 : 0, minimumFractionDigits: cents % 100 ? 2 : 0 })}`;

/** "New registration" for a paid checkout: who, for what, and how much. */
export async function notifySignup(deps: Deps, paymentId: string) {
  try {
    const rows = await deps.db<{ player: string; program: string; total: number }[]>`
      select r.player_name as player, p.amount_total_cents as total,
             c.name || coalesce(' – ' || s.name, ' – ' || initcap(r.miami_group), '') as program
        from public.registrations r
        join public.payments p on p.id = r.payment_id
        join public.camps c on c.id = r.camp_id
        left join public.sessions s on s.id = r.session_id
       where r.payment_id = ${paymentId}
       order by r.line_no`;
    if (!rows.length) return;
    const players = [...new Set(rows.map((r) => r.player))];
    const programs = [...new Set(rows.map((r) => r.program))];
    await notifyAdmins(deps, "signups", {
      title: rows.length > 1 ? `New registration · ${rows.length} spots` : "New registration",
      body: `${players.join(", ")} · ${programs.length > 1 ? `${programs[0]} +${programs.length - 1} more` : programs[0]} · ${usd(rows[0]!.total)}`,
      tab: "registrations",
    });
  } catch (err) {
    logError("push.signup", err);
  }
}

/** A private training package bought through the site's "Buy" buttons. */
export async function notifyTrainingPurchase(deps: Deps, stripeSessionId: string) {
  try {
    const [row] = await deps.db<{ parent_name: string | null; player_name: string | null; package_name: string; total: number }[]>`
      select t.parent_name, t.player_name, t.package_name, p.amount_total_cents as total
        from public.training_purchases t join public.payments p on p.id = t.payment_id
       where p.stripe_checkout_session_id = ${stripeSessionId}`;
    if (!row) return;
    await notifyAdmins(deps, "training", {
      title: "Private training purchase",
      body: `${row.parent_name ?? "A parent"}${row.player_name ? ` (for ${row.player_name})` : ""} · ${row.package_name} · ${usd(row.total)}`,
      tab: "requests",
    });
  } catch (err) {
    logError("push.training_purchase", err);
  }
}

/** The morning summary: yesterday's activity and anything still waiting on a reply. */
export async function dailySummary(deps: Deps) {
  const [d] = await deps.db<{ registrations: number; collected: number; waitlist: number; requests: number; purchases: number; open_requests: number; waiting: number }[]>`
    with y as (select public.app_today() - 1 as day)
    select
      (select count(*)::int from public.registrations r join public.payments p on p.id = r.payment_id, y
        where r.status = 'active' and p.status <> 'refunded' and (r.created_at at time zone 'America/New_York')::date = y.day) as registrations,
      (select coalesce(sum(amount_total_cents), 0)::int from public.payments, y
        where (created_at at time zone 'America/New_York')::date = y.day) as collected,
      (select count(*)::int from public.waitlist_entries, y where (created_at at time zone 'America/New_York')::date = y.day) as waitlist,
      (select count(*)::int from public.private_training_requests, y where (created_at at time zone 'America/New_York')::date = y.day) as requests,
      (select count(*)::int from public.training_purchases, y where (created_at at time zone 'America/New_York')::date = y.day) as purchases,
      (select count(*)::int from public.private_training_requests where status = 'new') as open_requests,
      (select count(*)::int from public.waitlist_entries where status = 'waiting') as waiting`;
  const s = d!;
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const parts = [
    s.registrations ? plural(s.registrations, "registration") : null,
    s.collected ? `${usd(s.collected)} collected` : null,
    s.waitlist ? plural(s.waitlist, "waitlist signup") : null,
    s.requests ? plural(s.requests, "training request") : null,
    s.purchases ? plural(s.purchases, "training purchase") : null,
  ].filter(Boolean);
  const followUp = s.open_requests ? ` ${plural(s.open_requests, "training request")} still ${s.open_requests === 1 ? "needs" : "need"} a reply.` : "";
  const message: PushMessage = {
    title: "Your Footy Up morning summary",
    body: `${parts.length ? `Yesterday: ${parts.join(" · ")}.` : "Quiet day yesterday: no new signups."}${followUp}`,
    tab: s.open_requests ? "requests" : "overview",
    tag: "daily-summary",
  };
  return { ...(await notifyAdmins(deps, "summary", message)), message };
}
