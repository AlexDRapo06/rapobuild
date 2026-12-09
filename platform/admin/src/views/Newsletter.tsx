import { useCallback, useMemo, useState } from "react"
import { CheckIcon, DownloadIcon, GraduationCapIcon, HeartHandshakeIcon, LinkIcon, NewspaperIcon, SearchIcon, UserRoundIcon, UsersIcon } from "lucide-react"

import type { Api } from "../api"
import { downloadCsv, stamp, type Column } from "../csv"
import { dateOnly, dateTime } from "../format"
import type { NewsletterSignup } from "../types"
import { useLoad } from "../useLoad"
import { StatCard } from "@/components/app/stat-card"
import { usePager } from "@/components/app/pager"
import { EmptyState, ErrorState, NameAvatar, PageHeader, TableSkeleton } from "@/components/app/states"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"

const ROLE_LABEL: Record<NewsletterSignup["role"], string> = { coach: "Coach", player: "Player", parent: "Parent" }
const ROLE_BADGE = { coach: "info-light", player: "success-light", parent: "warning-light" } as const

const CSV: Column<NewsletterSignup>[] = [
  { header: "Name", value: (s) => s.name },
  { header: "Role", value: (s) => ROLE_LABEL[s.role] },
  { header: "Email", value: (s) => s.email },
  { header: "Phone", value: (s) => s.phone },
  { header: "Signed up", value: (s) => s.created_at },
]

const FILTERS = [
  { id: "", label: "Everyone" },
  { id: "coach", label: "Coaches" },
  { id: "player", label: "Players" },
  { id: "parent", label: "Parents" },
] as const

function RoleBadge({ role }: { role: NewsletterSignup["role"] }) {
  return <Badge variant={ROLE_BADGE[role]}>{ROLE_LABEL[role]}</Badge>
}

export function Newsletter({ api, onExpired, refreshKey }: { api: Api; onExpired: () => void; refreshKey: number }) {
  const load = useCallback(() => api<{ signups: NewsletterSignup[] }>("newsletter"), [api])
  const { data, error, loading, reload } = useLoad(load, onExpired, refreshKey)
  const [search, setSearch] = useState("")
  const [role, setRole] = useState<"" | NewsletterSignup["role"]>("")
  const [copied, setCopied] = useState(false)

  const rows = data?.signups ?? []
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter((s) => {
      if (role && s.role !== role) return false
      if (q && ![s.name ?? "", s.email, s.phone ?? ""].some((v) => v.toLowerCase().includes(q))) return false
      return true
    })
  }, [rows, search, role])
  const { rows: visible, pager } = usePager(filtered, "newsletter", `${search}|${role}`)
  const counts = {
    total: rows.length,
    coach: rows.filter((s) => s.role === "coach").length,
    player: rows.filter((s) => s.role === "player").length,
    parent: rows.filter((s) => s.role === "parent").length,
  }

  const link = `${window.location.origin}/#newsletter`
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt("Copy the sign-up link:", link)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Newsletter"
        description="Coaches, players and parents who signed up for collegiate combine updates on the website. Their name, email and phone land here automatically."
        actions={
          <>
            <Button variant="outline" onClick={copyLink}>{copied ? <CheckIcon /> : <LinkIcon />} {copied ? "Link copied" : "Copy sign-up link"}</Button>
            <Button disabled={!filtered.length} onClick={() => downloadCsv(`footyup-newsletter-${stamp()}.csv`, CSV, filtered)}><DownloadIcon /> Export CSV</Button>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="All sign-ups" value={counts.total} icon={UsersIcon} tone="brand" />
        <StatCard label="Coaches" value={counts.coach} icon={GraduationCapIcon} tone="info" />
        <StatCard label="Players" value={counts.player} icon={UserRoundIcon} />
        <StatCard label="Parents" value={counts.parent} icon={HeartHandshakeIcon} tone="warning" />
      </div>

      <Card className="gap-0 overflow-hidden py-0">
        <div className="flex flex-col gap-2 border-b p-4 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
            <Input className="pl-9" placeholder="Search name, email or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div role="group" aria-label="Show" className="bg-muted inline-flex rounded-lg p-1">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={role === f.id}
                onClick={() => setRole(f.id)}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                  role === f.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {f.label}
                <span className="text-muted-foreground ml-1.5 tabular-nums">{f.id ? counts[f.id] : counts.total}</span>
              </button>
            ))}
          </div>
        </div>
        {loading && !data ? <TableSkeleton /> : error && !data ? <ErrorState message={error} onRetry={reload} /> : filtered.length === 0 ? (
          <EmptyState
            icon={NewspaperIcon}
            title={rows.length ? "Nobody matches this search" : "No sign-ups yet"}
            action={!rows.length ? <Button variant="outline" onClick={copyLink}><LinkIcon /> Copy sign-up link</Button> : undefined}
          >
            {!rows.length && "Share the sign-up link with coaches, players and parents. Everyone who signs up shows up here."}
          </EmptyState>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Name</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead className="hidden md:table-cell">Email</TableHead>
                  <TableHead className="hidden sm:table-cell">Phone</TableHead>
                  <TableHead className="hidden lg:table-cell">Signed up</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <NameAvatar name={s.name ?? s.email} />
                        <div className="min-w-0">
                          <p className="truncate font-medium">{s.name ?? "—"}</p>
                          <p className="text-muted-foreground truncate text-xs md:hidden">{s.email}</p>
                          {s.phone && <a href={`tel:${s.phone}`} className="text-muted-foreground block truncate text-xs sm:hidden">{s.phone}</a>}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell><RoleBadge role={s.role} /></TableCell>
                    <TableCell className="hidden md:table-cell"><span className="select-all">{s.email}</span></TableCell>
                    <TableCell className="hidden sm:table-cell tabular-nums">
                      {s.phone ? <a href={`tel:${s.phone}`} className="hover:underline">{s.phone}</a> : <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden lg:table-cell" title={dateTime(s.created_at)}>{dateOnly(s.created_at)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {pager}
          </>
        )}
      </Card>
    </div>
  )
}
