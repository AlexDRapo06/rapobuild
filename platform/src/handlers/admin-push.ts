import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireAdmin } from "../lib/admin-auth.js";
import type { Deps } from "../lib/deps.js";
import { ApiError, json, parse, readJson } from "../lib/http.js";
import { deliver, loadDevices, updateDevices, vapidKeys, type PushDevice } from "../lib/push.js";

const Prefs = z.object({
  signups: z.boolean(),
  waitlist: z.boolean(),
  training: z.boolean(),
  summary: z.boolean(),
});

const Endpoint = z.string().url().startsWith("https://").max(1000);

/** This admin's devices, without the encryption keys. */
function mine(devices: PushDevice[], userId: string) {
  return devices
    .filter((d) => d.userId === userId)
    .map(({ id, endpoint, device, createdAt, lastSentAt, prefs }) => ({ id, endpoint, device, createdAt, lastSentAt, prefs }));
}

/** GET /api/admin/push: the key browsers subscribe with, and this admin's devices. */
async function status(req: Request, deps: Deps) {
  const user = await requireAdmin(req, deps);
  const { publicKey } = await vapidKeys(deps.db);
  return json({ publicKey, devices: mine(await loadDevices(deps.db), user.id) });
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
  const devices = await updateDevices(deps.db, (list) => {
    const existing = list.find((d) => d.endpoint === endpoint);
    if (body.refreshOnly) {
      if (!existing || existing.userId !== user.id) return { devices: list, result: list };
      const next = list.map((d) => (d === existing ? { ...d, p256dh: keys.p256dh, auth: keys.auth } : d));
      return { devices: next, result: next };
    }
    // A browser that re-subscribes keeps its settings; an endpoint can only belong to the admin using it now.
    const next = existing
      ? list.map((d) => (d === existing ? { ...d, userId: user.id, p256dh: keys.p256dh, auth: keys.auth, device: body.device ?? d.device } : d))
      : [
          ...list,
          {
            id: randomUUID(),
            userId: user.id,
            endpoint,
            p256dh: keys.p256dh,
            auth: keys.auth,
            device: body.device ?? null,
            prefs: { signups: true, waitlist: true, training: true, summary: true, ...body.prefs },
            createdAt: new Date().toISOString(),
            lastSentAt: null,
          },
        ];
    return { devices: next, result: next };
  });
  return json({ devices: mine(devices, user.id) });
}

/** POST /api/admin/push-update: which notifications one device gets. */
async function update(req: Request, deps: Deps) {
  const user = await requireAdmin(req, deps);
  const { id, prefs } = parse(z.object({ id: z.uuid(), prefs: Prefs }), await readJson(req));
  const devices = await updateDevices(deps.db, (list) => {
    if (!list.some((d) => d.id === id && d.userId === user.id)) throw new ApiError(404, "not_found", "That device isn't set up for notifications any more.");
    const next = list.map((d) => (d.id === id ? { ...d, prefs } : d));
    return { devices: next, result: next };
  });
  return json({ devices: mine(devices, user.id) });
}

/** POST /api/admin/push-remove: stops notifications on one device (by id, or by this browser's endpoint). */
async function remove(req: Request, deps: Deps) {
  const user = await requireAdmin(req, deps);
  const body = parse(z.object({ id: z.uuid().optional(), endpoint: Endpoint.optional() }), await readJson(req));
  if (!body.id && !body.endpoint) throw new ApiError(400, "validation_failed", "Say which device to remove.");
  const devices = await updateDevices(deps.db, (list) => {
    const next = list.filter((d) => !(d.userId === user.id && (d.id === body.id || d.endpoint === body.endpoint)));
    return { devices: next, result: next };
  });
  return json({ devices: mine(devices, user.id) });
}

/** POST /api/admin/push-test: a test notification to one of this admin's devices. */
async function test(req: Request, deps: Deps) {
  const user = await requireAdmin(req, deps);
  const { id } = parse(z.object({ id: z.uuid() }), await readJson(req));
  const targets = (await loadDevices(deps.db)).filter((d) => d.id === id && d.userId === user.id);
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
