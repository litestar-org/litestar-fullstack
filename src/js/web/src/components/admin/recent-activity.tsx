import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ArrowUpRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { SkeletonTable } from "@/components/ui/skeleton"
import { getRecentActivityOptions } from "@/lib/generated/api/@tanstack/react-query.gen"

export function RecentActivity() {
  const { data: recentActivity, isLoading, isError } = useQuery(getRecentActivityOptions())

  if (isLoading) {
    return <SkeletonTable rows={4} />
  }

  if (isError || !recentActivity) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Recent activity</CardTitle>
        </CardHeader>
        <CardContent className="text-muted-foreground">We could not load recent activity.</CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle>Recent activity</CardTitle>
        <Button asChild variant="outline" size="sm">
          <Link to="/admin/audit">
            View audit log
            <ArrowUpRight className="ml-1.5 h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {recentActivity.activities.length === 0 && <p className="text-sm text-muted-foreground">No recent activity yet.</p>}
        {recentActivity.activities.map((activity) => (
          <Link key={activity.id} to="/admin/audit" className="flex flex-col gap-1 rounded-lg border border-border/60 bg-muted/30 px-4 py-3 transition-colors hover:bg-accent">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium text-foreground">{activity.action}</p>
              <span className="text-xs text-muted-foreground">{new Date(activity.createdAt).toLocaleString()}</span>
            </div>
            <div className="text-sm text-muted-foreground">
              {activity.actorEmail ?? "System"} {activity.targetLabel ? `• ${activity.targetLabel}` : ""}
            </div>
          </Link>
        ))}
      </CardContent>
    </Card>
  )
}
