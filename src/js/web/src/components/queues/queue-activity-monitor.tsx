import { createQueueEventStream, type StreamGap } from "litestar-vite-plugin/helpers"
import { AlertTriangle, Pause, Play, Radio, Trash2, Wifi, WifiOff } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { QueueStatusBadge, queueEventStatus } from "@/components/queues/queue-status-badge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { CHANNEL_METADATA, type QueueEvent } from "@/lib/generated/channels"

const MAX_EVENTS = 100
const GLOBAL_QUEUE_CHANNEL = "api__queues__events__global" as const

export interface QueueActivityMonitorProps {
  basePath?: string
  onTaskEvent?: (event: QueueEvent) => void
  WebSocketCtor?: typeof WebSocket
  EventSourceCtor?: typeof EventSource
}

function extractEventSequence(event: QueueEvent): { stream: string; value: number } | undefined {
  const sequence = event.sequence
  if (typeof sequence !== "number" || !Number.isFinite(sequence)) {
    return undefined
  }
  if (event.taskId && event.attempt !== null && event.attempt !== undefined) {
    return { stream: `${event.taskId}:${event.attempt}`, value: sequence }
  }
  return { stream: event.queue || "default", value: sequence }
}

interface MonitorEventEntry {
  id: number
  payload: QueueEvent
}

interface ConnectionBadgeProps {
  isAuthDenied: boolean
  isHealthy: boolean
}

function ConnectionBadge({ isAuthDenied, isHealthy }: Readonly<ConnectionBadgeProps>) {
  if (isAuthDenied) {
    return (
      <Badge variant="destructive" className="gap-1">
        <WifiOff className="h-3 w-3" />
        Unauthorized
      </Badge>
    )
  }
  if (isHealthy) {
    return (
      <Badge variant="default" className="gap-1">
        <Wifi className="h-3 w-3" />
        Connected
      </Badge>
    )
  }
  return (
    <Badge variant="secondary" className="gap-1">
      <WifiOff className="h-3 w-3" />
      Reconnecting
    </Badge>
  )
}

export function QueueActivityMonitor({ basePath = "", onTaskEvent, WebSocketCtor, EventSourceCtor }: Readonly<QueueActivityMonitorProps>) {
  const [events, setEvents] = useState<MonitorEventEntry[]>([])
  const [isHealthy, setIsHealthy] = useState(false)
  const [isPaused, setIsPaused] = useState(false)
  const [isAuthDenied, setIsAuthDenied] = useState(false)
  const [gapWarning, setGapWarning] = useState<StreamGap | null>(null)
  const lastEventIdRef = useRef(0)

  const isPausedRef = useRef(isPaused)
  isPausedRef.current = isPaused

  const onTaskEventRef = useRef(onTaskEvent)
  onTaskEventRef.current = onTaskEvent

  useEffect(() => {
    setIsAuthDenied(false)
    const normalizedBase = basePath.endsWith("/") ? basePath.slice(0, -1) : basePath
    const stream = createQueueEventStream<QueueEvent>({
      scope: "global",
      basePath: `${normalizedBase}/api/queues/events`,
      WebSocketCtor,
      EventSourceCtor,
      onEvent: (event) => {
        if (!isPausedRef.current) {
          lastEventIdRef.current += 1
          const entry: MonitorEventEntry = { id: lastEventIdRef.current, payload: event }
          setEvents((shownEvents) => [entry, ...shownEvents].slice(0, MAX_EVENTS))
        }
        onTaskEventRef.current?.(event)
      },
      onHealthChange: (isStreamHealthy) => {
        setIsHealthy(isStreamHealthy)
        if (isStreamHealthy) {
          setIsAuthDenied(false)
        }
      },
      getSequence: extractEventSequence,
      onGap: (gap) => {
        setGapWarning(gap)
      },
      shouldReconnect: (closeCode) => {
        if (closeCode === 4003 || closeCode === 403) {
          setIsAuthDenied(true)
          setIsHealthy(false)
          return false
        }
        return true
      },
    })

    stream.connect()
    return () => {
      stream.dispose()
    }
  }, [basePath, WebSocketCtor, EventSourceCtor])

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Radio className="h-4 w-4" />
            Live Queue Activity
          </CardTitle>
          <CardDescription>Real-time task lifecycle events streamed from {CHANNEL_METADATA[GLOBAL_QUEUE_CHANNEL].address}.</CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ConnectionBadge isAuthDenied={isAuthDenied} isHealthy={isHealthy} />
          <Button type="button" variant="outline" size="sm" onClick={() => setIsPaused((wasPaused) => !wasPaused)}>
            {isPaused ? <Play className="mr-1.5 h-3.5 w-3.5" /> : <Pause className="mr-1.5 h-3.5 w-3.5" />}
            {isPaused ? "Resume" : "Pause"}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setEvents([])} disabled={events.length === 0}>
            <Trash2 className="mr-1.5 h-3.5 w-3.5" />
            Clear
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {isAuthDenied && (
          <div role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>Authorization required to stream queue events. Sign in with an authorized account and reload.</span>
          </div>
        )}
        {gapWarning && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
            <output className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                Detected {gapWarning.missing} missed event(s) on stream {gapWarning.stream} ({gapWarning.from} → {gapWarning.to}). Refresh the task list for latest state.
              </span>
            </output>
            <Button type="button" variant="ghost" size="sm" onClick={() => setGapWarning(null)}>
              Dismiss
            </Button>
          </div>
        )}
        {events.length === 0 ? (
          <p className="text-sm text-muted-foreground">{isPaused ? "Event stream paused. Resume to display incoming task events." : "Waiting for queue task events…"}</p>
        ) : (
          <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
            {events.map(({ id, payload: event }) => {
              const hasProgress = typeof event.progressCurrent === "number" && typeof event.progressTotal === "number" && event.progressTotal > 0
              const status = queueEventStatus(event)
              return (
                <div key={id} className="flex flex-col gap-1 rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{event.taskName ?? event.type}</span>
                      {event.queue && (
                        <Badge variant="outline" className="text-xs">
                          {event.queue}
                        </Badge>
                      )}
                      <QueueStatusBadge status={status} className="text-xs" />
                    </div>
                    {event.occurredAt && <span className="text-xs text-muted-foreground">{new Date(event.occurredAt).toLocaleTimeString()}</span>}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    {event.taskId && <span className="font-mono">{event.taskId}</span>}
                    {hasProgress && (
                      <span>
                        Progress: {event.progressCurrent} / {event.progressTotal}
                      </span>
                    )}
                  </div>
                  {event.message && <p className="text-xs text-muted-foreground">{event.message}</p>}
                </div>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
