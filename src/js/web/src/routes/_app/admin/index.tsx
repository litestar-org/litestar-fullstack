import { useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Activity, Database, RefreshCw, Server } from "lucide-react"
import { AdminNav } from "@/components/admin/admin-nav"
import { RecentActivity } from "@/components/admin/recent-activity"
import { StatsCards } from "@/components/admin/stats-cards"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { PageContainer, PageHeader, PageSection } from "@/components/ui/page-layout"
import { SkeletonCard } from "@/components/ui/skeleton"
import { type SystemHealth, systemHealth } from "@/lib/generated/api"

export const Route = createFileRoute("/_app/admin/")({
  component: AdminDashboardPage,
})

interface HealthCheckResult {
  httpStatus: number
  payload: SystemHealth | null
}

function isSystemHealthPayload(value: unknown): value is SystemHealth {
  return typeof value === "object" && value !== null && ("databaseStatus" in value || "queueStatus" in value || "app" in value)
}

function SystemHealthCard() {
  const { data, isLoading, isFetching, refetch } = useQuery<HealthCheckResult>({
    queryKey: ["admin", "systemHealth"],
    retry: false,
    queryFn: async () => {
      const result = await systemHealth({ throwOnError: false })
      const raw = result.data ?? result.error
      return {
        httpStatus: result.response?.status ?? (result.data ? 200 : 503),
        payload: isSystemHealthPayload(raw) ? raw : null,
      }
    },
  })

  if (isLoading) {
    return <SkeletonCard />
  }

  const health = data?.payload
  const dbStatus = health?.databaseStatus ?? "offline"
  const queueStatus = health?.queueStatus ?? "offline"
  const isHealthy = data?.httpStatus === 200 && dbStatus === "online" && queueStatus === "online"

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Activity className="h-4 w-4" aria-hidden="true" />
            System Health
          </CardTitle>
          <CardDescription>
            {health?.app ? `${health.app}${health.version ? ` v${health.version}` : ""}` : "Live runtime probe"} (HTTP {data?.httpStatus ?? 503})
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={isHealthy ? "default" : "destructive"}>{isHealthy ? "Healthy" : "Degraded"}</Badge>
          <Button type="button" variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} aria-hidden="true" />
            Recheck
          </Button>
        </div>
      </CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-2">
        <div className="flex items-center justify-between rounded-lg border border-border/60 bg-muted/20 px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Database className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Database
          </div>
          <Badge variant={dbStatus === "online" ? "default" : "destructive"} className="capitalize">
            {dbStatus}
          </Badge>
        </div>
        <div className="flex items-center justify-between rounded-lg border border-border/60 bg-muted/20 px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Server className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Queue Worker Backend
          </div>
          <Badge variant={queueStatus === "online" ? "default" : "destructive"} className="capitalize">
            {queueStatus}
          </Badge>
        </div>
      </CardContent>
    </Card>
  )
}

function AdminDashboardPage() {
  return (
    <PageContainer className="flex-1 space-y-8">
      <PageHeader eyebrow="Administration" title="Admin Console" description="Monitor system health, manage users, roles, tags, teams, queues, and audit trails." />
      <AdminNav />
      <PageSection>
        <SystemHealthCard />
      </PageSection>
      <PageSection delay={0.05}>
        <StatsCards />
      </PageSection>
      <PageSection delay={0.1}>
        <RecentActivity />
      </PageSection>
    </PageContainer>
  )
}
