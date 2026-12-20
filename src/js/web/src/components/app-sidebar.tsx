import { useQuery } from "@tanstack/react-query"
import { Activity, Building2, FileText, Home, Key, ListTodo, Shield, ShieldCheck, Tag, Tags, User, Users } from "lucide-react"
import type * as React from "react"
import { useEffect } from "react"
import { NavMain, type NavSection } from "@/components/nav-main"
import { NavTeams } from "@/components/nav-teams"
import { NavUser } from "@/components/nav-user"
import { TeamSwitcher } from "@/components/team-switcher"
import { ThemeToggle } from "@/components/theme-toggle"
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarRail } from "@/components/ui/sidebar"
import { useAuthStore } from "@/lib/auth"
import type { Team } from "@/lib/generated/api"
import { listTeamsOptions } from "@/lib/generated/api/@tanstack/react-query.gen"

const WORKSPACE_NAV_SECTIONS: NavSection[] = [
  { title: "Home", to: "/home", icon: Home, exact: true },
  {
    title: "Teams",
    to: "/teams",
    icon: Users,
    subLinks: [
      { title: "All teams", to: "/teams" },
      { title: "Create new", to: "/teams/new" },
    ],
  },
  { title: "Tasks & Reports", to: "/tasks", icon: ListTodo },
  { title: "Tags", to: "/tags", icon: Tag },
]

const SETTINGS_NAV_SECTIONS: NavSection[] = [
  { title: "Profile", to: "/profile", icon: User, exact: true },
  { title: "Security", to: "/settings/security", icon: Shield, exact: true },
  { title: "API Keys", to: "/settings/api-keys", icon: Key, exact: true },
]

const ADMIN_NAV_SECTIONS: NavSection[] = [
  { title: "Overview", to: "/admin", icon: ShieldCheck, exact: true },
  { title: "Users", to: "/admin/users", icon: Users },
  { title: "Roles", to: "/admin/roles", icon: Shield },
  { title: "Tags", to: "/admin/tags", icon: Tags },
  { title: "Teams", to: "/admin/teams", icon: Building2 },
  { title: "Queues", to: "/admin/queues", icon: Activity },
  { title: "Audit Logs", to: "/admin/audit", icon: FileText },
]

function joinTeamIds(teams: Team[]): string {
  return teams.map((team) => team.id).join("|")
}

export function AppSidebar(props: React.ComponentProps<typeof Sidebar>) {
  const { teams, currentTeam, setTeams, setCurrentTeam, user, isAuthenticated } = useAuthStore()

  const {
    data: teamPage,
    isLoading,
    isError,
  } = useQuery({
    ...listTeamsOptions(),
    enabled: isAuthenticated,
  })
  const fetchedTeams = teamPage?.items ?? []

  const fetchedTeamIds = joinTeamIds(fetchedTeams)
  const storedTeamIds = joinTeamIds(teams)

  useEffect(() => {
    if (isLoading || isError || fetchedTeamIds === storedTeamIds) {
      return
    }
    setTeams(fetchedTeams)
  }, [isError, isLoading, setTeams, storedTeamIds, fetchedTeamIds, fetchedTeams])

  const switchableTeams = fetchedTeams.length > 0 ? fetchedTeams : teams

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader>
        <TeamSwitcher teams={switchableTeams} currentTeam={currentTeam} onTeamSelect={setCurrentTeam} />
      </SidebarHeader>
      <SidebarContent>
        <NavMain label="Workspace" sections={WORKSPACE_NAV_SECTIONS} />
        <NavMain label="Settings" sections={SETTINGS_NAV_SECTIONS} />
        {user?.isSuperuser && <NavMain label="Admin" sections={ADMIN_NAV_SECTIONS} />}
        {teams.length > 0 && <NavTeams teams={teams} />}
      </SidebarContent>
      <SidebarFooter>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <NavUser />
          </div>
          <div className="shrink-0 group-data-[collapsible=icon]:hidden">
            <ThemeToggle />
          </div>
        </div>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
