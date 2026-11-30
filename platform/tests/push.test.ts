import { after, before, beforeEach, describe, it } from "node:test";
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import { expect } from "./expect.js";
import { admin } from "../src/handlers/admin.js";
import { campCheckout } from "../src/handlers/camp-checkout.js";
import { summaryCron } from "../src/handlers/cleanup.js";
import { privateTraining } from "../src/handlers/private-training.js";
import { joinWaitlist } from "../src/handlers/waitlist.js";
import { signDevToken } from "../src/lib/admin-auth.js";
import { encryptPayload, vapidAuthorization, vapidKeys } from "../src/lib/push.js";
import { call, deliver, get, makeDeps, parent, post, resetDb, seed, sessionBySlug, sessionIdFrom } from "./helpers.js";

const deps = makeDeps();
const { db } = deps;

/** A browser's side of a subscription: its key pair and auth secret. */
function fakeBrowser(endpoint: string) {
  const ecdh = createECDH("prime256v1");
  const publicKey = ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    ecdh,
    auth,
    subscription: { endpoint, keys: { p256dh: publicKey.toString("base64url"), auth: auth.toString("base64url") } },
  };
}

/** What the phone does on arrival (RFC 8291). */
function decrypt(browser: ReturnType<typeof fakeBrowser>, body: Buffer) {
  const salt = body.subarray(0, 16);
  const idlen = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idlen);
  const shared = browser.ecdh.computeSecret(asPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), browser.ecdh.getPublicKey(), asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, browser.auth, keyInfo, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const data = body.subarray(21 + idlen);
  const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(data.subarray(-16));
  const plain = Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]);
  expect(plain.at(-1)).toBe(2);
  return JSON.parse(plain.subarray(0, -1).toString());
}

// Push services are faked: requests are recorded and answered with the status set per endpoint.
const sent: { endpoint: string; headers: Headers; body: Buffer }[] = [];
const statusFor = new Map<string, number>();
const realFetch = globalThis.fetch;
before(() => {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith("https://push.example.test/")) return realFetch(input, init);
    sent.push({ endpoint: url, headers: new Headers(init?.headers), body: Buffer.from(init!.body as Uint8Array) });
    return new Response(null, { status: statusFor.get(url) ?? 201 });
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
});

let token: string;
const view = (name: string, body?: unknown) =>
  call(
    deps,
    admin,
    new Request(`https://footyupp.test/api/admin/${name}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );

beforeEach(async () => {
  await resetDb(db);
  await seed(db);
  sent.length = 0;
  statusFor.clear();
  const [u] = await db<{ id: string; email: string }[]>`insert into auth.users (email) values ('owner@example.test') returning id, email`;
  await db`insert into public.admin_users (user_id, email) values (${u!.id}, ${u!.email})`;
  token = signDevToken(deps, u!).token;
});

describe("web push encryption", () => {
  it("encrypts payloads a browser can decrypt", () => {
    const browser = fakeBrowser("https://push.example.test/a");
    const body = encryptPayload(browser.subscription.keys, Buffer.from(JSON.stringify({ title: "Hi", body: "There" })));
    expect(decrypt(browser, body)).toEqual({ title: "Hi", body: "There" });
  });

  it("signs a VAPID token for the push service's origin with the advertised key", async () => {
    const keys = await vapidKeys(db);
    const header = vapidAuthorization(keys, "https://push.example.test/abc", "mailto:no-reply@footyup.net");
    const [, jwt, k] = header.match(/^vapid t=([^,]+), k=(.+)$/)!;
    expect(k).toBe(keys.publicKey);
    const [h, c, sig] = jwt!.split(".");
    expect(JSON.parse(Buffer.from(c!, "base64url").toString())).toMatchObject({ aud: "https://push.example.test", sub: "mailto:no-reply@footyup.net" });
    const raw = Buffer.from(keys.publicKey, "base64url");
    const pub = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") } });
    expect(verify("sha256", Buffer.from(`${h}.${c}`), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(sig!, "base64url"))).toBe(true);
  });
});

describe("admin phone notifications", () => {
  it("subscribes a device, sends a readable test and lets the admin change and remove it", async () => {
    const status = (await (await view("push")).json()) as { publicKey: string; devices: unknown[] };
    expect(Buffer.from(status.publicKey, "base64url").length).toBe(65);
    expect(status.devices).toEqual([]);

    const browser = fakeBrowser("https://push.example.test/phone");
    const subbed = (await (await view("push-subscribe", { subscription: browser.subscription, device: "iPhone" })).json()) as { devices: { id: string; prefs: Record<string, boolean> }[] };
    expect(subbed.devices).toHaveLength(1);
    expect(subbed.devices[0]!.prefs).toEqual({ signups: true, waitlist: true, training: true, summary: true });
    const id = subbed.devices[0]!.id;

    expect((await view("push-test", { id })).status).toBe(200);
    expect(sent[0]!.headers.get("content-encoding")).toBe("aes128gcm");
    expect(decrypt(browser, sent[0]!.body)).toMatchObject({ title: "Notifications are on ✅", tab: "phone" });

    const updated = (await (await view("push-update", { id, prefs: { signups: true, waitlist: false, training: true, summary: false } })).json()) as { devices: { prefs: Record<string, boolean> }[] };
    expect(updated.devices[0]!.prefs).toEqual({ signups: true, waitlist: false, training: true, summary: false });

    // Subscribing again (e.g. on app open) keeps the chosen settings.
    await view("push-subscribe", { subscription: browser.subscription });
    expect(((await (await view("push")).json()) as { devices: { prefs: Record<string, boolean> }[] }).devices[0]!.prefs.waitlist).toBe(false);

    expect(((await (await view("push-remove", { endpoint: browser.subscription.endpoint })).json()) as { devices: unknown[] }).devices).toEqual([]);

    // The app's silent refresh on open never brings back a removed device.
    await view("push-subscribe", { subscription: browser.subscription, refreshOnly: true });
    expect(((await (await view("push")).json()) as { devices: unknown[] }).devices).toEqual([]);
  });

  it("refuses requests without an admin sign-in", async () => {
    token = "";
    expect((await view("push")).status).toBe(401);
  });

  it("notifies on paid registrations, waitlist signups and training requests, honouring each device's settings", async () => {
    const phone = fakeBrowser("https://push.example.test/phone");
    const laptop = fakeBrowser("https://push.example.test/laptop");
    await view("push-subscribe", { subscription: phone.subscription });
    await view("push-subscribe", { subscription: laptop.subscription, prefs: { signups: false } });

    const week1 = await sessionBySlug(db, "arlington-catholic", "week-of-july-12");
    const res = await call(deps, campCheckout, post("/api/checkout/camp", { parent, players: [{ name: "Alex Rivera", age: 10, sessionIds: [week1] }] }));
    await deliver(deps, deps.payments.complete(sessionIdFrom(((await res.json()) as { checkoutUrl: string }).checkoutUrl)));
    expect(sent.map((s) => s.endpoint)).toEqual([phone.subscription.endpoint]);
    const signup = decrypt(phone, sent[0]!.body);
    expect(signup).toMatchObject({ title: "New registration", tab: "registrations" });
    expect(signup.body).toContain("Alex Rivera");

    sent.length = 0;
    await call(deps, joinWaitlist, post("/api/waitlist", { sessionId: week1, parentName: "Pat Lee", email: "pat@example.test", phone: "6175550101", town: "Newton", spots: 2 }));
    expect(sent).toHaveLength(2);
    const waitlist = decrypt(phone, sent.find((s) => s.endpoint === phone.subscription.endpoint)!.body);
    expect(waitlist).toMatchObject({ title: "New waitlist signup", tab: "waitlist" });
    expect(waitlist.body).toContain("Pat Lee");
    expect(waitlist.body).toContain("2 spots");

    sent.length = 0;
    await call(deps, privateTraining, post("/api/private-training", { parentName: "Sam Fox", email: "sam@example.test", phone: "6175550102", town: "Newton", playerName: "Kai", playerAge: 9 }));
    expect(sent).toHaveLength(2);
    expect(decrypt(laptop, sent.find((s) => s.endpoint === laptop.subscription.endpoint)!.body)).toMatchObject({ title: "New private training request", body: "Sam Fox · Kai, age 9" });
  });

  it("forgets devices the push service says are gone", async () => {
    const phone = fakeBrowser("https://push.example.test/old-phone");
    await view("push-subscribe", { subscription: phone.subscription });
    statusFor.set(phone.subscription.endpoint, 410);
    await call(deps, privateTraining, post("/api/private-training", { parentName: "Sam Fox", email: "sam@example.test", phone: "6175550102", town: "Newton", playerName: "Kai", playerAge: 9 }));
    expect(sent).toHaveLength(1);
    expect(((await (await view("push")).json()) as { devices: unknown[] }).devices).toEqual([]);
  });

  it("sends the morning summary with open follow-ups", async () => {
    const phone = fakeBrowser("https://push.example.test/phone");
    await view("push-subscribe", { subscription: phone.subscription });
    await call(deps, privateTraining, post("/api/private-training", { parentName: "Sam Fox", email: "sam@example.test", phone: "6175550102", town: "Newton", playerName: "Kai", playerAge: 9 }));
    await db`update public.private_training_requests set created_at = now() - interval '1 day'`;
    sent.length = 0;
    const res = await call(deps, summaryCron, get("/api/cron/summary"));
    expect(res.status).toBe(200);
    const msg = decrypt(phone, sent[0]!.body);
    expect(msg).toMatchObject({ title: "Your Footy Up morning summary", tab: "requests" });
    expect(msg.body).toContain("1 training request still needs a reply.");
  });
});
