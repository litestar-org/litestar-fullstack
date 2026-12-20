import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Search } from "lucide-react"
import { useEffect, useId, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { PaginationFooter } from "@/components/ui/pagination-footer"
import { SkeletonTable } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { adminListTeamsOptions } from "@/lib/generated/api/@tanstack/react-query.gen"

const PAGE_SIZE = 25

export function TeamTable() {
  const [page, setPage] = useState(1)
  const [searchInput, setSearchInput] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const searchId = useId()
  const tableHeadingId = useId()

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchInput.trim()), 150)
    return () => clearTimeout(timer)
  }, [searchInput])

  const {
    data: teamPage,
    isLoading,
    isError,
  } = useQuery(
    adminListTeamsOptions({
      query: {
        currentPage: page,
        pageSize: PAGE_SIZE,
        searchString: debouncedSearch || undefined,
      },
    }),
  )

  const teams = teamPage?.items ?? []
  const total = teamPage?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <Card>
      <CardHeader>
        <CardTitle id={tableHeadingId}>Teams ({total})</CardTitle>
        <CardDescription>Search teams across all workspaces or open a team to edit members and inspect audit history.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <search aria-label="Filter teams" className="relative max-w-md">
          <label htmlFor={searchId} className="sr-only">
            Search teams
          </label>
          <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            id={searchId}
            placeholder="Search teams by name or slug..."
            value={searchInput}
            onChange={(event) => {
              setSearchInput(event.target.value)
              setPage(1)
            }}
            className="pl-10"
          />
        </search>

        {isLoading && <SkeletonTable rows={6} />}
        {!isLoading && (isError || !teamPage) && <p className="text-muted-foreground">We could not load teams.</p>}
        {!isLoading && !isError && teamPage && (
          <>
            <section aria-labelledby={tableHeadingId} className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Slug</TableHead>
                    <TableHead>Members</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {teams.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-muted-foreground">
                        No teams found.
                      </TableCell>
                    </TableRow>
                  )}
                  {teams.map((team) => (
                    <TableRow key={team.id}>
                      <TableCell className="font-medium">{team.name}</TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">{team.slug}</TableCell>
                      <TableCell>{team.memberCount ?? 0}</TableCell>
                      <TableCell>
                        <Badge variant={team.isActive ? "default" : "secondary"}>{team.isActive ? "Active" : "Inactive"}</Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button asChild variant="outline" size="sm">
                          <Link to="/admin/teams/$teamId" params={{ teamId: team.id }}>
                            View
                          </Link>
                        </Button>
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
  )
}
