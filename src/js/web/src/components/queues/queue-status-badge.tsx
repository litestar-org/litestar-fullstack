import { Badge } from "@/components/ui/badge"
import type { QueueEvent } from "@/lib/generated/channels"
import { cn } from "@/lib/utils"

const TERMINAL_EVENT_TYPES = new Set(["task.completed", "task.failed", "task.cancelled", "task.stale_failed"])

export function statusBadgeVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  const normalized = status.toLowerCase()
  if (normalized === "completed" || normalized === "succeeded") return "default"
  if (
    normalized === "failed" ||
    normalized === "stale_failed" ||
    normalized === "claim_lost" ||
    normalized === "cancelled" ||
    normalized === "canceled" ||
    normalized === "expired"
  ) {
    return "destructive"
  }
  if (normalized === "running" || normalized === "started" || normalized === "progress" || normalized === "in_progress") {
    return "secondary"
  }
  return "outline"
}

export function queueEventStatus(event: QueueEvent): string {
  const raw = event.type.includes(".") ? event.type.slice(event.type.indexOf(".") + 1) : event.type
  return raw || "event"
}

export function isTerminalQueueEvent(event: QueueEvent): boolean {
  return TERMINAL_EVENT_TYPES.has(event.type.toLowerCase())
}

interface QueueStatusBadgeProps {
  status: string
  className?: string
}

export function QueueStatusBadge({ status, className }: Readonly<QueueStatusBadgeProps>) {
  return (
    <Badge variant={statusBadgeVariant(status)} className={cn("capitalize", className)}>
      {status.replaceAll("_", " ")}
    </Badge>
  )
}
