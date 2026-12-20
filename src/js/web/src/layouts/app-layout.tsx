import { Link, Outlet, useRouterState } from "@tanstack/react-router"
import { Fragment, useEffect } from "react"
import { AppSidebar } from "@/components/app-sidebar"
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb"
import { Separator } from "@/components/ui/separator"
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar"
import { useAuthStore } from "@/lib/auth"

interface BreadcrumbSegment {
  label: string
  to?: string
}

function resolveBreadcrumbs(pathname: string, currentTeamName: string | undefined): BreadcrumbSegment[] {
  if (pathname === "/home") {
    return [{ label: "Home" }]
  }
  if (pathname === "/teams") {
    return [{ label: "Workspace", to: "/home" }, { label: "Teams" }]
  }
  if (pathname === "/teams/new") {
    return [{ label: "Teams", to: "/teams" }, { label: "Create team" }]
  }
  if (pathname.startsWith("/teams/")) {
    return [{ label: "Teams", to: "/teams" }, { label: currentTeamName ?? "Team" }]
  }
  if (pathname === "/tasks") {
    return [{ label: "Workspace", to: "/home" }, { label: "Tasks" }]
  }
  if (pathname === "/tags") {
    return [{ label: "Workspace", to: "/home" }, { label: "Tags" }]
  }
  if (pathname === "/profile") {
    return [{ label: "Settings", to: "/profile" }, { label: "Profile" }]
  }
  if (pathname === "/settings/security") {
    return [{ label: "Settings", to: "/profile" }, { label: "Security" }]
  }
  if (pathname === "/settings/api-keys") {
    return [{ label: "Settings", to: "/profile" }, { label: "API Keys" }]
  }
  if (pathname === "/admin") {
    return [{ label: "Admin" }, { label: "Overview" }]
  }
  if (pathname === "/admin/users") {
    return [{ label: "Admin", to: "/admin" }, { label: "Users" }]
  }
  if (pathname.startsWith("/admin/users/")) {
    return [{ label: "Admin", to: "/admin" }, { label: "Users", to: "/admin/users" }, { label: "User detail" }]
  }
  if (pathname === "/admin/teams") {
    return [{ label: "Admin", to: "/admin" }, { label: "Teams" }]
  }
  if (pathname.startsWith("/admin/teams/")) {
    return [{ label: "Admin", to: "/admin" }, { label: "Teams", to: "/admin/teams" }, { label: "Team detail" }]
  }
  if (pathname === "/admin/roles") {
    return [{ label: "Admin", to: "/admin" }, { label: "Roles" }]
  }
  if (pathname === "/admin/tags") {
    return [{ label: "Admin", to: "/admin" }, { label: "Tags" }]
  }
  if (pathname === "/admin/queues") {
    return [{ label: "Admin", to: "/admin" }, { label: "Queues" }]
  }
  if (pathname === "/admin/audit") {
    return [{ label: "Admin", to: "/admin" }, { label: "Audit Logs" }]
  }
  return [{ label: "Dashboard" }]
}

export function AppLayout() {
  const currentTeam = useAuthStore((state) => state.currentTeam)
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })

  const crumbs = resolveBreadcrumbs(pathname, currentTeam?.name)
  const pageTitle = crumbs[crumbs.length - 1]?.label ?? "Dashboard"
  const isViewingCurrentTeam = currentTeam !== null && pathname.startsWith(`/teams/${currentTeam.id}`)

  useEffect(() => {
    document.title = `${pageTitle} | Litestar Fullstack`
  }, [pageTitle])

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main-content" className="visually-hidden">
        Skip to content
      </a>
      <SidebarProvider>
        <AppSidebar />
        <SidebarInset id="main-content" tabIndex={-1}>
          <header className="flex h-16 shrink-0 items-center gap-2 border-b border-border/60 bg-background/80 backdrop-blur">
            <div className="flex w-full items-center justify-between gap-4 px-4">
              <div className="flex items-center gap-2">
                <SidebarTrigger className="-ml-1" />
                <Separator orientation="vertical" className="mr-2 h-4" />
                <Breadcrumb>
                  <BreadcrumbList>
                    {crumbs.map((crumb, index) => {
                      const isLast = index === crumbs.length - 1
                      return (
                        <Fragment key={`${crumb.to ?? "current"}-${crumb.label}`}>
                          {index > 0 && <BreadcrumbSeparator />}
                          <BreadcrumbItem>
                            {isLast || !crumb.to ? (
                              <BreadcrumbPage className="font-medium">{crumb.label}</BreadcrumbPage>
                            ) : (
                              <BreadcrumbLink asChild>
                                <Link to={crumb.to}>{crumb.label}</Link>
                              </BreadcrumbLink>
                            )}
                          </BreadcrumbItem>
                        </Fragment>
                      )
                    })}
                  </BreadcrumbList>
                </Breadcrumb>
              </div>
              {currentTeam && pathname !== "/teams/new" && !isViewingCurrentTeam && (
                <Link
                  to="/teams/$teamId"
                  params={{ teamId: currentTeam.id }}
                  className="hidden items-center gap-2 rounded-full border border-border/60 bg-card/80 px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground md:flex"
                >
                  Active team
                  <span className="text-foreground">{currentTeam.name}</span>
                </Link>
              )}
            </div>
          </header>
          <Outlet />
        </SidebarInset>
      </SidebarProvider>
    </div>
  )
}
