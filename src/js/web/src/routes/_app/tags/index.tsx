import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { Plus, Search, Tag } from "lucide-react"
import { type FormEvent, useId, useState } from "react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageContainer, PageHeader, PageSection } from "@/components/ui/page-layout"
import { PaginationFooter } from "@/components/ui/pagination-footer"
import { SkeletonTable } from "@/components/ui/skeleton"
import { extractApiErrorMessage } from "@/lib/api-client"
import { createTagMutation, listTagsOptions, listTagsQueryKey } from "@/lib/generated/api/@tanstack/react-query.gen"

export const Route = createFileRoute("/_app/tags/")({
  component: TagsCatalogPage,
})

const PAGE_SIZE = 24

function TagsCatalogPage() {
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState("")
  const [newTagName, setNewTagName] = useState("")
  const searchInputId = useId()
  const newTagId = useId()

  const {
    data: tagPage,
    isLoading,
    isError,
  } = useQuery(
    listTagsOptions({
      query: {
        currentPage: page,
        pageSize: PAGE_SIZE,
        searchString: search.trim() || undefined,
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
      toast.error("Unable to create tag", {
        description: extractApiErrorMessage(error, "Try a different tag name"),
      })
    },
  })

  const handleCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = newTagName.trim()
    if (!trimmed) return
    createTag.mutate({ body: { name: trimmed } })
  }

  const tags = tagPage?.items ?? []
  const total = tagPage?.total ?? tags.length
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <PageContainer className="flex-1 space-y-8">
      <PageHeader eyebrow="Workspace" title="Tags Catalog" description="Browse shared workspace tags, create new tags, and filter teams by topic." />

      <PageSection>
        <Card>
          <CardHeader>
            <CardTitle>Create a Tag</CardTitle>
            <CardDescription>Tags can be attached to teams for faster discovery across the workspace and MCP tools.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="w-full space-y-2 sm:max-w-sm">
                <Label htmlFor={newTagId}>Tag name</Label>
                <Input
                  id={newTagId}
                  placeholder="e.g. backend, platform, design"
                  value={newTagName}
                  onChange={(event) => setNewTagName(event.target.value)}
                  disabled={createTag.isPending}
                  required
                />
              </div>
              <Button type="submit" disabled={createTag.isPending || !newTagName.trim()}>
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                {createTag.isPending ? "Creating..." : "Create tag"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </PageSection>

      <PageSection delay={0.05}>
        <Card>
          <CardHeader>
            <CardTitle>All Tags</CardTitle>
            <CardDescription>Click any tag to view teams labeled with it.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <search aria-label="Search tags" className="relative max-w-md">
              <label htmlFor={searchInputId} className="sr-only">
                Search tags
              </label>
              <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                id={searchInputId}
                placeholder="Search tags..."
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value)
                  setPage(1)
                }}
                className="pl-10"
              />
            </search>

            {isLoading && <SkeletonTable rows={4} />}
            {!isLoading && (isError || !tagPage) && <p className="text-sm text-muted-foreground">We could not load tags.</p>}
            {!isLoading && !isError && tagPage && (
              <>
                {tags.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">No tags found.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {tags.map((tag) => (
                      <Link key={tag.id} to="/teams" search={{ tag: tag.slug }} className="inline-flex">
                        <Badge variant="secondary" className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm hover:bg-accent">
                          <Tag className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                          <span>#{tag.name}</span>
                        </Badge>
                      </Link>
                    ))}
                  </div>
                )}

                <PaginationFooter page={page} totalPages={totalPages} total={total} onPageChange={setPage} />
              </>
            )}
          </CardContent>
        </Card>
      </PageSection>
    </PageContainer>
  )
}
