import { useMutation, useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { AlertTriangle, ChevronRight, KeyRound, ListTodo, Plus, Settings, Tag, Terminal, Users } from "lucide-react"
import { toast } from "sonner"
import { QueueStatusBadge } from "@/components/queues/queue-status-badge"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { PageContainer, PageHeader, PageSection } from "@/components/ui/page-layout"
import { SkeletonCard } from "@/components/ui/skeleton"
import { extractApiErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/lib/auth"
import { listMyQueueTasksOptions, listTeamsOptions, localVerificationResendMutation } from "@/lib/generated/api/@tanstack/react-query.gen"

export const Route = createFileRoute("/_app/home")({
  component: HomePage,
})

function HomePage() {
  const user = useAuthStore((state) => state.user)
  const { data: teamPage, isLoading: isTeamsLoading, isError: isTeamsError, refetch: refetchTeams } = useQuery(listTeamsOptions())
  const { data: recentTasksPage, isLoading: isTasksLoading } = useQuery(listMyQueueTasksOptions({ query: { limit: 4, offset: 0 } }))

  const resendVerification = useMutation({
    ...localVerificationResendMutation(),
    onSuccess: () => {
      toast.success("Verification email sent. Check your inbox.")
    },
    onError: (error) => {
      toast.error(extractApiErrorMessage(error, "Unable to resend verification email"))
    },
  })

  const teams = teamPage?.items ?? []
  const recentTasks = recentTasksPage?.items ?? []
  const displayName = user?.name || user?.email?.split("@")[0] || "there"
  const isUnverified = user !== null && user.isVerified === false

  return (
    <PageContainer className="flex-1 space-y-8">
      <PageHeader
        eyebrow="Dashboard"
        title={`Welcome back, ${displayName}`}
        description="Manage your teams, background jobs, tags, and MCP developer keys."
        actions={
          <Button size="sm" asChild>
            <Link to="/teams/new">
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Create team
            </Link>
          </Button>
        }
      />

      {isUnverified && user?.email && (
        <Alert className="border-amber-500/40 bg-amber-500/10">
          <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>Your email address ({user.email}) is not yet verified. Verify it to unlock all features.</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={resendVerification.isPending}
              onClick={() => resendVerification.mutate({ body: { identifier: user.email } })}
            >
              {resendVerification.isPending ? "Sending..." : "Resend verification email"}
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <PageSection delay={0.05}>
        <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
          <div className="min-w-0 space-y-6">
            {isTeamsLoading ? (
              <SkeletonCard />
            ) : isTeamsError ? (
              <Card className="border-dashed border-destructive/40 bg-destructive/5">
                <CardHeader>
                  <CardTitle className="text-lg">Your Teams</CardTitle>
                  <CardDescription>We could not load your teams right now.</CardDescription>
                </CardHeader>
                <CardContent>
                  <Button type="button" variant="outline" size="sm" onClick={() => void refetchTeams()}>
                    Retry
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <Card hover>
                <CardHeader className="space-y-1">
                  <CardTitle className="text-lg">Your Teams</CardTitle>
                  <CardDescription>Teams you're a member of</CardDescription>
                </CardHeader>
                <CardContent>
                  {teams.length > 0 ? (
                    <div className="space-y-2">
                      {teams.slice(0, 3).map((team) => (
                        <Link
                          key={team.id}
                          to="/teams/$teamId"
                          params={{ teamId: team.id }}
                          className="flex items-center gap-2 rounded-lg border border-border/60 bg-background/60 p-3 transition-colors hover:bg-accent"
                        >
                          <Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                          <span className="font-medium">{team.name}</span>
                        </Link>
                      ))}
                      {teams.length > 3 && (
                        <Link to="/teams" className="block text-center text-sm text-muted-foreground hover:text-foreground">
                          View all {teams.length} teams
                        </Link>
                      )}
                    </div>
                  ) : (
                    <div className="py-4 text-center">
                      <p className="mb-3 text-sm text-muted-foreground">You're not a member of any teams yet.</p>
                      <Button asChild size="sm" variant="outline">
                        <Link to="/teams/new">Create your first team</Link>
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
                <div>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <ListTodo className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    My Recent Jobs
                  </CardTitle>
                  <CardDescription>Latest background reports and async tasks</CardDescription>
                </div>
                <Button asChild variant="outline" size="sm">
                  <Link to="/tasks">View all tasks</Link>
                </Button>
              </CardHeader>
              <CardContent>
                {isTasksLoading ? (
                  <p className="text-sm text-muted-foreground">Loading recent jobs...</p>
                ) : recentTasks.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No background jobs yet. Queue a team summary report from Tasks &amp; Reports.</p>
                ) : (
                  <div className="space-y-2">
                    {recentTasks.map((task) => (
                      <div key={task.taskId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-sm">
                        <div className="min-w-0">
                          <p className="truncate font-medium">{task.taskName}</p>
                          <p className="truncate font-mono text-xs text-muted-foreground">{task.taskId}</p>
                        </div>
                        <QueueStatusBadge status={task.status} />
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="space-y-6">
            <Card className="border-border/40 bg-linear-to-br from-muted/30 to-muted/10">
              <CardHeader className="space-y-1 pb-3">
                <CardTitle className="text-lg">Quick Actions</CardTitle>
                <CardDescription>Common workspace tasks</CardDescription>
              </CardHeader>
              <CardContent className="space-y-1.5">
                <Link to="/teams/new" className="group flex items-center gap-3 rounded-lg bg-background/60 p-3 transition-all hover:bg-background hover:shadow-sm">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">Create a new team</p>
                    <p className="text-xs text-muted-foreground">Start collaborating</p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" aria-hidden="true" />
                </Link>
                <Link to="/tasks" className="group flex items-center gap-3 rounded-lg bg-background/60 p-3 transition-all hover:bg-background hover:shadow-sm">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 transition-colors group-hover:bg-emerald-500 group-hover:text-white dark:text-emerald-400">
                    <ListTodo className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">Tasks &amp; Reports</p>
                    <p className="text-xs text-muted-foreground">Track live background jobs</p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" aria-hidden="true" />
                </Link>
                <Link to="/profile" className="group flex items-center gap-3 rounded-lg bg-background/60 p-3 transition-all hover:bg-background hover:shadow-sm">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-orange-500/10 text-orange-600 transition-colors group-hover:bg-orange-500 group-hover:text-white dark:text-orange-400">
                    <Settings className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">Edit your profile</p>
                    <p className="text-xs text-muted-foreground">Manage account settings</p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" aria-hidden="true" />
                </Link>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="space-y-1 pb-3">
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Terminal className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  Developer &amp; MCP Quickstart
                </CardTitle>
                <CardDescription>Connect AI assistants and manage workspace taxonomy</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                <Button asChild variant="outline" size="sm" className="w-full justify-start">
                  <Link to="/settings/api-keys">
                    <KeyRound className="mr-2 h-4 w-4" aria-hidden="true" />
                    Issue MCP API Key
                  </Link>
                </Button>
                <Button asChild variant="outline" size="sm" className="w-full justify-start">
                  <Link to="/tags">
                    <Tag className="mr-2 h-4 w-4" aria-hidden="true" />
                    Browse Tags Catalog
                  </Link>
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      </PageSection>
    </PageContainer>
  )
}
