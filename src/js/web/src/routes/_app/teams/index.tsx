import { createFileRoute, Link, useSearch } from "@tanstack/react-router"
import { Plus } from "lucide-react"
import { z } from "zod"
import { TeamList } from "@/components/teams/team-list"
import { Button } from "@/components/ui/button"
import { PageContainer, PageHeader, PageSection } from "@/components/ui/page-layout"

const teamsSearchSchema = z.object({
  tag: z.string().optional(),
})

export const Route = createFileRoute("/_app/teams/")({
  validateSearch: (search) => teamsSearchSchema.parse(search),
  component: TeamsPage,
})

function TeamsPage() {
  const { tag } = useSearch({ from: "/_app/teams/" })

  return (
    <PageContainer className="flex-1 space-y-8">
      <PageHeader
        eyebrow="Workspace"
        title="Teams"
        description="Manage your teams and collaborate with members."
        actions={
          <Button size="sm" asChild>
            <Link to="/teams/new">
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> New team
            </Link>
          </Button>
        }
      />
      <PageSection>
        <TeamList initialTag={tag} />
      </PageSection>
    </PageContainer>
  )
}
