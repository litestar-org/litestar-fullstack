import { screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { buildUser, mockApi, renderApp, setUpApiClient, tearDownApp } from "../support/app"

describe("AppLayout", () => {
  beforeEach(setUpApiClient)
  afterEach(tearDownApp)

  it("renders a single main landmark with skip link, breadcrumbs, and empty-team CTA", async () => {
    mockApi({
      "GET /api/me": buildUser({ isSuperuser: true }),
      "GET /api/teams": { items: [], total: 0, limit: 20, offset: 0 },
    })

    renderApp("/settings/security")

    expect(await screen.findByRole("link", { name: /skip to content/i })).toHaveAttribute("href", "#main-content")

    const mains = document.querySelectorAll("main")
    expect(mains).toHaveLength(1)
    expect(mains[0]).toHaveAttribute("id", "main-content")

    const breadcrumb = screen.getByRole("navigation", { name: /breadcrumb/i })
    expect(breadcrumb).toHaveTextContent("Settings")
    expect(breadcrumb).toHaveTextContent("Security")

    await waitFor(() => {
      expect(document.title).toBe("Security | Litestar Fullstack")
    })
    expect(screen.getByText(/create your first team/i)).toBeInTheDocument()
  })
})
