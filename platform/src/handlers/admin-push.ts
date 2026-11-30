import { z } from "zod";
import { requireAdmin } from "../lib/admin-auth.js";
import type { Deps } from "../lib/deps.js";
import { ApiError, json, parse, readJson } from "../lib/http.js";
import { deliver, vapidKeys } from "../lib/push.js";

const Prefs = z.object({
  signups: z.boolean(),
  waitlist: z.boolean(),
  training: z.boolean(),
  summary: z.boolean(),
});

const Endpoint = z.string().url().startsWith("https://").max(1000);

async function devices(deps: Deps, userId: string) {
  const rows = await deps.db<{ id: string; endpoint: string; device: string | null; created_at: Date; last_sent_at: Date | null; notify_signups: boolean; notify_waitlist: boolean; notify_training: boolean; notify_summary: boolean }[]>`
    select id, endpoint, device, created_at, last_sent_at, notify_signups, notify_waitlist, notify_training, notify_summary
      from public.push_subscriptions where user_id = ${userId} order by created_at`;
  return rows.map((r) => ({
    id: r.id,
    endpoint: r.endpoint,
    device: r.device,
    createdAt: r.created_at,
    lastSentAt: r.last_sent_at,
    prefs: { signups: r.notify_signups, waitlist: r.notify_waitlist, training: r.notify_training, summary: r.notify_summary },
  }));
}

/** GET /api/admin/push: the key browsers subscribe with, and this admin's devices. */
async function status(req: Request, deps: Deps) {
  const user = await requireAdmin(req, deps);
  const { publicKey } = await vapidKeys(deps.db);
  return json({ publicKey, devices: await devices(deps, user.id) });
}

/** POST /api/admin/push-subscribe: saves (or refreshes) this browser's subscription. */
async function subscribe(req: Request, deps: Deps) {
  const user = await requireAdmin(req, deps);
  const body = parse(
    z.object({
      subscription: z.object({ endpoint: Endpoint, keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }) }),
      device: z.string().trim().max(80).nullish(),
      prefs: Prefs.partial().optional(),
      /** The app's silent refresh on open: renew keys, but never bring back a device someone removed. */
      refreshOnly: z.boolean().optional(),
    }),
    await readJson(req),
  );
  const { endpoint, keys } = body.subscription;
  if (body.refreshOnly) {
    await deps.db`update public.push_subscriptions set p256dh = ${keys.p256dh}, auth = ${keys.auth} where endpoint = ${endpoint} and user_id = ${user.id}`;
    return json({ devices: await devices(deps, user.id) });
  }
  const p = body.prefs ?? {};
  // A browser that re-subscribes keeps its settings; an endpoint can only belong to the admin using it now.
  await deps.db`
    insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device, notify_signups, notify_waitlist, notify_training, notify_summary)
    values (${user.id}, ${endpoint}, ${keys.p256dh}, ${keys.auth}, ${body.device ?? null},
            ${p.signups ?? true}, ${p.waitlist ?? true}, ${p.training ?? true}, ${p.summary ?? true})
    on conflict (endpoint) do update set
      user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
      device = coalesce(excluded.device, public.push_subscriptions.device)`;
  return json({ devices: await devices(deps, user.id) });
}

/** POST /api/admin/push-update: which notifications one device gets. */
async function update(req: Request, deps: Deps) {
  const user = await requireAdmin(req, deps);
  const { id, prefs } = parse(z.object({ id: z.uuid(), prefs: Prefs }), await readJson(req));
  const rows = await deps.db`
    update public.push_subscriptions set
      notify_signups = ${prefs.signups}, notify_waitlist = ${prefs.waitlist},
      notify_training = ${prefs.training}, notify_summary = ${prefs.summary}
     where id = ${id} and user_id = ${user.id} returning id`;
  if (!rows.length) throw new ApiError(404, "not_found", "That device isn't set up for notifications any more.");
  return json({ devices: await devices(deps, user.id) });
}

/** POST /api/admin/push-remove: stops notifications on one device (by id, or by this browser's endpoint). */
async function remove(req: Request, deps: Deps) {
  const user = await requireAdmin(req, deps);
  const body = parse(z.object({ id: z.uuid().optional(), endpoint: Endpoint.optional() }), await readJson(req));
  if (!body.id && !body.endpoint) throw new ApiError(400, "validation_failed", "Say which device to remove.");
  await deps.db`
    delete from public.push_subscriptions
     where user_id = ${user.id} and (id = ${body.id ?? null} or endpoint = ${body.endpoint ?? null})`;
  return json({ devices: await devices(deps, user.id) });
}

/** POST /api/admin/push-test: a test notification to one of this admin's devices. */
async function test(req: Request, deps: Deps) {
  const user = await requireAdmin(req, deps);
  const { id } = parse(z.object({ id: z.uuid() }), await readJson(req));
  const targets = await deps.db<{ id: string; endpoint: string; p256dh: string; auth: string }[]>`
    select id, endpoint, p256dh, auth from public.push_subscriptions where id = ${id} and user_id = ${user.id}`;
  if (!targets.length) throw new ApiError(404, "not_found", "That device isn't set up for notifications any more.");
  const result = await deliver(deps, targets, {
    title: "Notifications are on ✅",
    body: "This is how new registrations, waitlist signups and training requests will show up.",
    tab: "phone",
    tag: "test",
  });
  if (result.removed) throw new ApiError(410, "not_found", "This device stopped accepting notifications. Turn them on again below.");
  if (!result.sent) throw new ApiError(502, "internal_error", "The phone's notification service didn't accept the test. Try again in a minute.");
  return json({ ok: true });
}

export const PUSH_GET = { push: status };
export const PUSH_POST = { "push-subscribe": subscribe, "push-update": update, "push-remove": remove, "push-test": test };
