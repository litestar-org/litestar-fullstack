import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { ArrowLeft, Plus, Trash2, X } from "lucide-react"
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SkeletonCard } from "@/components/ui/skeleton"
import { extractApiErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/lib/auth"
import {
  adminDeleteUserMutation,
  adminGetTargetAuditLogsOptions,
  adminGetUserAuditLogsOptions,
  adminGetUserOptions,
  adminGetUserQueryKey,
  adminListUsersQueryKey,
  adminUpdateUserMutation,
  assignRoleMutation,
  listRolesOptions,
  revokeRoleMutation,
} from "@/lib/generated/api/@tanstack/react-query.gen"

export const Route = createFileRoute("/_app/admin/users/$userId")({
  component: AdminUserDetailPage,
})

function AdminUserDetailPage() {
  const { userId } = Route.useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const currentUser = useAuthStore((state) => state.user)

  const [editName, setEditName] = useState("")
  const [editUsername, setEditUsername] = useState("")
  const [editPhone, setEditPhone] = useState("")
  const [selectedRoleSlug, setSelectedRoleSlug] = useState("")
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)

  const nameId = useId()
  const usernameId = useId()
  const phoneId = useId()
  const roleSelectId = useId()

  const {
    data: user,
    isLoading,
    isError,
  } = useQuery({
    ...adminGetUserOptions({ path: { user_id: userId } }),
    enabled: Boolean(userId),
  })

  const { data: rolesPage } = useQuery(listRolesOptions({ query: { pageSize: 100 } }))
  const { data: actorAuditPage } = useQuery({
    ...adminGetUserAuditLogsOptions({ path: { user_id: userId }, query: { pageSize: 10 } }),
    enabled: Boolean(userId),
  })
  const { data: targetAuditPage } = useQuery({
    ...adminGetTargetAuditLogsOptions({ path: { target_type: "user", target_id: userId }, query: { pageSize: 10 } }),
    enabled: Boolean(userId),
  })

  useEffect(() => {
    if (user) {
      setEditName(user.name ?? "")
      setEditUsername(user.username ?? "")
      setEditPhone(user.phone ?? "")
    }
  }, [user])

  const updateUser = useMutation({
    ...adminUpdateUserMutation(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminListUsersQueryKey() })
      void queryClient.invalidateQueries({ queryKey: adminGetUserQueryKey({ path: { user_id: userId } }) })
      toast.success("User updated")
    },
    onError: (error) => {
      toast.error("Unable to update user", {
        description: extractApiErrorMessage(error, "Try again later"),
      })
    },
  })

  const assignRole = useMutation({
    ...assignRoleMutation(),
    onSuccess: () => {
      setSelectedRoleSlug("")
      void queryClient.invalidateQueries({ queryKey: adminGetUserQueryKey({ path: { user_id: userId } }) })
      toast.success("Role assigned")
    },
    onError: (error) => {
      toast.error("Unable to assign role", {
        description: extractApiErrorMessage(error, "Try again later"),
      })
    },
  })

  const revokeRole = useMutation({
    ...revokeRoleMutation(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminGetUserQueryKey({ path: { user_id: userId } }) })
      toast.success("Role revoked")
    },
    onError: (error) => {
      toast.error("Unable to revoke role", {
        description: extractApiErrorMessage(error, "Try again later"),
      })
    },
  })

  const deleteUser = useMutation({
    ...adminDeleteUserMutation(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminListUsersQueryKey() })
      toast.success("User deleted")
      void navigate({ to: "/admin/users" })
    },
    onError: (error) => {
      toast.error("Unable to delete user", {
        description: extractApiErrorMessage(error, "Try again later"),
      })
    },
  })

  if (isLoading) {
    return (
      <PageContainer className="flex-1 space-y-8">
        <PageHeader eyebrow="Administration" title="User Details" />
        <AdminNav />
        <PageSection>
          <SkeletonCard />
        </PageSection>
      </PageContainer>
    )
  }

  if (isError || !user) {
    return (
      <PageContainer className="flex-1 space-y-8">
        <PageHeader
          eyebrow="Administration"
          title="User Details"
          actions={
            <Button variant="outline" size="sm" asChild>
              <Link to="/admin/users">
                <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" /> Back to users
              </Link>
            </Button>
          }
        />
        <AdminNav />
        <PageSection>
          <Card>
            <CardHeader>
              <CardTitle>User detail</CardTitle>
            </CardHeader>
            <CardContent className="text-muted-foreground">We could not load this user.</CardContent>
          </Card>
        </PageSection>
      </PageContainer>
    )
  }

  const assignedRoles = user.roles ?? []
  const assignedSlugs = new Set(assignedRoles.map((role) => role.roleSlug))
  const assignableRoles = (rolesPage?.items ?? []).filter((role) => !assignedSlugs.has(role.slug))
  const isSelf = currentUser?.id === user.id
  const actorLogs = actorAuditPage?.items ?? []
  const targetLogs = targetAuditPage?.items ?? []

  const handleProfileUpdate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    updateUser.mutate({
      path: { user_id: userId },
      body: {
        name: editName.trim() || null,
        username: editUsername.trim() || null,
        phone: editPhone.trim() || null,
      },
    })
  }

  const handleAssignRole = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selectedRoleSlug) return
    assignRole.mutate({
      path: { role_slug: selectedRoleSlug },
      body: { userName: user.email },
    })
  }

  return (
    <PageContainer className="flex-1 space-y-8">
      <PageHeader
        eyebrow="Administration"
        title={user.name ?? user.email}
        description="Manage user account attributes, roles, permissions, and audit history."
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link to="/admin/users">
              <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" /> Back to users
            </Link>
          </Button>
        }
      />
      <AdminNav />

      <PageSection>
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Profile &amp; Status</CardTitle>
              <CardDescription>{user.email}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={handleProfileUpdate} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor={nameId}>Name</Label>
                  <Input id={nameId} value={editName} onChange={(event) => setEditName(event.target.value)} disabled={updateUser.isPending} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={usernameId}>Username</Label>
                  <Input id={usernameId} value={editUsername} onChange={(event) => setEditUsername(event.target.value)} disabled={updateUser.isPending} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={phoneId}>Phone</Label>
                  <Input id={phoneId} value={editPhone} onChange={(event) => setEditPhone(event.target.value)} disabled={updateUser.isPending} />
                </div>
                <Button type="submit" size="sm" disabled={updateUser.isPending}>
                  {updateUser.isPending ? "Saving..." : "Save details"}
                </Button>
              </form>

              <div className="flex flex-wrap gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => updateUser.mutate({ path: { user_id: userId }, body: { isActive: !user.isActive } })}
                  disabled={updateUser.isPending}
                >
                  {user.isActive ? "Deactivate" : "Activate"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => updateUser.mutate({ path: { user_id: userId }, body: { isSuperuser: !user.isSuperuser } })}
                  disabled={updateUser.isPending}
                >
                  {user.isSuperuser ? "Remove superuser" : "Make superuser"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => updateUser.mutate({ path: { user_id: userId }, body: { isVerified: !user.isVerified } })}
                  disabled={updateUser.isPending}
                >
                  {user.isVerified ? "Mark unverified" : "Mark verified"}
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Assigned Roles</CardTitle>
              <CardDescription>Assign or revoke RBAC roles for this account.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {assignedRoles.length === 0 ? (
                <p className="text-sm text-muted-foreground">No roles assigned.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {assignedRoles.map((role) => (
                    <Badge key={role.roleId} variant="secondary" className="gap-1.5 py-1 pr-1 pl-2.5">
                      <span>{role.roleName}</span>
                      <button
                        type="button"
                        aria-label={`Revoke ${role.roleName}`}
                        disabled={revokeRole.isPending}
                        onClick={() => revokeRole.mutate({ path: { role_slug: role.roleSlug }, body: { userName: user.email } })}
                        className="rounded-full p-0.5 hover:bg-muted-foreground/20"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </Badge>
                  ))}
                </div>
              )}

              <form onSubmit={handleAssignRole} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="flex-1 space-y-1.5">
                  <Label htmlFor={roleSelectId}>Assign role</Label>
                  <Select value={selectedRoleSlug} onValueChange={setSelectedRoleSlug} disabled={assignableRoles.length === 0 || assignRole.isPending}>
                    <SelectTrigger id={roleSelectId}>
                      <SelectValue placeholder={assignableRoles.length === 0 ? "All roles assigned" : "Select role"} />
                    </SelectTrigger>
                    <SelectContent>
                      {assignableRoles.map((role) => (
                        <SelectItem key={role.id} value={role.slug}>
                          {role.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button type="submit" size="sm" disabled={!selectedRoleSlug || assignRole.isPending}>
                  <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Assign
                </Button>
              </form>

              <div className="border-t border-border/60 pt-4">
                <Button type="button" variant="destructive" size="sm" disabled={isSelf || deleteUser.isPending} onClick={() => setIsDeleteOpen(true)}>
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Delete user
                </Button>
                {isSelf && <p className="mt-1.5 text-xs text-muted-foreground">You cannot delete your own active superuser account from here.</p>}
              </div>
            </CardContent>
          </Card>
        </div>
      </PageSection>

      <PageSection delay={0.05}>
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Actions by User</CardTitle>
              <CardDescription>Recent audit entries performed by this user.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {actorLogs.length === 0 ? (
                <p className="text-muted-foreground">No actions recorded.</p>
              ) : (
                actorLogs.map((entry) => (
                  <div key={entry.id} className="flex items-center justify-between rounded-md border border-border/60 bg-muted/20 px-3 py-2">
                    <span className="font-medium">{entry.action}</span>
                    <span className="text-xs text-muted-foreground">{new Date(entry.createdAt).toLocaleString()}</span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Changes Targeting User</CardTitle>
              <CardDescription>Administrative and security events targeting this account.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {targetLogs.length === 0 ? (
                <p className="text-muted-foreground">No targeting events recorded.</p>
              ) : (
                targetLogs.map((entry) => (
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
        </div>
      </PageSection>

      <Dialog open={isDeleteOpen} onOpenChange={setIsDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete user</DialogTitle>
            <DialogDescription>Permanently remove {user.email}? This action cannot be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setIsDeleteOpen(false)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={deleteUser.isPending} onClick={() => deleteUser.mutate({ path: { user_id: userId } })}>
              Confirm delete user
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  )
}
