import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { createQueueEventStream } from "litestar-vite-plugin/helpers"
import { AlertTriangle, Play, Radio, RefreshCw } from "lucide-react"
import { useEffect, useId, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { isTerminalQueueEvent, QueueStatusBadge, queueEventStatus } from "@/components/queues/queue-status-badge"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { PageContainer, PageHeader, PageSection } from "@/components/ui/page-layout"
import { PaginationFooter } from "@/components/ui/pagination-footer"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SkeletonTable } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { extractApiErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/lib/auth"
import { enqueueTeamSummaryReportMutation, listMyQueueTasksOptions, listMyQueueTasksQueryKey, listTeamsOptions } from "@/lib/generated/api/@tanstack/react-query.gen"
import type { QueueEvent } from "@/lib/generated/channels"

export const Route = createFileRoute("/_app/tasks/")({
  component: TasksPage,
})

const PAGE_LIMIT = 20
const MAX_ACTIVE_STREAMS = 5
const ACTIVE_STATUSES = new Set(["pending", "queued", "scheduled", "running", "in_progress"])

interface LiveTaskState {
  status: string
  message?: string | null
  progressCurrent?: number | null
  progressTotal?: number | null
}

function TasksPage() {
  const queryClient = useQueryClient()
  const currentTeam = useAuthStore((state) => state.currentTeam)
  const [offset, setOffset] = useState(0)
  const [selectedTeamId, setSelectedTeamId] = useState<string>(currentTeam?.id ?? "")
  const [trackedTaskIds, setTrackedTaskIds] = useState<string[]>([])
  const [liveByTaskId, setLiveByTaskId] = useState<Record<string, LiveTaskState>>({})
  const [streamDenied, setStreamDenied] = useState(false)
  const [connectedCount, setConnectedCount] = useState(0)
  const teamSelectId = useId()
  const tableHeadingId = useId()
  const connectedIdsRef = useRef<Set<string>>(new Set())

  const { data: teamPage } = useQuery(listTeamsOptions({ query: { pageSize: 50 } }))
  const teams = teamPage?.items ?? []

  useEffect(() => {
    if (!selectedTeamId && (currentTeam?.id || teams[0]?.id)) {
      setSelectedTeamId(currentTeam?.id ?? teams[0]?.id ?? "")
    }
  }, [currentTeam?.id, teams, selectedTeamId])

  const {
    data: taskPage,
    isLoading,
    isError,
    isFetching,
    refetch,
  } = useQuery(
    listMyQueueTasksOptions({
      query: {
        limit: PAGE_LIMIT,
        offset,
      },
    }),
  )

  const enqueueReport = useMutation({
    ...enqueueTeamSummaryReportMutation(),
    onSuccess: (task) => {
      setTrackedTaskIds((previous) => (previous.includes(task.taskId) ? previous : [task.taskId, ...previous].slice(0, MAX_ACTIVE_STREAMS)))
      void queryClient.invalidateQueries({ queryKey: listMyQueueTasksQueryKey() })
      toast.success(`Queued summary report (${task.taskId})`)
    },
    onError: (error) => {
      toast.error("Unable to queue team report", {
        description: extractApiErrorMessage(error, "Try again later"),
      })
    },
  })

  const tasks = taskPage?.items ?? []

  const activeTaskIds = useMemo(() => {
    const ids = new Set<string>()
    for (const task of tasks) {
      if (ACTIVE_STATUSES.has(task.status.toLowerCase())) {
        ids.add(task.taskId)
      }
    }
    for (const trackedId of trackedTaskIds) {
      const matched = tasks.find((task) => task.taskId === trackedId)
      if (!matched || ACTIVE_STATUSES.has(matched.status.toLowerCase())) {
        ids.add(trackedId)
      }
    }
    return Array.from(ids).slice(0, MAX_ACTIVE_STREAMS)
  }, [tasks, trackedTaskIds])

  const activeTaskKey = activeTaskIds.join("|")

  useEffect(() => {
    const ids = activeTaskKey ? activeTaskKey.split("|") : []
    connectedIdsRef.current.clear()
    setConnectedCount(0)
    if (ids.length === 0) {
      return
    }
    setStreamDenied(false)

    const streams = ids.map((taskId) => {
      const stream = createQueueEventStream<QueueEvent>({
        scope: "task",
        taskId,
        basePath: "/api/queues/events",
        onEvent: (event) => {
          setLiveByTaskId((current) => ({
            ...current,
            [taskId]: {
              status: queueEventStatus(event),
              message: event.message,
              progressCurrent: event.progressCurrent,
              progressTotal: event.progressTotal,
            },
          }))
          if (isTerminalQueueEvent(event)) {
            setTrackedTaskIds((current) => current.filter((id) => id !== taskId))
            void queryClient.invalidateQueries({ queryKey: listMyQueueTasksQueryKey() })
          }
        },
        onHealthChange: (healthy) => {
          if (healthy) {
            connectedIdsRef.current.add(taskId)
            setStreamDenied(false)
          } else {
            connectedIdsRef.current.delete(taskId)
          }
          setConnectedCount(connectedIdsRef.current.size)
        },
        shouldReconnect: (closeCode) => {
          if (closeCode === 403 || closeCode === 4003) {
            setStreamDenied(true)
            connectedIdsRef.current.delete(taskId)
            setConnectedCount(connectedIdsRef.current.size)
            return false
          }
          return true
        },
      })
      stream.connect()
      return stream
    })

    return () => {
      for (const stream of streams) {
        stream.dispose()
      }
      connectedIdsRef.current.clear()
      setConnectedCount(0)
    }
  }, [activeTaskKey, queryClient])

  const total = taskPage?.total ?? 0
  const currentPage = Math.floor(offset / PAGE_LIMIT) + 1
  const totalPages = Math.max(1, Math.ceil(total / PAGE_LIMIT))

  const handleRunReport = () => {
    if (!selectedTeamId) {
      toast.error("Select a team first")
      return
    }
    enqueueReport.mutate({ path: { team_id: selectedTeamId } })
  }

  return (
    <PageContainer className="flex-1 space-y-8">
      <PageHeader
        eyebrow="Workspace"
        title="Tasks & Reports"
        description="Track your queued background jobs in real time and trigger team summary reports."
        actions={
          <Button type="button" variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      <PageSection>
        <Card>
          <CardHeader>
            <CardTitle>Run Team Summary Report</CardTitle>
            <CardDescription>Enqueue an asynchronous summary report for any team you belong to and track progress live.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="w-full space-y-2 sm:max-w-xs">
              <Label htmlFor={teamSelectId}>Team</Label>
              <Select value={selectedTeamId} onValueChange={setSelectedTeamId} disabled={teams.length === 0 || enqueueReport.isPending}>
                <SelectTrigger id={teamSelectId}>
                  <SelectValue placeholder={teams.length === 0 ? "No teams available" : "Select a team"} />
                </SelectTrigger>
                <SelectContent>
                  {teams.map((team) => (
                    <SelectItem key={team.id} value={team.id}>
                      {team.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button type="button" onClick={handleRunReport} disabled={!selectedTeamId || enqueueReport.isPending}>
              <Play className="mr-2 h-4 w-4" aria-hidden="true" />
              {enqueueReport.isPending ? "Queueing..." : "Run Team Summary Report"}
            </Button>
          </CardContent>
        </Card>
      </PageSection>

      <PageSection delay={0.05}>
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle id={tableHeadingId}>My Background Tasks</CardTitle>
              <CardDescription>Live task-scoped WebSocket updates activate automatically while your jobs are in flight.</CardDescription>
            </div>
            <Badge variant={connectedCount > 0 ? "default" : "outline"} className="gap-1.5">
              <Radio className="h-3 w-3" aria-hidden="true" />
              {connectedCount > 0 ? `Streaming ${connectedCount} active task${connectedCount === 1 ? "" : "s"}` : "Idle"}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            {streamDenied && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                <AlertDescription>Live task stream authorization failed. Use the Refresh button to check task status.</AlertDescription>
              </Alert>
            )}

            {isLoading && <SkeletonTable rows={5} />}
            {!isLoading && (isError || !taskPage) && <p className="text-sm text-muted-foreground">We could not load your background tasks.</p>}
            {!isLoading && !isError && taskPage && (
              <>
                <section aria-labelledby={tableHeadingId} className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Task</TableHead>
                        <TableHead>Queue</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Created</TableHead>
                        <TableHead>Completed</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {tasks.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={5} className="text-center text-muted-foreground">
                            No background tasks queued yet. Run a team summary report above to see live progress.
                          </TableCell>
                        </TableRow>
                      )}
                      {tasks.map((task) => {
                        const live = liveByTaskId[task.taskId]
                        const displayStatus = live?.status ?? task.status
                        const hasProgress = typeof live?.progressCurrent === "number" && typeof live?.progressTotal === "number" && live.progressTotal > 0
                        const metadataEntries = Object.entries(task.metadata ?? {}).filter(([, value]) => value !== null && value !== undefined)
                        return (
                          <TableRow key={task.taskId}>
                            <TableCell>
                              <div className="font-medium">{task.taskName}</div>
                              <div className="font-mono text-xs text-muted-foreground">{task.taskId}</div>
                              {hasProgress && (
                                <div className="text-xs text-muted-foreground">
                                  Progress: {live.progressCurrent} / {live.progressTotal}
                                </div>
                              )}
                              {live?.message && <div className="text-xs text-muted-foreground">{live.message}</div>}
                              {task.error && <div className="text-xs text-destructive">{task.error}</div>}
                              {metadataEntries.length > 0 && (
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {metadataEntries.slice(0, 3).map(([key, value]) => (
                                    <Badge key={key} variant="outline" className="text-[11px] font-normal">
                                      {key}: {String(value)}
                                    </Badge>
                                  ))}
                                </div>
                              )}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline">{task.queue}</Badge>
                            </TableCell>
                            <TableCell>
                              <QueueStatusBadge status={displayStatus} />
                            </TableCell>
                            <TableCell className="text-muted-foreground">{task.createdAt ? new Date(task.createdAt).toLocaleString() : "—"}</TableCell>
                            <TableCell className="text-muted-foreground">{task.completedAt ? new Date(task.completedAt).toLocaleString() : "—"}</TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                </section>

                <PaginationFooter page={currentPage} totalPages={totalPages} total={total} onPageChange={(nextPage) => setOffset((nextPage - 1) * PAGE_LIMIT)} />
              </>
            )}
          </CardContent>
        </Card>
      </PageSection>
    </PageContainer>
  )
}
