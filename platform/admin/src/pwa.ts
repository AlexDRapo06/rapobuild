/**
 * The dashboard as a phone app: the service worker, the "Install app" prompt
 * (Android and desktop Chrome/Edge), and phone notifications (Web Push).
 */
import type { Api } from "./api";

export type Platform = "iphone" | "android" | "computer";

export interface PushPrefs {
  signups: boolean;
  waitlist: boolean;
  training: boolean;
  summary: boolean;
}

export interface PushDevice {
  id: string;
  endpoint: string;
  device: string | null;
  createdAt: string;
  lastSentAt: string | null;
  prefs: PushPrefs;
}

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let installPrompt: InstallPromptEvent | null = null;
const installListeners = new Set<() => void>();

/** Runs once at startup: the browser only offers the install prompt early. */
export function setUpPwa() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/admin/sw.js", { scope: "/admin/" }).catch(() => {});
  }
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installPrompt = e as InstallPromptEvent;
    installListeners.forEach((f) => f());
  });
  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    installListeners.forEach((f) => f());
  });
}

export function canPromptInstall() {
  return installPrompt !== null;
}

export function onInstallChange(listener: () => void) {
  installListeners.add(listener);
  return () => void installListeners.delete(listener);
}

export async function promptInstall(): Promise<boolean> {
  if (!installPrompt) return false;
  await installPrompt.prompt();
  const { outcome } = await installPrompt.userChoice;
  installPrompt = null;
  installListeners.forEach((f) => f());
  return outcome === "accepted";
}

export function platform(): Platform {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "iphone";
  if (/Android/.test(ua)) return "android";
  return "computer";
}

/** Opened from the home screen rather than a browser tab. */
export function isInstalled() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

export function pushSupported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export function permission(): NotificationPermission | "unsupported" {
  return pushSupported() ? Notification.permission : "unsupported";
}

export function deviceName() {
  const ua = navigator.userAgent;
  const p = platform();
  if (p === "iphone") return /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "iPad" : "iPhone";
  if (p === "android") return "Android phone";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "computer";
  return `${browser} on ${os}`;
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration("/admin/");
  return (await reg?.pushManager.getSubscription()) ?? null;
}

function keyBytes(base64url: string) {
  const raw = atob(base64url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Asks for permission (must follow a tap), subscribes this browser and saves it on the server. */
export async function enablePush(api: Api): Promise<PushDevice[]> {
  if (!pushSupported()) throw new Error("This browser can't show notifications.");
  const result = await Notification.requestPermission();
  if (result !== "granted") throw new Error(result === "denied" ? "Notifications are blocked for this app. See “Not getting notifications?” below to turn them back on." : "Notifications weren't allowed. Tap the button again and choose Allow.");
  const { publicKey } = await api<{ publicKey: string }>("push");
  const reg = await navigator.serviceWorker.register("/admin/sw.js", { scope: "/admin/" });
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // A subscription made with another server key can't receive our messages.
  if (sub && sub.options.applicationServerKey) {
    const existing = new Uint8Array(sub.options.applicationServerKey);
    const wanted = keyBytes(publicKey);
    if (existing.length !== wanted.length || existing.some((b, i) => b !== wanted[i])) {
      await sub.unsubscribe();
      sub = null;
    }
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  const { devices } = await api<{ devices: PushDevice[] }>("push-subscribe", { subscription: sub.toJSON(), device: deviceName() });
  return devices;
}

export async function disablePush(api: Api): Promise<PushDevice[]> {
  const sub = await currentSubscription();
  if (!sub) return (await api<{ devices: PushDevice[] }>("push")).devices;
  const { devices } = await api<{ devices: PushDevice[] }>("push-remove", { endpoint: sub.endpoint });
  await sub.unsubscribe().catch(() => {});
  return devices;
}

/** On every app open: re-sends this browser's subscription so a renewed one keeps working. Silent. */
export async function refreshPush(api: Api) {
  try {
    if (permission() !== "granted") return;
    const sub = await currentSubscription();
    if (sub) await api("push-subscribe", { subscription: sub.toJSON(), refreshOnly: true });
  } catch {
    // Not important enough to bother anyone; the Phone page shows the real state.
  }
}
