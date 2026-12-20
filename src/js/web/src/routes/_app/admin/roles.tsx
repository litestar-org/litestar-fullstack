import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Pencil, Plus, Shield, Trash2 } from "lucide-react"
import { type FormEvent, useId, useState } from "react"
import { toast } from "sonner"
import { AdminNav } from "@/components/admin/admin-nav"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageContainer, PageHeader, PageSection } from "@/components/ui/page-layout"
import { PaginationFooter } from "@/components/ui/pagination-footer"
import { SkeletonTable } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { extractApiErrorMessage } from "@/lib/api-client"
import type { Role } from "@/lib/generated/api"
import { createRoleMutation, deleteRoleMutation, listRolesOptions, listRolesQueryKey, updateRoleMutation } from "@/lib/generated/api/@tanstack/react-query.gen"

export const Route = createFileRoute("/_app/admin/roles")({
  component: AdminRolesPage,
})

const PAGE_SIZE = 25
const PROTECTED_ROLE_SLUGS = new Set(["application-access", "superuser"])
const PROTECTED_ROLE_NAMES = new Set(["Application Access", "Superuser"])

function isProtectedRole(role: Role): boolean {
  return PROTECTED_ROLE_SLUGS.has(role.slug) || PROTECTED_ROLE_NAMES.has(role.name)
}

function AdminRolesPage() {
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const [newRoleName, setNewRoleName] = useState("")
  const [editingRole, setEditingRole] = useState<Role | null>(null)
  const [editName, setEditName] = useState("")
  const [roleToDelete, setRoleToDelete] = useState<Role | null>(null)

  const newRoleId = useId()
  const editRoleId = useId()
  const tableHeadingId = useId()

  const { data: rolePage, isLoading, isError } = useQuery(listRolesOptions({ query: { currentPage: page, pageSize: PAGE_SIZE } }))

  const createRole = useMutation({
    ...createRoleMutation(),
    onSuccess: (created) => {
      setNewRoleName("")
      void queryClient.invalidateQueries({ queryKey: listRolesQueryKey() })
      toast.success(`Created role "${created.name}"`)
    },
    onError: (error) => {
      toast.error("Unable to create role", { description: extractApiErrorMessage(error, "Try again") })
    },
  })

  const updateRole = useMutation({
    ...updateRoleMutation(),
    onSuccess: () => {
      setEditingRole(null)
      void queryClient.invalidateQueries({ queryKey: listRolesQueryKey() })
      toast.success("Role updated")
    },
    onError: (error) => {
      toast.error("Unable to update role", { description: extractApiErrorMessage(error, "Try again") })
    },
  })

  const deleteRole = useMutation({
    ...deleteRoleMutation(),
    onSuccess: () => {
      setRoleToDelete(null)
      void queryClient.invalidateQueries({ queryKey: listRolesQueryKey() })
      toast.success("Role deleted")
    },
    onError: (error) => {
      toast.error("Unable to delete role", { description: extractApiErrorMessage(error, "Try again") })
    },
  })

  const handleCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!newRoleName.trim()) return
    createRole.mutate({ body: { name: newRoleName.trim() } })
  }

  const handleUpdate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editingRole || !editName.trim()) return
    updateRole.mutate({ path: { role_id: editingRole.id }, body: { name: editName.trim() } })
  }

  const roles = rolePage?.items ?? []
  const total = rolePage?.total ?? roles.length
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <PageContainer className="flex-1 space-y-8">
      <PageHeader eyebrow="Administration" title="Roles" description="Create and manage RBAC roles. Built-in system roles are protected from modification." />
      <AdminNav />

      <PageSection>
        <Card>
          <CardHeader>
            <CardTitle>Create Role</CardTitle>
            <CardDescription>Define a custom application role to assign to users.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="w-full space-y-1.5 sm:max-w-sm">
                <Label htmlFor={newRoleId}>Role name</Label>
                <Input id={newRoleId} placeholder="e.g. Support Analyst" value={newRoleName} onChange={(event) => setNewRoleName(event.target.value)} required />
              </div>
              <Button type="submit" disabled={createRole.isPending || !newRoleName.trim()}>
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                Create role
              </Button>
            </form>
          </CardContent>
        </Card>
      </PageSection>

      <PageSection delay={0.05}>
        <Card>
          <CardHeader>
            <CardTitle id={tableHeadingId}>System &amp; Custom Roles ({total})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {isLoading && <SkeletonTable rows={4} />}
            {!isLoading && (isError || !rolePage) && <p className="text-muted-foreground">We could not load roles.</p>}
            {!isLoading && !isError && rolePage && (
              <>
                <section aria-labelledby={tableHeadingId} className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Name</TableHead>
                        <TableHead>Slug</TableHead>
                        <TableHead>Protection</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {roles.map((role) => {
                        const isProtected = isProtectedRole(role)
                        return (
                          <TableRow key={role.id}>
                            <TableCell className="font-medium">{role.name}</TableCell>
                            <TableCell className="font-mono text-xs text-muted-foreground">{role.slug}</TableCell>
                            <TableCell>
                              {isProtected ? (
                                <Badge variant="secondary" className="gap-1">
                                  <Shield className="h-3 w-3" aria-hidden="true" />
                                  Protected
                                </Badge>
                              ) : (
                                <Badge variant="outline">Custom</Badge>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-2">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={isProtected}
                                  aria-label={`Edit ${role.name}`}
                                  onClick={() => {
                                    setEditingRole(role)
                                    setEditName(role.name)
                                  }}
                                >
                                  <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                                  Edit
                                </Button>
                                <Button type="button" variant="outline" size="sm" disabled={isProtected} aria-label={`Delete ${role.name}`} onClick={() => setRoleToDelete(role)}>
                                  <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                                  Delete
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                </section>
                <PaginationFooter page={page} totalPages={totalPages} total={total} onPageChange={setPage} />
              </>
            )}
          </CardContent>
        </Card>
      </PageSection>

      <Dialog open={editingRole !== null} onOpenChange={(open) => !open && setEditingRole(null)}>
        <DialogContent>
          <form onSubmit={handleUpdate} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Edit role</DialogTitle>
              <DialogDescription>Rename custom role "{editingRole?.name}".</DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor={editRoleId}>Role name</Label>
              <Input id={editRoleId} value={editName} onChange={(event) => setEditName(event.target.value)} required />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditingRole(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={updateRole.isPending || !editName.trim()}>
                Save role
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={roleToDelete !== null} onOpenChange={(open) => !open && setRoleToDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete role</DialogTitle>
            <DialogDescription>Permanently delete role "{roleToDelete?.name}"?</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRoleToDelete(null)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={deleteRole.isPending} onClick={() => roleToDelete && deleteRole.mutate({ path: { role_id: roleToDelete.id } })}>
              Confirm delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  )
}
