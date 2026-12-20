import { useQuery } from "@tanstack/react-query"
import { Eye } from "lucide-react"
import { useEffect, useId, useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PaginationFooter } from "@/components/ui/pagination-footer"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { SkeletonTable } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { AuditLogEntry } from "@/lib/generated/api"
import { adminGetAuditLogOptions, adminListAuditLogsOptions } from "@/lib/generated/api/@tanstack/react-query.gen"

const PAGE_SIZE = 50

function toEndOfDayUtcIso(dateValue: string): string | undefined {
  const trimmed = dateValue.trim()
  if (!trimmed) return undefined
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T23:59:59.999Z`
  }
  return trimmed
}

export function AuditLogTable() {
  const [page, setPage] = useState(1)
  const [searchInput, setSearchInput] = useState("")
  const [actionInput, setActionInput] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const [debouncedAction, setDebouncedAction] = useState("")
  const [endDate, setEndDate] = useState("")
  const [inspectedLogId, setInspectedLogId] = useState<string | null>(null)

  const tableHeadingId = useId()
  const searchId = useId()
  const actionId = useId()
  const endDateId = useId()

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
      setDebouncedAction(actionInput.trim())
    }, 150)
    return () => clearTimeout(timer)
  }, [searchInput, actionInput])

  const {
    data: auditLogPage,
    isLoading,
    isError,
  } = useQuery(
    adminListAuditLogsOptions({
      query: {
        currentPage: page,
        pageSize: PAGE_SIZE,
        searchString: debouncedSearch || undefined,
        action: debouncedAction || undefined,
        end_date: toEndOfDayUtcIso(endDate),
      },
    }),
  )

  const { data: inspectedLog, isLoading: isInspectLoading } = useQuery({
    ...adminGetAuditLogOptions({ path: { log_id: inspectedLogId ?? "" } }),
    enabled: Boolean(inspectedLogId),
  })

  const total = auditLogPage?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <Card>
      <CardHeader>
        <CardTitle id={tableHeadingId}>Audit log ({total})</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <search aria-label="Filter audit logs" className="grid gap-3 md:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor={searchId}>Search</Label>
            <Input
              id={searchId}
              placeholder="Search"
              value={searchInput}
              onChange={(event) => {
                setSearchInput(event.target.value)
                setPage(1)
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={actionId}>Action</Label>
            <Input
              id={actionId}
              placeholder="Action"
              value={actionInput}
              onChange={(event) => {
                setActionInput(event.target.value)
                setPage(1)
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={endDateId}>Created on or before (UTC)</Label>
            <Input
              id={endDateId}
              type="date"
              value={endDate}
              onChange={(event) => {
                setEndDate(event.target.value)
                setPage(1)
              }}
            />
          </div>
        </search>

        {isLoading && <SkeletonTable rows={6} />}
        {!isLoading && (isError || !auditLogPage) && <p className="text-muted-foreground">We could not load audit logs.</p>}
        {!isLoading && !isError && auditLogPage && (
          <>
            <section aria-labelledby={tableHeadingId} className="overflow-x-auto">
              <AuditLogEntries entries={auditLogPage.items ?? []} onInspect={setInspectedLogId} />
            </section>
            <PaginationFooter page={page} totalPages={totalPages} total={total} onPageChange={setPage} />
          </>
        )}
      </CardContent>

      <Sheet open={inspectedLogId !== null} onOpenChange={(open) => !open && setInspectedLogId(null)}>
        <SheetContent className="overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>Audit Entry Details</SheetTitle>
            <SheetDescription>{inspectedLog?.action ?? inspectedLogId}</SheetDescription>
          </SheetHeader>
          <div className="mt-6 space-y-4 text-sm">
            {isInspectLoading && <p className="text-muted-foreground">Loading audit entry...</p>}
            {!isInspectLoading && inspectedLog && (
              <>
                <dl className="grid gap-3 rounded-lg border border-border/60 bg-muted/20 p-4">
                  <div>
                    <dt className="text-xs text-muted-foreground">Action</dt>
                    <dd className="font-medium">{inspectedLog.action}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Actor</dt>
                    <dd>
                      {inspectedLog.actorEmail ?? "System"}
                      {inspectedLog.actorId ? ` (${inspectedLog.actorId})` : ""}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Target</dt>
                    <dd>
                      {inspectedLog.targetType ? `${inspectedLog.targetType}: ` : ""}
                      {inspectedLog.targetLabel ?? inspectedLog.targetId ?? "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">IP Address</dt>
                    <dd className="font-mono text-xs">{inspectedLog.ipAddress ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">User Agent</dt>
                    <dd className="break-words text-xs text-muted-foreground">{inspectedLog.userAgent ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Timestamp</dt>
                    <dd>{new Date(inspectedLog.createdAt).toLocaleString()}</dd>
                  </div>
                </dl>
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Details JSON</p>
                  <pre className="overflow-x-auto rounded-lg border border-border/60 bg-muted/40 p-3 font-mono text-xs">{JSON.stringify(inspectedLog.details ?? {}, null, 2)}</pre>
                </div>
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </Card>
  )
}

interface AuditLogEntriesProps {
  entries: AuditLogEntry[]
  onInspect: (logId: string) => void
}

function AuditLogEntries({ entries, onInspect }: Readonly<AuditLogEntriesProps>) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Action</TableHead>
          <TableHead>Actor</TableHead>
          <TableHead>Target</TableHead>
          <TableHead>Created</TableHead>
          <TableHead className="text-right">Details</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {entries.length === 0 && (
          <TableRow>
            <TableCell colSpan={5} className="text-center text-muted-foreground">
              No audit entries found.
            </TableCell>
          </TableRow>
        )}
        {entries.map((entry) => (
          <TableRow key={entry.id}>
            <TableCell className="font-medium">{entry.action}</TableCell>
            <TableCell className="text-muted-foreground">{entry.actorEmail ?? entry.actorId ?? "System"}</TableCell>
            <TableCell className="text-muted-foreground">{entry.targetLabel ?? entry.targetId ?? "-"}</TableCell>
            <TableCell className="text-muted-foreground">{new Date(entry.createdAt).toLocaleString()}</TableCell>
            <TableCell className="text-right">
              <Button type="button" variant="outline" size="sm" onClick={() => onInspect(entry.id)}>
                <Eye className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Inspect
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
