import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Pencil, Plus, Search, Trash2 } from "lucide-react"
import { type FormEvent, useEffect, useId, useState } from "react"
import { toast } from "sonner"
import { AdminNav } from "@/components/admin/admin-nav"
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
import type { Tag } from "@/lib/generated/api"
import { createTagMutation, deleteTagMutation, listTagsOptions, listTagsQueryKey, updateTagMutation } from "@/lib/generated/api/@tanstack/react-query.gen"

export const Route = createFileRoute("/_app/admin/tags")({
  component: AdminTagsPage,
})

const PAGE_SIZE = 25

function AdminTagsPage() {
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const [searchInput, setSearchInput] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const [newTagName, setNewTagName] = useState("")
  const [editingTag, setEditingTag] = useState<Tag | null>(null)
  const [editName, setEditName] = useState("")
  const [tagToDelete, setTagToDelete] = useState<Tag | null>(null)

  const searchId = useId()
  const newTagId = useId()
  const editTagId = useId()
  const tableHeadingId = useId()

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchInput.trim()), 150)
    return () => clearTimeout(timer)
  }, [searchInput])

  const {
    data: tagPage,
    isLoading,
    isError,
  } = useQuery(
    listTagsOptions({
      query: {
        currentPage: page,
        pageSize: PAGE_SIZE,
        searchString: debouncedSearch || undefined,
      },
    }),
  )

  const createTag = useMutation({
    ...createTagMutation(),
    onSuccess: (created) => {
      setNewTagName("")
      void queryClient.invalidateQueries({ queryKey: listTagsQueryKey() })
      toast.success(`Created tag #${created.name}`)
    },
    onError: (error) => {
      toast.error("Unable to create tag", { description: extractApiErrorMessage(error, "Try again") })
    },
  })

  const updateTag = useMutation({
    ...updateTagMutation(),
    onSuccess: () => {
      setEditingTag(null)
      void queryClient.invalidateQueries({ queryKey: listTagsQueryKey() })
      toast.success("Tag updated")
    },
    onError: (error) => {
      toast.error("Unable to update tag", { description: extractApiErrorMessage(error, "Try again") })
    },
  })

  const deleteTag = useMutation({
    ...deleteTagMutation(),
    onSuccess: () => {
      setTagToDelete(null)
      void queryClient.invalidateQueries({ queryKey: listTagsQueryKey() })
      toast.success("Tag deleted")
    },
    onError: (error) => {
      toast.error("Unable to delete tag", { description: extractApiErrorMessage(error, "Try again") })
    },
  })

  const handleCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!newTagName.trim()) return
    createTag.mutate({ body: { name: newTagName.trim() } })
  }

  const handleUpdate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editingTag || !editName.trim()) return
    updateTag.mutate({ path: { tag_id: editingTag.id }, body: { name: editName.trim() } })
  }

  const tags = tagPage?.items ?? []
  const total = tagPage?.total ?? tags.length
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <PageContainer className="flex-1 space-y-8">
      <PageHeader eyebrow="Administration" title="Tags" description="Create, rename, and remove workspace tags." />
      <AdminNav />

      <PageSection>
        <Card>
          <CardHeader>
            <CardTitle>Create Tag</CardTitle>
            <CardDescription>Add a tag to the shared taxonomy.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="w-full space-y-1.5 sm:max-w-sm">
                <Label htmlFor={newTagId}>Tag name</Label>
                <Input id={newTagId} placeholder="e.g. infrastructure" value={newTagName} onChange={(event) => setNewTagName(event.target.value)} required />
              </div>
              <Button type="submit" disabled={createTag.isPending || !newTagName.trim()}>
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                Create tag
              </Button>
            </form>
          </CardContent>
        </Card>
      </PageSection>

      <PageSection delay={0.05}>
        <Card>
          <CardHeader>
            <CardTitle id={tableHeadingId}>Tags ({total})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <search aria-label="Search tags" className="relative max-w-md">
              <label htmlFor={searchId} className="sr-only">
                Search tags
              </label>
              <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                id={searchId}
                placeholder="Search tags..."
                value={searchInput}
                onChange={(event) => {
                  setSearchInput(event.target.value)
                  setPage(1)
                }}
                className="pl-10"
              />
            </search>

            {isLoading && <SkeletonTable rows={5} />}
            {!isLoading && (isError || !tagPage) && <p className="text-muted-foreground">We could not load tags.</p>}
            {!isLoading && !isError && tagPage && (
              <>
                <section aria-labelledby={tableHeadingId} className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Name</TableHead>
                        <TableHead>Slug</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {tags.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={3} className="text-center text-muted-foreground">
                            No tags found.
                          </TableCell>
                        </TableRow>
                      )}
                      {tags.map((tag) => (
                        <TableRow key={tag.id}>
                          <TableCell className="font-medium">{tag.name}</TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">{tag.slug}</TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                aria-label={`Edit ${tag.name}`}
                                onClick={() => {
                                  setEditingTag(tag)
                                  setEditName(tag.name)
                                }}
                              >
                                <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                                Edit
                              </Button>
                              <Button type="button" variant="outline" size="sm" aria-label={`Delete ${tag.name}`} onClick={() => setTagToDelete(tag)}>
                                <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                                Delete
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </section>
                <PaginationFooter page={page} totalPages={totalPages} total={total} onPageChange={setPage} />
              </>
            )}
          </CardContent>
        </Card>
      </PageSection>

      <Dialog open={editingTag !== null} onOpenChange={(open) => !open && setEditingTag(null)}>
        <DialogContent>
          <form onSubmit={handleUpdate} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Edit tag</DialogTitle>
              <DialogDescription>Update the display name for #{editingTag?.name}.</DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor={editTagId}>Tag name</Label>
              <Input id={editTagId} value={editName} onChange={(event) => setEditName(event.target.value)} required />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditingTag(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={updateTag.isPending || !editName.trim()}>
                Save tag
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={tagToDelete !== null} onOpenChange={(open) => !open && setTagToDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete tag</DialogTitle>
            <DialogDescription>Remove tag #{tagToDelete?.name} from the catalog?</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setTagToDelete(null)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={deleteTag.isPending} onClick={() => tagToDelete && deleteTag.mutate({ path: { tag_id: tagToDelete.id } })}>
              Confirm delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  )
}
