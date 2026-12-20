import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, useNavigate, useParams } from "@tanstack/react-router"
import { ArrowLeft, Clock, Mail, Play, Trash2, UserPlus, X } from "lucide-react"
import { type FormEvent, useEffect, useId, useState } from "react"
import { toast } from "sonner"
import { InviteMemberDialog } from "@/components/teams/invite-member-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageContainer, PageHeader, PageSection } from "@/components/ui/page-layout"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { SkeletonCard } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { extractApiErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/lib/auth"
import type { TeamInvitation, TeamMember, TeamRoles } from "@/lib/generated/api"
import {
  addMemberToTeamMutation,
  deleteTeamInvitationMutation,
  deleteTeamMutation,
  enqueueTeamSummaryReportMutation,
  getTeamOptions,
  getTeamQueryKey,
  listTeamInvitationsOptions,
  listTeamInvitationsQueryKey,
  listTeamsQueryKey,
  removeMemberFromTeamMutation,
  updateTeamMemberMutation,
  updateTeamMutation,
} from "@/lib/generated/api/@tanstack/react-query.gen"

export const Route = createFileRoute("/_app/teams/$teamId/")({
  component: TeamDetail,
})

function TeamDetail() {
  const { teamId } = useParams({ from: "/_app/teams/$teamId/" })
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user, currentTeam, setCurrentTeam } = useAuthStore()

  const { data: team, isLoading: isTeamLoading, isError: isTeamError } = useQuery(getTeamOptions({ path: { team_id: teamId } }))

  const { data: invitationPage } = useQuery({
    ...listTeamInvitationsOptions({ path: { team_id: teamId } }),
    enabled: Boolean(team),
  })
  const pendingInvitations = (invitationPage?.items ?? []).filter((invitation) => !invitation.isAccepted)

  const [editName, setEditName] = useState("")
  const [editDescription, setEditDescription] = useState("")
  const [editTagsText, setEditTagsText] = useState("")
  const [addMemberEmail, setAddMemberEmail] = useState("")
  const [memberToRemove, setMemberToRemove] = useState<TeamMember | null>(null)
  const [invitationToCancel, setInvitationToCancel] = useState<TeamInvitation | null>(null)
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false)

  const nameId = useId()
  const descriptionId = useId()
  const tagsId = useId()
  const addEmailId = useId()

  useEffect(() => {
    if (team && team.id !== currentTeam?.id) {
      setCurrentTeam(team)
    }
    if (team) {
      setEditName(team.name)
      setEditDescription(team.description ?? "")
      setEditTagsText((team.tags ?? []).map((tag) => tag.name).join(", "))
    }
  }, [currentTeam?.id, setCurrentTeam, team])

  const updateTeam = useMutation({
    ...updateTeamMutation(),
    onSuccess: (updated) => {
      setCurrentTeam(updated)
      void queryClient.invalidateQueries({ queryKey: getTeamQueryKey({ path: { team_id: teamId } }) })
      void queryClient.invalidateQueries({ queryKey: listTeamsQueryKey() })
      toast.success("Team updated")
    },
    onError: (error) => {
      toast.error("Unable to update team", {
        description: extractApiErrorMessage(error, "Try again later"),
      })
    },
  })

  const deleteTeam = useMutation({
    ...deleteTeamMutation(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: listTeamsQueryKey() })
      toast.success("Team deleted")
      void navigate({ to: "/teams" })
    },
    onError: (error) => {
      toast.error("Unable to delete team", {
        description: extractApiErrorMessage(error, "Try again later"),
      })
    },
  })

  const addMember = useMutation({
    ...addMemberToTeamMutation(),
    onSuccess: () => {
      setAddMemberEmail("")
      void queryClient.invalidateQueries({ queryKey: getTeamQueryKey({ path: { team_id: teamId } }) })
      toast.success("Member added to team")
    },
    onError: (error) => {
      toast.error("Unable to add member", {
        description: extractApiErrorMessage(error, "Verify the email belongs to an existing account"),
      })
    },
  })

  const updateMemberRole = useMutation({
    ...updateTeamMemberMutation(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: getTeamQueryKey({ path: { team_id: teamId } }) })
      toast.success("Member role updated")
    },
    onError: (error) => {
      toast.error("Unable to update member role", {
        description: extractApiErrorMessage(error, "Try again later"),
      })
    },
  })

  const removeMember = useMutation({
    ...removeMemberFromTeamMutation(),
    onSuccess: () => {
      setMemberToRemove(null)
      void queryClient.invalidateQueries({ queryKey: getTeamQueryKey({ path: { team_id: teamId } }) })
      toast.success("Member removed")
    },
    onError: (error) => {
      toast.error("Unable to remove member", {
        description: extractApiErrorMessage(error, "Try again later"),
      })
    },
  })

  const cancelInvitation = useMutation({
    ...deleteTeamInvitationMutation(),
    onSuccess: () => {
      setInvitationToCancel(null)
      void queryClient.invalidateQueries({ queryKey: listTeamInvitationsQueryKey({ path: { team_id: teamId } }) })
      toast.success("Invitation cancelled")
    },
    onError: (error) => {
      toast.error("Unable to cancel invitation", {
        description: extractApiErrorMessage(error, "Try again later"),
      })
    },
  })

  const enqueueReport = useMutation({
    ...enqueueTeamSummaryReportMutation(),
    onSuccess: (task) => {
      toast.success(`Team summary report queued (${task.taskId})`, {
        action: {
          label: "View tasks",
          onClick: () => void navigate({ to: "/tasks" }),
        },
      })
    },
    onError: (error) => {
      toast.error("Unable to queue team report", {
        description: extractApiErrorMessage(error, "Try again later"),
      })
    },
  })

  if (isTeamLoading) {
    return (
      <PageContainer className="flex-1 space-y-6">
        <SkeletonCard />
        <SkeletonCard />
      </PageContainer>
    )
  }

  if (isTeamError || !team) {
    return (
      <PageContainer className="flex-1">
        <div className="text-muted-foreground">{isTeamError ? "We couldn't load this team yet. Try refreshing." : "Team not found"}</div>
      </PageContainer>
    )
  }

  const members = team.members ?? []
  const tags = team.tags ?? []
  const isOwner = Boolean(user?.id) && members.some((member) => member.isOwner && member.userId === user?.id)
  const canManageTeam = isOwner || Boolean(user?.isSuperuser) || (Boolean(user?.id) && members.some((member) => member.userId === user?.id && member.role === "ADMIN"))
  const canDeleteTeam = isOwner || Boolean(user?.isSuperuser)

  const canRemoveMember = (member: TeamMember) => {
    if (member.isOwner) return false
    if (member.userId === user?.id && !user?.isSuperuser) return false
    return canManageTeam
  }

  const handleSaveSettings = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editName.trim()) {
      toast.error("Team name is required")
      return
    }
    const parsedTags = editTagsText
      .split(",")
      .map((tag) => tag.trim().toLowerCase())
      .filter(Boolean)
    updateTeam.mutate({
      path: { team_id: teamId },
      body: {
        name: editName.trim(),
        description: editDescription.trim() || null,
        tags: parsedTags,
      },
    })
  }

  const handleAddMember = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const normalized = addMemberEmail.trim().toLowerCase()
    if (!normalized) return
    addMember.mutate({
      path: { team_id: teamId },
      body: { userName: normalized },
    })
  }

  return (
    <PageContainer className="flex-1 space-y-8">
      <PageHeader
        eyebrow="Teams"
        title={team.name}
        description={team.description || "No description provided."}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" size="sm" asChild>
              <Link to="/teams">
                <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" /> Back
              </Link>
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={enqueueReport.isPending} onClick={() => enqueueReport.mutate({ path: { team_id: teamId } })}>
              <Play className="mr-2 h-4 w-4" aria-hidden="true" />
              {enqueueReport.isPending ? "Queueing..." : "Run Team Summary Report"}
            </Button>
            {canManageTeam && <InviteMemberDialog teamId={teamId} />}
          </div>
        }
      />

      <PageSection>
        <Tabs defaultValue="members" className="space-y-6">
          <TabsList>
            <TabsTrigger value="members">Members &amp; Invitations</TabsTrigger>
            <TabsTrigger value="overview">Overview &amp; Reports</TabsTrigger>
            {canManageTeam && <TabsTrigger value="settings">Settings</TabsTrigger>}
          </TabsList>

          <TabsContent value="members" className="space-y-6">
            <Card className="border-border/60 bg-card/80">
              <CardHeader>
                <CardTitle>Members ({members.length})</CardTitle>
                <CardDescription>Manage team roles, invitations, and membership.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {members.map((member) => {
                  const isSelf = member.userId === user?.id
                  const roleValue = (member.role ?? "MEMBER") as TeamRoles
                  return (
                    <div
                      key={member.id}
                      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background/60 p-3 ${isSelf ? "border-primary/30 bg-primary/5" : "border-border/60"}`}
                    >
                      <div className="flex flex-col">
                        <div className="flex items-center gap-2">
                          <p className="font-medium text-foreground">{member.name ?? member.email}</p>
                          {isSelf && (
                            <Badge variant="secondary" className="text-[10px]">
                              You
                            </Badge>
                          )}
                          {member.isOwner && <Badge className="text-[10px]">Owner</Badge>}
                        </div>
                        <p className="text-sm text-muted-foreground">{member.email}</p>
                      </div>
                      <div className="flex items-center gap-3">
                        {canManageTeam ? (
                          <Select
                            value={roleValue}
                            disabled={member.isOwner || updateMemberRole.isPending}
                            onValueChange={(nextRole) =>
                              updateMemberRole.mutate({
                                path: { team_id: teamId, user_id: member.userId },
                                body: { role: nextRole as TeamRoles },
                              })
                            }
                          >
                            <SelectTrigger className="w-32" aria-label={`Role for ${member.email}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="MEMBER">Member</SelectItem>
                              <SelectItem value="ADMIN">Admin</SelectItem>
                            </SelectContent>
                          </Select>
                        ) : (
                          <Badge variant="outline" className="uppercase">
                            {roleValue}
                          </Badge>
                        )}
                        {canRemoveMember(member) && (
                          <Button type="button" variant="outline" size="sm" onClick={() => setMemberToRemove(member)}>
                            Remove
                          </Button>
                        )}
                      </div>
                    </div>
                  )
                })}
                {members.length === 0 && <div className="text-sm text-muted-foreground">No members yet.</div>}

                {canManageTeam && (
                  <>
                    <Separator />
                    <form onSubmit={handleAddMember} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                      <div className="flex-1 space-y-1.5">
                        <Label htmlFor={addEmailId}>Add existing user directly by email</Label>
                        <Input
                          id={addEmailId}
                          type="email"
                          placeholder="existing.user@example.com"
                          value={addMemberEmail}
                          onChange={(event) => setAddMemberEmail(event.target.value)}
                          disabled={addMember.isPending}
                        />
                      </div>
                      <Button type="submit" variant="outline" disabled={addMember.isPending || !addMemberEmail.trim()}>
                        <UserPlus className="mr-2 h-4 w-4" aria-hidden="true" />
                        Add member
                      </Button>
                    </form>
                  </>
                )}

                {pendingInvitations.length > 0 && (
                  <>
                    <Separator className="my-4" />
                    <div className="space-y-2">
                      <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                        <Clock className="h-4 w-4" aria-hidden="true" />
                        Pending invitations ({pendingInvitations.length})
                      </p>
                      {pendingInvitations.map((invitation) => (
                        <div key={invitation.id} className="flex items-center justify-between rounded-lg border border-dashed border-border/60 bg-muted/30 p-3">
                          <div className="flex items-center gap-3">
                            <Mail className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                            <div>
                              <p className="text-sm font-medium">{invitation.email}</p>
                              <p className="text-xs text-muted-foreground">Invited as {invitation.role.toLowerCase()}</p>
                            </div>
                          </div>
                          {canManageTeam && (
                            <Button type="button" variant="ghost" size="sm" onClick={() => setInvitationToCancel(invitation)}>
                              <X className="h-4 w-4" aria-hidden="true" />
                              <span className="sr-only">Cancel invitation for {invitation.email}</span>
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="overview" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Team Overview &amp; Reports</CardTitle>
                <CardDescription>Metadata, tags, and asynchronous reporting for this workspace team.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-lg border border-border/60 bg-muted/20 p-3">
                    <p className="text-xs text-muted-foreground">Slug</p>
                    <p className="mt-1 font-mono font-medium">{team.slug}</p>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-muted/20 p-3">
                    <p className="text-xs text-muted-foreground">Status</p>
                    <p className="mt-1 font-medium">{team.isActive === false ? "Inactive" : "Active"}</p>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-muted/20 p-3">
                    <p className="text-xs text-muted-foreground">Members</p>
                    <p className="mt-1 font-medium">{members.length}</p>
                  </div>
                  <div className="rounded-lg border border-border/60 bg-muted/20 p-3">
                    <p className="text-xs text-muted-foreground">Pending invitations</p>
                    <p className="mt-1 font-medium">{pendingInvitations.length}</p>
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Tags</p>
                  {tags.length === 0 ? (
                    <p className="text-muted-foreground">No tags assigned to this team.</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {tags.map((tag) => (
                        <Link key={tag.id} to="/teams" search={{ tag: tag.slug }}>
                          <Badge variant="secondary" className="hover:bg-accent">
                            #{tag.name}
                          </Badge>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>

                <Separator />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-medium">Team Summary Report</p>
                    <p className="text-xs text-muted-foreground">Runs asynchronously in the background queue and streams progress in Tasks &amp; Reports.</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button type="button" size="sm" disabled={enqueueReport.isPending} onClick={() => enqueueReport.mutate({ path: { team_id: teamId } })}>
                      <Play className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      Run report
                    </Button>
                    <Button asChild variant="outline" size="sm">
                      <Link to="/tasks">Open Tasks</Link>
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {canManageTeam && (
            <TabsContent value="settings" className="space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle>Team Settings</CardTitle>
                  <CardDescription>Update the team name, description, and discovery tags.</CardDescription>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleSaveSettings} className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor={nameId}>Team name</Label>
                      <Input id={nameId} value={editName} onChange={(event) => setEditName(event.target.value)} disabled={updateTeam.isPending} required />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={descriptionId}>Description</Label>
                      <Textarea id={descriptionId} value={editDescription} onChange={(event) => setEditDescription(event.target.value)} rows={3} disabled={updateTeam.isPending} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={tagsId}>Tags (comma-separated)</Label>
                      <Input
                        id={tagsId}
                        placeholder="platform, backend, core"
                        value={editTagsText}
                        onChange={(event) => setEditTagsText(event.target.value)}
                        disabled={updateTeam.isPending}
                      />
                    </div>
                    <Button type="submit" disabled={updateTeam.isPending}>
                      {updateTeam.isPending ? "Saving..." : "Save team settings"}
                    </Button>
                  </form>
                </CardContent>
              </Card>

              {canDeleteTeam && (
                <Card className="border-destructive/40">
                  <CardHeader>
                    <CardTitle className="text-destructive">Danger zone</CardTitle>
                    <CardDescription>Permanently delete this team and all pending invitations.</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <Button type="button" variant="destructive" onClick={() => setIsDeleteDialogOpen(true)}>
                      <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
                      Delete team
                    </Button>
                  </CardContent>
                </Card>
              )}
            </TabsContent>
          )}
        </Tabs>
      </PageSection>

      <Dialog open={memberToRemove !== null} onOpenChange={(open) => !open && setMemberToRemove(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove team member</DialogTitle>
            <DialogDescription>
              Remove {memberToRemove?.email} from {team.name}?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setMemberToRemove(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={removeMember.isPending}
              onClick={() => {
                if (!memberToRemove) return
                removeMember.mutate({
                  path: { team_id: teamId },
                  body: { userName: memberToRemove.email },
                })
              }}
            >
              Confirm remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={invitationToCancel !== null} onOpenChange={(open) => !open && setInvitationToCancel(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel invitation</DialogTitle>
            <DialogDescription>Cancel the pending invitation sent to {invitationToCancel?.email}?</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setInvitationToCancel(null)}>
              Keep invitation
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={cancelInvitation.isPending}
              onClick={() => {
                if (!invitationToCancel) return
                cancelInvitation.mutate({
                  path: { team_id: teamId, invitation_id: invitationToCancel.id },
                })
              }}
            >
              Confirm cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete team</DialogTitle>
            <DialogDescription>This permanently deletes {team.name} and removes all memberships. This action cannot be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setIsDeleteDialogOpen(false)}>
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
