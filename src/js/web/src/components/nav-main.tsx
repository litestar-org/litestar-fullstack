import { Link, useRouterState } from "@tanstack/react-router"
import { ChevronRight, type LucideIcon } from "lucide-react"

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem } from "@/components/ui/sidebar"

interface NavLink {
  title: string
  to: string
}

export interface NavSection extends NavLink {
  icon?: LucideIcon
  exact?: boolean
  subLinks?: NavLink[]
}

interface NavMainProps {
  label?: string
  sections: NavSection[]
}

function isRouteActive(pathname: string, to: string, exact = false): boolean {
  if (exact) {
    return pathname === to
  }
  return pathname === to || pathname.startsWith(`${to}/`)
}

export function NavMain({ label = "Workspace", sections }: Readonly<NavMainProps>) {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarMenu>
        {sections.map((section) => {
          const active = isRouteActive(pathname, section.to, section.exact)
          if (!section.subLinks || section.subLinks.length === 0) {
            return (
              <SidebarMenuItem key={section.to}>
                <SidebarMenuButton asChild isActive={active} tooltip={section.title}>
                  <Link to={section.to}>
                    {section.icon && <section.icon className="shrink-0" aria-hidden="true" />}
                    <span className="group-data-[collapsible=icon]:hidden">{section.title}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )
          }

          return (
            <Collapsible key={section.to} asChild defaultOpen={active} className="group/collapsible">
              <SidebarMenuItem>
                <CollapsibleTrigger asChild>
                  <SidebarMenuButton asChild isActive={active} tooltip={section.title}>
                    <Link to={section.to}>
                      {section.icon && <section.icon className="shrink-0" aria-hidden="true" />}
                      <span className="group-data-[collapsible=icon]:hidden">{section.title}</span>
                      <ChevronRight
                        className="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90 group-data-[collapsible=icon]:hidden"
                        aria-hidden="true"
                      />
                    </Link>
                  </SidebarMenuButton>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <SidebarMenuSub>
                    {section.subLinks.map((subLink) => (
                      <SidebarMenuSubItem key={subLink.to}>
                        <SidebarMenuSubButton asChild isActive={pathname === subLink.to}>
                          <Link to={subLink.to}>
                            <span>{subLink.title}</span>
                          </Link>
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    ))}
                  </SidebarMenuSub>
                </CollapsibleContent>
              </SidebarMenuItem>
            </Collapsible>
          )
        })}
      </SidebarMenu>
    </SidebarGroup>
  )
}
