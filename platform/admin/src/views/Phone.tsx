import { useCallback, useEffect, useState, type ReactNode } from "react"
import {
  BellIcon,
  BellOffIcon,
  BellRingIcon,
  CheckCircle2Icon,
  CircleDashedIcon,
  ClipboardListIcon,
  DownloadIcon,
  EllipsisVerticalIcon,
  HourglassIcon,
  LaptopIcon,
  MessageSquareTextIcon,
  ShareIcon,
  ShieldAlertIcon,
  SmartphoneIcon,
  SquarePlusIcon,
  SunriseIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react"

import type { Api } from "../api"
import { SessionExpired } from "../api"
import { dateTime } from "../format"
import {
  canPromptInstall,
  currentSubscription,
  disablePush,
  enablePush,
  isInstalled,
  onInstallChange,
  permission,
  platform,
  promptInstall,
  pushSupported,
  type Platform,
  type PushDevice,
  type PushPrefs,
} from "../pwa"
import { CopyButton, PillTabs } from "@/components/app/kit"
import { ErrorState, PageHeader } from "@/components/app/states"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Notice, Switch } from "@/components/ui/form-controls"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

const TOPICS: { key: keyof PushPrefs; label: string; hint: string; icon: typeof BellIcon }[] = [
  { key: "signups", label: "New registrations", hint: "As soon as a family pays", icon: ClipboardListIcon },
  { key: "waitlist", label: "Waitlist signups", hint: "When a family joins a waitlist", icon: HourglassIcon },
  { key: "training", label: "Private training", hint: "New requests and package purchases", icon: MessageSquareTextIcon },
  { key: "summary", label: "Morning summary", hint: "Yesterday's numbers and open follow-ups, around 7–8 AM", icon: SunriseIcon },
]

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="bg-brand/10 text-brand flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold">{n}</span>
      <div className="min-w-0 pt-0.5 text-sm leading-relaxed">{children}</div>
    </li>
  )
}

function Key({ icon: Icon, children }: { icon?: typeof BellIcon; children: ReactNode }) {
  return (
    <span className="bg-muted inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 align-middle text-xs font-medium whitespace-nowrap">
      {Icon && <Icon className="size-3.5" />}
      {children}
    </span>
  )
}

function StatusRow({ ok, warn, title, children }: { ok: boolean; warn?: boolean; title: string; children: ReactNode }) {
  const Icon = ok ? CheckCircle2Icon : warn ? TriangleAlertIcon : CircleDashedIcon
  return (
    <div className="flex gap-3 rounded-lg border p-3">
      <Icon className={cn("mt-0.5 size-5 shrink-0", ok ? "text-emerald-600" : warn ? "text-amber-600" : "text-muted-foreground")} />
      <div className="min-w-0 text-sm">
        <p className="font-medium">{title}</p>
        <p className="text-muted-foreground text-xs">{children}</p>
      </div>
    </div>
  )
}

/** A mock lock-screen notification, so it's clear what will show up. */
function Preview({ title, body, when }: { title: string; body: string; when: string }) {
  return (
    <div className="flex gap-3 rounded-2xl border bg-white/80 p-3 shadow-sm backdrop-blur">
      <img src="/admin/icon-192.png" alt="" className="size-9 shrink-0 rounded-lg" />
      <div className="min-w-0 flex-1 text-[13px] leading-snug">
        <div className="flex items-baseline justify-between gap-2">
          <p className="truncate font-semibold">{title}</p>
          <span className="text-muted-foreground shrink-0 text-[11px]">{when}</span>
        </div>
        <p className="text-muted-foreground line-clamp-2">{body}</p>
      </div>
    </div>
  )
}

function Guide({ initial, url }: { initial: Platform; url: string }) {
  const [tab, setTab] = useState<Platform>(initial)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><SmartphoneIcon className="size-4" />How to put it on your phone</CardTitle>
        <CardDescription>Takes about a minute. There's no App Store download and it's free. Each admin does this on their own phone.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed p-3 text-sm">
          <span className="text-muted-foreground">Open this link on your phone:</span>
          <code className="bg-muted rounded px-1.5 py-0.5 text-xs break-all">{url}</code>
          <CopyButton value={url} label="Copy link" />
        </div>
        <PillTabs
          id="phone-guide"
          value={tab}
          onChange={setTab}
          options={[
            { value: "iphone", label: "iPhone / iPad" },
            { value: "android", label: "Android" },
            { value: "computer", label: "Computer" },
          ]}
        />
        {tab === "iphone" && (
          <ol className="space-y-3">
            <Step n={1}>On your iPhone, open <strong>Safari</strong> and go to the link above. Sign in.</Step>
            <Step n={2}>Tap the <Key icon={ShareIcon}>Share</Key> button. It's at the bottom of the screen (top right on iPad, or behind <Key>•••</Key> on newer iPhones).</Step>
            <Step n={3}>Scroll down and tap <Key icon={SquarePlusIcon}>Add to Home Screen</Key>. If you don't see it, tap <Key>View More</Key> first.</Step>
            <Step n={4}>If there's an <strong>Open as Web App</strong> switch, leave it on. Then tap <Key>Add</Key>.</Step>
            <Step n={5}>Close Safari and open the new green <strong>Footy Up</strong> icon on your home screen. Sign in once more, because the home-screen app keeps its own sign-in.</Step>
            <Step n={6}>Open the menu, go to <strong>Phone &amp; alerts</strong>, tap <Key icon={BellIcon}>Turn on notifications</Key> and choose <Key>Allow</Key>.</Step>
          </ol>
        )}
        {tab === "iphone" && (
          <Notice tone="info" icon={SmartphoneIcon}>
            On iPhone, notifications only work from the home-screen icon, not from a Safari tab. You need iOS 16.4 or newer (Settings → General → About → iOS Version).
          </Notice>
        )}
        {tab === "android" && (
          <ol className="space-y-3">
            <Step n={1}>On your Android phone, open <strong>Chrome</strong> and go to the link above. Sign in.</Step>
            <Step n={2}>Tap the <Key icon={DownloadIcon}>Install app</Key> button on this page. If it's not there, tap Chrome's <Key icon={EllipsisVerticalIcon}>menu</Key> (top right), then <Key>Add to Home screen</Key> → <Key>Install</Key>.</Step>
            <Step n={3}>Open <strong>Footy Up</strong> from your home screen or app drawer.</Step>
            <Step n={4}>Go to <strong>Phone &amp; alerts</strong>, tap <Key icon={BellIcon}>Turn on notifications</Key> and choose <Key>Allow</Key>.</Step>
          </ol>
        )}
        {tab === "computer" && (
          <ol className="space-y-3">
            <Step n={1}><strong>Chrome or Edge:</strong> click the install icon <Key icon={DownloadIcon}>Install</Key> at the right end of the address bar, or use the <Key icon={DownloadIcon}>Install app</Key> button on this page. <strong>Mac Safari:</strong> File → <Key>Add to Dock</Key>.</Step>
            <Step n={2}>Tap <Key icon={BellIcon}>Turn on notifications</Key> above and choose <Key>Allow</Key>.</Step>
            <Step n={3}>That's it. On a computer, notifications also work from a normal browser tab, as long as the browser is open.</Step>
          </ol>
        )}
      </CardContent>
    </Card>
  )
}

export function Phone({ api, onExpired }: { api: Api; onExpired: () => void }) {
  const [devices, setDevices] = useState<PushDevice[] | null>(null)
  const [endpoint, setEndpoint] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [installable, setInstallable] = useState(canPromptInstall)
  const [perm, setPerm] = useState(permission)
  const device = platform()
  const installed = isInstalled()
  const url = `${location.origin}/admin/`

  useEffect(() => onInstallChange(() => setInstallable(canPromptInstall())), [])

  const load = useCallback(async () => {
    setError(null)
    try {
      const [{ devices }, sub] = await Promise.all([api<{ devices: PushDevice[] }>("push"), currentSubscription()])
      setDevices(devices)
      setEndpoint(sub?.endpoint ?? null)
      setPerm(permission())
    } catch (err) {
      if (err instanceof SessionExpired) onExpired()
      else setError((err as Error).message)
    }
  }, [api, onExpired])

  useEffect(() => {
    void load()
  }, [load])

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key)
    setMsg(null)
    try {
      await fn()
    } catch (err) {
      if (err instanceof SessionExpired) return onExpired()
      setMsg({ tone: "error", text: (err as Error).message })
    } finally {
      setBusy(null)
      setPerm(permission())
    }
  }

  const turnOn = () =>
    run("on", async () => {
      setDevices(await enablePush(api))
      setEndpoint((await currentSubscription())?.endpoint ?? null)
      setMsg({ tone: "success", text: "Notifications are on for this device. Send yourself a test below to check." })
    })
  const turnOff = () =>
    run("off", async () => {
      setDevices(await disablePush(api))
      setEndpoint(null)
      setMsg({ tone: "success", text: "Notifications are off for this device." })
    })
  const test = (id: string) =>
    run(`test:${id}`, async () => {
      await api("push-test", { id })
      setMsg({ tone: "success", text: "Test sent. It should arrive within a few seconds." })
    })
  const remove = (id: string) =>
    run(`remove:${id}`, async () => {
      setDevices((await api<{ devices: PushDevice[] }>("push-remove", { id })).devices)
    })
  const setPref = (d: PushDevice, key: keyof PushPrefs, value: boolean) =>
    run(`pref:${d.id}`, async () => {
      setDevices((await api<{ devices: PushDevice[] }>("push-update", { id: d.id, prefs: { ...d.prefs, [key]: value } })).devices)
    })

  const thisDevice = devices?.find((d) => d.endpoint === endpoint) ?? null
  const needsHomeScreen = device === "iphone" && !installed
  const notifState = thisDevice ? "on" : needsHomeScreen ? "home" : perm === "denied" ? "blocked" : !pushSupported() ? "unsupported" : "off"

  return (
    <div className="space-y-6">
      <PageHeader
        title="Phone app & notifications"
        description="Put the dashboard on your phone's home screen and get a notification the moment a family registers, joins a waitlist or asks about private training."
      />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><BellRingIcon className="size-4" />This device</CardTitle>
            <CardDescription>You're on {device === "iphone" ? "an iPhone or iPad" : device === "android" ? "an Android phone" : "a computer"}.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <StatusRow ok={installed} title={installed ? "Opened from your home screen" : "Not on your home screen yet"}>
                {installed ? "You're using the app version." : device === "computer" ? "Optional on a computer." : "Follow the steps below."}
              </StatusRow>
              <StatusRow ok={notifState === "on"} warn={notifState === "blocked"} title={{ on: "Notifications on", off: "Notifications off", blocked: "Notifications blocked", home: "Add to home screen first", unsupported: "Notifications not available" }[notifState]}>
                {{
                  on: "This device will be notified.",
                  off: "Tap the button below to turn them on.",
                  blocked: "Allow them in your settings (see below).",
                  home: "iPhone only allows notifications from the home-screen app.",
                  unsupported: "This browser can't show notifications.",
                }[notifState]}
              </StatusRow>
            </div>

            {msg && <Notice tone={msg.tone === "success" ? "success" : "error"}>{msg.text}</Notice>}

            {notifState === "home" && (
              <Notice tone="warning" icon={SmartphoneIcon} title="One step first: add Footy Up to your home screen">
                Follow the iPhone steps below, then open Footy Up from your home screen and come back to this page to turn on notifications.
              </Notice>
            )}
            {notifState === "blocked" && (
              <Notice tone="warning" icon={ShieldAlertIcon} title="Notifications are blocked for this app">
                Turn them back on in your settings (see “Not getting notifications?” below), then reopen this page.
              </Notice>
            )}
            {notifState === "unsupported" && (
              <Notice tone="warning" icon={TriangleAlertIcon} title="This browser can't show notifications">
                {device === "iphone" ? "Update to iOS 16.4 or newer, then add Footy Up to your home screen." : "Try Chrome, Edge, Safari or Firefox."}
              </Notice>
            )}

            <div className="flex flex-wrap gap-2">
              {installable && !installed && (
                <Button variant="outline" onClick={() => void promptInstall()}>
                  <DownloadIcon /> Install app
                </Button>
              )}
              {notifState === "off" && (
                <Button onClick={turnOn} disabled={busy !== null}>
                  {busy === "on" ? <Spinner /> : <BellIcon />} Turn on notifications
                </Button>
              )}
              {notifState === "on" && thisDevice && (
                <>
                  <Button onClick={() => test(thisDevice.id)} disabled={busy !== null}>
                    {busy === `test:${thisDevice.id}` ? <Spinner /> : <BellRingIcon />} Send a test notification
                  </Button>
                  <Button variant="outline" onClick={turnOff} disabled={busy !== null}>
                    {busy === "off" ? <Spinner /> : <BellOffIcon />} Turn off on this device
                  </Button>
                </>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="bg-gradient-to-br from-emerald-50 to-sky-50">
          <CardHeader>
            <CardTitle className="text-base">What you'll see</CardTitle>
            <CardDescription>Tap a notification to open the right page.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            <Preview title="New registration" body="Alex Rivera · Tabor Academy – Week 1 · $450" when="now" />
            <Preview title="New waitlist signup" body="Pat Lee · Middlesex School – Week 2 · 2 spots" when="12m ago" />
            <Preview title="New private training request" body="Sam Fox · Kai, age 9" when="1h ago" />
            <Preview title="Your Footy Up morning summary" body="Yesterday: 4 registrations · $1,800 collected. 2 training requests still need a reply." when="7:00 AM" />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><BellIcon className="size-4" />Your devices</CardTitle>
          <CardDescription>Choose what each device is notified about. Other admins set up their own phones.</CardDescription>
        </CardHeader>
        <CardContent>
          {error && !devices ? (
            <ErrorState message={error} onRetry={load} />
          ) : !devices ? (
            <Skeleton className="h-32 rounded-lg" />
          ) : devices.length === 0 ? (
            <p className="text-muted-foreground rounded-lg border border-dashed p-6 text-center text-sm">No devices yet. Turn on notifications on your phone to see it here.</p>
          ) : (
            <div className="space-y-3">
              {devices.map((d) => {
                const DeviceIcon = /iPhone|iPad|Android/.test(d.device ?? "") ? SmartphoneIcon : LaptopIcon
                return (
                  <div key={d.id} className="rounded-lg border p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <DeviceIcon className="text-muted-foreground size-5 shrink-0" />
                        <div className="min-w-0">
                          <p className="flex items-center gap-2 text-sm font-medium">
                            {d.device ?? "Device"}
                            {d.endpoint === endpoint && <Badge variant="success-light">This device</Badge>}
                          </p>
                          <p className="text-muted-foreground text-xs">
                            Added {dateTime(d.createdAt)}
                            {d.lastSentAt ? ` · last notified ${dateTime(d.lastSentAt)}` : ""}
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <Button variant="outline" size="sm" onClick={() => test(d.id)} disabled={busy !== null}>
                          {busy === `test:${d.id}` ? <Spinner /> : <BellRingIcon />} Test
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => remove(d.id)} disabled={busy !== null} aria-label={`Remove ${d.device ?? "device"}`}>
                          <Trash2Icon />
                        </Button>
                      </div>
                    </div>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      {TOPICS.map((t) => (
                        <label key={t.key} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
                          <span className="flex min-w-0 items-center gap-2.5 text-sm">
                            <t.icon className="text-muted-foreground size-4 shrink-0" />
                            <span className="min-w-0">
                              <span className="block font-medium">{t.label}</span>
                              <span className="text-muted-foreground block text-xs">{t.hint}</span>
                            </span>
                          </span>
                          <Switch checked={d.prefs[t.key]} onCheckedChange={(v) => setPref(d, t.key, v)} disabled={busy !== null} aria-label={t.label} />
                        </label>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Guide initial={device} url={url} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Not getting notifications?</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm md:grid-cols-2">
          <div className="space-y-1">
            <p className="font-medium">iPhone</p>
            <p className="text-muted-foreground">Settings → Notifications → <strong>Footy Up</strong> → turn on Allow Notifications. Also check that a Focus or Do Not Disturb isn't on. Notifications only work from the home-screen icon.</p>
          </div>
          <div className="space-y-1">
            <p className="font-medium">Android</p>
            <p className="text-muted-foreground">Settings → Apps → <strong>Footy Up</strong> (or Chrome) → Notifications → allow. Some phones' battery savers delay notifications. Allow Footy Up to run in the background.</p>
          </div>
          <div className="space-y-1">
            <p className="font-medium">Computer</p>
            <p className="text-muted-foreground">Click the icon to the left of the web address → Notifications → Allow, then reload. On a Mac, also check System Settings → Notifications → your browser.</p>
          </div>
          <div className="space-y-1">
            <p className="font-medium">Good to know</p>
            <p className="text-muted-foreground">Signing out doesn't stop notifications on a device. Use “Turn off” or the bin icon. Notifications show family names on your lock screen. To hide them, set iPhone Settings → Notifications → Show Previews to “When Unlocked”.</p>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
