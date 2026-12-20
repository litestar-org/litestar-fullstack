import { screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { buildUser, jsonResponse, mockApi, renderApp, setUpApiClient, tearDownApp } from "../support/app"

describe("AdminDashboardPage", () => {
  beforeEach(setUpApiClient)
  afterEach(tearDownApp)

  it("renders healthy 200 system health and accessible AdminNav with aria-current", async () => {
    mockApi({
      "GET /api/me": buildUser({ isSuperuser: true }),
      "GET /api/teams": { items: [], total: 0 },
      "GET /health": { app: "app", version: "0.2.0", databaseStatus: "online", queueStatus: "online" },
      "GET /api/admin/dashboard/stats": { totalUsers: 12, activeUsers: 10, verifiedUsers: 9, totalTeams: 3, activeTeams: 3, newUsersToday: 1, newUsersWeek: 4 },
      "GET /api/admin/dashboard/activity": { activities: [] },
    })

    renderApp("/admin")

    expect(await screen.findByText("Healthy")).toBeInTheDocument()
    const nav = screen.getByRole("navigation", { name: "Admin sections" })
    expect(nav).toBeInTheDocument()
    expect(within(nav).getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page")
    expect(within(nav).getByRole("link", { name: "Roles" })).toHaveAttribute("href", "/admin/roles")
    expect(within(nav).getByRole("link", { name: "Tags" })).toHaveAttribute("href", "/admin/tags")
  })

  it("renders degraded 503 system health payload cleanly without throwing", async () => {
    mockApi({
      "GET /api/me": buildUser({ isSuperuser: true }),
      "GET /api/teams": { items: [], total: 0 },
      "GET /health": () => jsonResponse({ app: "app", version: "0.2.0", databaseStatus: "online", queueStatus: "offline" }, 503),
      "GET /api/admin/dashboard/stats": { totalUsers: 1, activeUsers: 1, verifiedUsers: 1, totalTeams: 0, activeTeams: 0, newUsersToday: 0, newUsersWeek: 0 },
      "GET /api/admin/dashboard/activity": { activities: [] },
    })

    renderApp("/admin")

    expect(await screen.findByText("Degraded")).toBeInTheDocument()
    expect(screen.getByText(/HTTP 503/i)).toBeInTheDocument()
    expect(screen.getByText("offline")).toBeInTheDocument()
  })
})
