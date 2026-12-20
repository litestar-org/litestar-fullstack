import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { Check, ChevronRight, Plus, Search, Shield, Users, X } from "lucide-react"
import { useEffect, useId, useMemo, useState } from "react"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { PaginationFooter } from "@/components/ui/pagination-footer"
import { SkeletonCard } from "@/components/ui/skeleton"
import { useAuthStore } from "@/lib/auth"
import type { Team } from "@/lib/generated/api"
import { listTeamsOptions } from "@/lib/generated/api/@tanstack/react-query.gen"
import { cn } from "@/lib/utils"

const PAGE_SIZE = 18

function getTeamInitials(name: string): string {
  return name
    .split(/\s+/)
    .map((word) => word[0])
    .join("")
    .toUpperCase()
    .slice(0, 2)
}

const TEAM_AVATAR_COLORS = [
  "bg-blue-500/15 text-blue-600 dark:text-blue-400",
  "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  "bg-violet-500/15 text-violet-600 dark:text-violet-400",
  "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  "bg-cyan-500/15 text-cyan-600 dark:text-cyan-400",
  "bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-400",
  "bg-orange-500/15 text-orange-600 dark:text-orange-400",
]

function getTeamColor(name: string): string {
  const codePointSum = [...name].reduce((sum, character) => sum + (character.codePointAt(0) ?? 0), 0)
  return TEAM_AVATAR_COLORS[codePointSum % TEAM_AVATAR_COLORS.length]
}

interface TeamListProps {
  initialTag?: string
}

export function TeamList({ initialTag }: Readonly<TeamListProps>) {
  const navigate = useNavigate()
  const { user, currentTeam, setCurrentTeam, setTeams } = useAuthStore()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState("")
  const [selectedTag, setSelectedTag] = useState<string>(initialTag ?? "")
  const searchInputId = useId()

  useEffect(() => {
    setSelectedTag(initialTag ?? "")
  }, [initialTag])

  const { data: teamPage, isLoading, isError } = useQuery(page === 1 ? listTeamsOptions() : listTeamsOptions({ query: { currentPage: page, pageSize: PAGE_SIZE } }))
  const teams = teamPage?.items ?? []

  useEffect(() => {
    if (!isLoading && !isError && page === 1) {
      setTeams(teams)
    }
  }, [isError, isLoading, page, setTeams, teams])

  const availableTags = useMemo(() => {
    const bySlug = new Map<string, string>()
    for (const team of teams) {
      for (const tag of team.tags ?? []) {
        bySlug.set(tag.slug, tag.name)
      }
    }
    return Array.from(bySlug.entries()).map(([slug, name]) => ({ slug, name }))
  }, [teams])

  const searchTerm = search.trim().toLowerCase()
  const normalizedTag = selectedTag.trim().toLowerCase()
  const filteredTeams = teams.filter((team) => {
    const matchesSearch = !searchTerm || team.name.toLowerCase().includes(searchTerm) || team.description?.toLowerCase().includes(searchTerm)
    const matchesTag = !normalizedTag || (team.tags ?? []).some((tag) => tag.slug.toLowerCase() === normalizedTag || tag.name.toLowerCase() === normalizedTag)
    return matchesSearch && matchesTag
  })

  const total = teamPage?.total ?? teams.length
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  const handleSelectTag = (slug: string) => {
    const next = slug === selectedTag ? "" : slug
    setSelectedTag(next)
    void navigate({ to: "/teams", search: next ? { tag: next } : {}, replace: true })
  }

  if (isLoading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <SkeletonCard />
        <SkeletonCard />
        <SkeletonCard />
      </div>
    )
  }

  if (isError) {
    return (
      <Card className="border-dashed border-destructive/30 bg-destructive/5">
        <CardContent className="py-12 text-center">
          <p className="text-muted-foreground">We couldn't load teams yet. Try refreshing.</p>
        </CardContent>
      </Card>
    )
  }

  if (teams.length === 0 && page === 1) {
    return (
      <Card className="border-2 border-dashed">
        <CardContent className="space-y-6 py-16 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-primary/10">
            <Users className="h-8 w-8 text-primary" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <h2 className="text-lg font-semibold">Create your first team</h2>
            <p className="mx-auto max-w-md text-sm text-muted-foreground">
              Teams help you organize members and control access across the app. Get started by creating your first team.
            </p>
          </div>
          <Button asChild size="lg">
            <Link to="/teams/new">
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              Create team
            </Link>
          </Button>
        </CardContent>
      </Card>
    )
  }

  const isFiltered = Boolean(searchTerm || normalizedTag)

  return (
    <div className="space-y-6">
      <search aria-label="Filter teams" className="space-y-3">
        <div className="relative max-w-md">
          <label htmlFor={searchInputId} className="sr-only">
            Search teams
          </label>
          <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input id={searchInputId} placeholder="Search teams on this page..." value={search} onChange={(event) => setSearch(event.target.value)} className="pl-10" />
        </div>

        {(availableTags.length > 0 || normalizedTag) && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">Filter current page by tag:</span>
            {availableTags.map((tag) => {
              const active = tag.slug.toLowerCase() === normalizedTag
              return (
                <Button key={tag.slug} type="button" variant={active ? "default" : "outline"} size="sm" className="h-7 px-2.5 text-xs" onClick={() => handleSelectTag(tag.slug)}>
                  #{tag.name}
                </Button>
              )
            })}
            {normalizedTag && (
              <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => handleSelectTag("")}>
                <X className="mr-1 h-3 w-3" aria-hidden="true" />
                Clear tag filter ({selectedTag})
              </Button>
            )}
          </div>
        )}
      </search>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {filteredTeams.map((team) => (
          <TeamCard key={team.id} team={team} isActive={currentTeam?.id === team.id} currentUserId={user?.id} onSelect={setCurrentTeam} />
        ))}
      </div>

      {filteredTeams.length === 0 && isFiltered && (
        <Card className="border-dashed">
          <CardContent className="py-12 text-center">
            <p className="text-muted-foreground">
              No teams on this page match {search ? `"${search}"` : ""}
              {search && normalizedTag ? " and " : ""}
              {normalizedTag ? `#${selectedTag}` : ""}.
            </p>
          </CardContent>
        </Card>
      )}

      <div className="space-y-3">
        {filteredTeams.length > 0 && (
          <p className="text-center text-xs text-muted-foreground">
            Showing {filteredTeams.length} of {teams.length} team
            {teams.length === 1 ? "" : "s"}
            {isFiltered ? " (filtered on current page)" : ""}
          </p>
        )}
        {totalPages > 1 && <PaginationFooter page={page} totalPages={totalPages} total={total} onPageChange={setPage} />}
      </div>
    </div>
  )
}

interface TeamCardProps {
  team: Team
  isActive: boolean
  currentUserId: string | undefined
  onSelect: (team: Team) => void
}

function TeamCard({ team, isActive, currentUserId, onSelect }: Readonly<TeamCardProps>) {
  const tags = team.tags ?? []
  const memberCount = team.members?.length ?? 0
  const membership = team.members?.find((member) => member.userId === currentUserId)
  const isOwner = membership?.isOwner
  const isAdmin = membership?.role === "ADMIN"

  return (
    <Card
      className={`group relative overflow-hidden transition-all hover:shadow-md ${
        isActive ? "border-primary/50 bg-primary/5 shadow-primary/10 shadow-sm ring-1 ring-primary/20" : "border-border/60 hover:border-border"
      }`}
    >
      {isActive && <div className="absolute inset-y-0 left-0 w-1 bg-primary" />}

      <CardHeader className="pb-3">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => onSelect(team)}
            className="group/avatar relative rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={isActive ? `${team.name} (current team)` : `Switch active team to ${team.name}`}
            aria-pressed={isActive}
          >
            <Avatar className={cn("h-12 w-12 transition-all", getTeamColor(team.name), !isActive && "group-hover/avatar:ring-2 group-hover/avatar:ring-primary/30")}>
              <AvatarFallback className={`text-sm font-semibold ${getTeamColor(team.name)}`}>{getTeamInitials(team.name)}</AvatarFallback>
            </Avatar>
            {isActive && (
              <div className="absolute -right-1 -bottom-1 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground ring-2 ring-background">
                <Check className="h-3 w-3" aria-hidden="true" />
              </div>
            )}
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <Link to="/teams/$teamId" params={{ teamId: team.id }} className="truncate font-semibold text-foreground hover:underline">
                {team.name}
              </Link>
            </div>
            <div className="mt-1 flex items-center gap-2">
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <Users className="h-3 w-3" aria-hidden="true" />
                {memberCount} member{memberCount !== 1 ? "s" : ""}
              </span>
              {(isOwner || isAdmin) && (
                <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-medium">
                  {isOwner ? (
                    "Owner"
                  ) : (
                    <>
                      <Shield className="mr-0.5 h-2.5 w-2.5" aria-hidden="true" />
                      Admin
                    </>
                  )}
                </Badge>
              )}
            </div>
          </div>
        </div>
      </CardHeader>

      <CardContent className="pt-0">
        {team.description ? (
          <p className="min-h-10 line-clamp-2 text-sm text-muted-foreground">{team.description}</p>
        ) : (
          <p className="min-h-10 text-sm italic text-muted-foreground/60">No description</p>
        )}

        {tags.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {tags.slice(0, 3).map((tag) => (
              <Badge key={tag.id} variant="secondary" className="px-2 py-0.5 text-[10px]">
                {tag.name}
              </Badge>
            ))}
            {tags.length > 3 && (
              <Badge variant="outline" className="px-2 py-0.5 text-[10px]">
                +{tags.length - 3}
              </Badge>
            )}
          </div>
        )}

        <div className="mt-4 border-t border-border/60 pt-3">
          <Link
            to="/teams/$teamId"
            params={{ teamId: team.id }}
            className="group/link flex items-center justify-between text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>View team</span>
            <ChevronRight className="h-4 w-4 transition-transform group-hover/link:translate-x-0.5" aria-hidden="true" />
          </Link>
        </div>
      </CardContent>
    </Card>
  )
}
