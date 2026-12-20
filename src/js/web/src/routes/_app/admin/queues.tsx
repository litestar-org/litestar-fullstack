import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Ban, RefreshCw } from "lucide-react"
import { useCallback, useEffect, useId, useState } from "react"
import { toast } from "sonner"
import { AdminNav } from "@/components/admin/admin-nav"
import { QueueActivityMonitor } from "@/components/queues/queue-activity-monitor"
import { isTerminalQueueEvent, QueueStatusBadge } from "@/components/queues/queue-status-badge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageContainer, PageHeader, PageSection } from "@/components/ui/page-layout"
import { PaginationFooter } from "@/components/ui/pagination-footer"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SkeletonTable } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { extractApiErrorMessage } from "@/lib/api-client"
import type { QueueTaskSummary } from "@/lib/generated/api"
import { adminCancelQueueTaskMutation, adminListQueueTasksOptions, adminListQueueTasksQueryKey } from "@/lib/generated/api/@tanstack/react-query.gen"
import type { QueueEvent } from "@/lib/generated/channels"

export const Route = createFileRoute("/_app/admin/queues")({
  component: AdminQueuesPage,
})

const PAGE_LIMIT = 25
const QUEUE_STATUS_OPTIONS = ["pending", "scheduled", "running", "completed", "failed", "cancelled", "expired"] as const
type QueueStatusOption = (typeof QUEUE_STATUS_OPTIONS)[number]
const CANCELLABLE_STATUSES = new Set(["pending", "queued", "scheduled", "running", "in_progress"])

function AdminQueuesPage() {
  const queryClient = useQueryClient()
  const [statusFilter, setStatusFilter] = useState<QueueStatusOption | "">("")
  const [queueInput, setQueueInput] = useState("")
  const [taskNameInput, setTaskNameInput] = useState("")
  const [debouncedQueue, setDebouncedQueue] = useState("")
  const [debouncedTaskName, setDebouncedTaskName] = useState("")
  const [offset, setOffset] = useState(0)
  const [taskToCancel, setTaskToCancel] = useState<QueueTaskSummary | null>(null)

  const tableHeadingId = useId()
  const statusId = useId()
  const queueId = useId()
  const taskNameId = useId()

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQueue(queueInput.trim())
      setDebouncedTaskName(taskNameInput.trim())
    }, 150)
    return () => clearTimeout(timer)
  }, [queueInput, taskNameInput])

  const {
    data: taskPage,
    isLoading,
    isError,
    isFetching,
    refetch,
  } = useQuery(
    adminListQueueTasksOptions({
      query: {
        status: statusFilter || undefined,
        queue: debouncedQueue || undefined,
        task_name: debouncedTaskName || undefined,
        limit: PAGE_LIMIT,
        offset,
      },
    }),
  )

  const cancelTask = useMutation({
    ...adminCancelQueueTaskMutation(),
    onSuccess: (cancellation) => {
      setTaskToCancel(null)
      void queryClient.invalidateQueries({ queryKey: adminListQueueTasksQueryKey() })
      toast.success(cancellation.cancelled ? `Cancelled task ${cancellation.taskId}` : `Task ${cancellation.taskId} could not be cancelled`)
    },
    onError: (error) => {
      toast.error("Unable to cancel task", {
        description: extractApiErrorMessage(error, "Try again later"),
      })
    },
  })

  const handleTaskEvent = useCallback(
    (event: QueueEvent) => {
      if (isTerminalQueueEvent(event)) {
        void queryClient.invalidateQueries({ queryKey: adminListQueueTasksQueryKey() })
      }
    },
    [queryClient],
  )

  const total = taskPage?.total ?? 0
  const currentPage = Math.floor(offset / PAGE_LIMIT) + 1
  const totalPages = Math.max(1, Math.ceil(total / PAGE_LIMIT))

  return (
    <PageContainer className="flex-1 space-y-8">
      <PageHeader eyebrow="Administration" title="Background Queues" description="Monitor live task activity and inspect or cancel queued tasks." />
      <AdminNav />

      <PageSection>
        <QueueActivityMonitor onTaskEvent={handleTaskEvent} />
      </PageSection>

      <PageSection delay={0.1}>
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle id={tableHeadingId}>Queue Tasks ({total})</CardTitle>
            <Button type="button" variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
              <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} aria-hidden="true" />
              Refresh
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            <search aria-label="Filter queue tasks" className="grid gap-3 md:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor={statusId}>Status</Label>
                <Select
                  value={statusFilter || "all"}
                  onValueChange={(value) => {
                    setStatusFilter(value === "all" ? "" : (value as QueueStatusOption))
                    setOffset(0)
                  }}
                >
                  <SelectTrigger id={statusId}>
                    <SelectValue placeholder="All statuses" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    {QUEUE_STATUS_OPTIONS.map((status) => (
                      <SelectItem key={status} value={status} className="capitalize">
                        {status}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={queueId}>Queue</Label>
                <Input
                  id={queueId}
                  placeholder="Filter by queue (e.g. default, emails)"
                  value={queueInput}
                  onChange={(event) => {
                    setQueueInput(event.target.value)
                    setOffset(0)
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={taskNameId}>Task name</Label>
                <Input
                  id={taskNameId}
                  placeholder="Filter by task name"
                  value={taskNameInput}
                  onChange={(event) => {
                    setTaskNameInput(event.target.value)
                    setOffset(0)
                  }}
                />
              </div>
            </search>

            {isLoading && <SkeletonTable rows={6} />}
            {!isLoading && (isError || !taskPage) && <p className="text-sm text-muted-foreground">We could not load queue tasks.</p>}
            {!isLoading && !isError && taskPage && (
              <>
                <section aria-labelledby={tableHeadingId} className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Task</TableHead>
                        <TableHead>Queue</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Retries</TableHead>
                        <TableHead>Created</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {taskPage.items.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={6} className="text-center text-muted-foreground">
                            No queue tasks found.
                          </TableCell>
                        </TableRow>
                      )}
                      {taskPage.items.map((task) => {
                        const canCancel = CANCELLABLE_STATUSES.has(task.status.toLowerCase())
                        return (
                          <TableRow key={task.taskId}>
                            <TableCell>
                              <div className="font-medium">{task.taskName}</div>
                              <div className="font-mono text-xs text-muted-foreground">{task.taskId}</div>
                              {task.error && <div className="text-xs text-destructive">{task.error}</div>}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline">{task.queue}</Badge>
                            </TableCell>
                            <TableCell>
                              <QueueStatusBadge status={task.status} />
                            </TableCell>
                            <TableCell className="text-muted-foreground">
                              {task.retryCount ?? 0} / {task.maxRetries ?? 0}
                            </TableCell>
                            <TableCell className="text-muted-foreground">{task.createdAt ? new Date(task.createdAt).toLocaleString() : "—"}</TableCell>
                            <TableCell className="text-right">
                              {canCancel && (
                                <Button type="button" variant="outline" size="sm" disabled={cancelTask.isPending} onClick={() => setTaskToCancel(task)}>
                                  <Ban className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                                  Cancel
                                </Button>
                              )}
                            </TableCell>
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

      <Dialog open={taskToCancel !== null} onOpenChange={(open) => !open && setTaskToCancel(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel queue task</DialogTitle>
            <DialogDescription>
              Cancel task <strong>{taskToCancel?.taskName}</strong> (<code className="font-mono text-xs">{taskToCancel?.taskId}</code>)?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setTaskToCancel(null)}>
              Keep running
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={cancelTask.isPending}
              onClick={() => taskToCancel && cancelTask.mutate({ path: { task_id: taskToCancel.taskId } })}
            >
              Confirm cancel task
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  )
}
