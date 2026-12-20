import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { ArrowLeft, Trash2 } from "lucide-react"
import { type FormEvent, useEffect, useId, useState } from "react"
import { toast } from "sonner"
import { AdminNav } from "@/components/admin/admin-nav"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageContainer, PageHeader, PageSection } from "@/components/ui/page-layout"
import { SkeletonCard } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { extractApiErrorMessage } from "@/lib/api-client"
import {
  adminDeleteTeamMutation,
  adminGetTargetAuditLogsOptions,
  adminGetTeamOptions,
  adminGetTeamQueryKey,
  adminListTeamsQueryKey,
  adminUpdateTeamMutation,
} from "@/lib/generated/api/@tanstack/react-query.gen"

export const Route = createFileRoute("/_app/admin/teams/$teamId")({
  component: AdminTeamDetailPage,
})

function AdminTeamDetailPage() {
  const { teamId } = Route.useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const [editName, setEditName] = useState("")
  const [editDescription, setEditDescription] = useState("")
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)
  const nameId = useId()
  const descriptionId = useId()

  const {
    data: team,
    isLoading,
    isError,
  } = useQuery({
    ...adminGetTeamOptions({ path: { team_id: teamId } }),
    enabled: Boolean(teamId),
  })

  const { data: teamAuditPage } = useQuery({
    ...adminGetTargetAuditLogsOptions({ path: { target_type: "team", target_id: teamId }, query: { pageSize: 10 } }),
    enabled: Boolean(teamId),
  })

  useEffect(() => {
    if (team) {
      setEditName(team.name)
      setEditDescription(team.description ?? "")
    }
  }, [team])

  const updateTeam = useMutation({
    ...adminUpdateTeamMutation(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminListTeamsQueryKey() })
      void queryClient.invalidateQueries({ queryKey: adminGetTeamQueryKey({ path: { team_id: teamId } }) })
      toast.success("Team updated")
    },
    onError: (error) => {
      toast.error("Unable to update team", {
        description: extractApiErrorMessage(error, "Try again later"),
      })
    },
  })

  const deleteTeam = useMutation({
    ...adminDeleteTeamMutation(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminListTeamsQueryKey() })
      toast.success("Team deleted")
      void navigate({ to: "/admin/teams" })
    },
    onError: (error) => {
      toast.error("Unable to delete team", {
        description: extractApiErrorMessage(error, "Try again later"),
      })
    },
  })

  if (isLoading) {
    return (
      <PageContainer className="flex-1 space-y-8">
        <PageHeader eyebrow="Administration" title="Team Details" />
        <AdminNav />
        <PageSection>
          <SkeletonCard />
        </PageSection>
      </PageContainer>
    )
  }

  if (isError || !team) {
    return (
      <PageContainer className="flex-1 space-y-8">
        <PageHeader
          eyebrow="Administration"
          title="Team Details"
          actions={
            <Button variant="outline" size="sm" asChild>
              <Link to="/admin/teams">
                <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" /> Back to teams
              </Link>
            </Button>
          }
        />
        <AdminNav />
        <PageSection>
          <Card>
            <CardHeader>
              <CardTitle>Team detail</CardTitle>
            </CardHeader>
            <CardContent className="text-muted-foreground">We could not load this team.</CardContent>
          </Card>
        </PageSection>
      </PageContainer>
    )
  }

  const members = team.members ?? []
  const auditEntries = teamAuditPage?.items ?? []

  const handleSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editName.trim()) return
    updateTeam.mutate({
      path: { team_id: teamId },
      body: {
        name: editName.trim(),
        description: editDescription.trim() || null,
      },
    })
  }

  return (
    <PageContainer className="flex-1 space-y-8">
      <PageHeader
        eyebrow="Administration"
        title={team.name}
        description={team.description || "No description provided."}
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link to="/admin/teams">
              <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" /> Back to teams
            </Link>
          </Button>
        }
      />
      <AdminNav />

      <PageSection>
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Team Details</CardTitle>
              <CardDescription>
                Slug: <code className="font-mono">{team.slug}</code> · Owner: {team.ownerEmail ?? "—"}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={handleSave} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor={nameId}>Name</Label>
                  <Input id={nameId} value={editName} onChange={(event) => setEditName(event.target.value)} disabled={updateTeam.isPending} required />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={descriptionId}>Description</Label>
                  <Textarea id={descriptionId} value={editDescription} onChange={(event) => setEditDescription(event.target.value)} rows={3} disabled={updateTeam.isPending} />
                </div>
                <Button type="submit" size="sm" disabled={updateTeam.isPending}>
                  {updateTeam.isPending ? "Saving..." : "Save team"}
                </Button>
              </form>

              <div className="flex flex-wrap gap-2 border-t border-border/60 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => updateTeam.mutate({ path: { team_id: teamId }, body: { isActive: !team.isActive } })}
                  disabled={updateTeam.isPending}
                >
                  {team.isActive ? "Deactivate" : "Activate"}
                </Button>
                <Button type="button" variant="destructive" size="sm" disabled={deleteTeam.isPending} onClick={() => setIsDeleteOpen(true)}>
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Delete team
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Team Members ({members.length})</CardTitle>
              <CardDescription>Current team roster and ownership status.</CardDescription>
            </CardHeader>
            <CardContent>
              {members.length === 0 ? (
                <p className="text-sm text-muted-foreground">No members assigned.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>User</TableHead>
                      <TableHead>Role</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {members.map((member) => (
                      <TableRow key={member.user.id}>
                        <TableCell>
                          <Link to="/admin/users/$userId" params={{ userId: member.user.id }} className="font-medium hover:underline">
                            {member.user.name ?? member.user.email}
                          </Link>
                          <p className="text-xs text-muted-foreground">{member.user.email}</p>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            <Badge variant="outline">{member.role}</Badge>
                            {member.isOwner && <Badge>Owner</Badge>}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      </PageSection>

      <PageSection delay={0.05}>
        <Card>
          <CardHeader>
            <CardTitle>Team Audit Trail</CardTitle>
            <CardDescription>Recent administrative and membership changes targeting this team.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {auditEntries.length === 0 ? (
              <p className="text-muted-foreground">No audit entries recorded for this team.</p>
            ) : (
              auditEntries.map((entry) => (
                <div key={entry.id} className="flex items-center justify-between rounded-md border border-border/60 bg-muted/20 px-3 py-2">
                  <div>
                    <p className="font-medium">{entry.action}</p>
                    <p className="text-xs text-muted-foreground">by {entry.actorEmail ?? "System"}</p>
                  </div>
                  <span className="text-xs text-muted-foreground">{new Date(entry.createdAt).toLocaleString()}</span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </PageSection>

      <Dialog open={isDeleteOpen} onOpenChange={setIsDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete team</DialogTitle>
            <DialogDescription>Permanently delete "{team.name}" and all of its memberships?</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setIsDeleteOpen(false)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={deleteTeam.isPending} onClick={() => deleteTeam.mutate({ path: { team_id: teamId } })}>
              Confirm delete team
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  )
}
