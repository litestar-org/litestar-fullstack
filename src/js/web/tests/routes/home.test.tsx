import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { buildTeam, buildUser, jsonResponse, mockApi, renderApp, setUpApiClient, tearDownApp } from "../support/app"

describe("HomePage enhancements", () => {
  beforeEach(setUpApiClient)
  afterEach(tearDownApp)

  it("shows unverified email banner with resend action, recent jobs, and developer MCP quickstart", async () => {
    let resendBody: Record<string, unknown> = {}
    const api = mockApi({
      "GET /api/me": buildUser({ email: "new@example.com", isVerified: false }),
      "GET /api/teams": { items: [buildTeam()], total: 1 },
      "GET /api/queues/tasks": {
        items: [{ taskId: "job-1", taskName: "team.summary_report", queue: "default", status: "completed" }],
        total: 1,
        limit: 4,
        offset: 0,
      },
      "POST /api/access/verification": async (request) => {
        resendBody = await request.json()
        return jsonResponse({ detail: "Sent" })
      },
    })

    const user = userEvent.setup()
    renderApp("/home")

    expect(await screen.findByText(/not yet verified/i)).toBeInTheDocument()
    expect(await screen.findByText("team.summary_report")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /issue mcp api key/i })).toHaveAttribute("href", "/settings/api-keys")
    expect(screen.getByRole("link", { name: /browse tags catalog/i })).toHaveAttribute("href", "/tags")

    await user.click(screen.getByRole("button", { name: /resend verification email/i }))
    await waitFor(() => expect(api.requestCount("POST /api/access/verification")).toBe(1))
    expect(resendBody).toEqual({ identifier: "new@example.com" })
  })

  it("renders retry error fallback when teams fail to load", async () => {
    mockApi({
      "GET /api/me": buildUser(),
      "GET /api/teams": () => jsonResponse({ detail: "Server error" }, 500),
      "GET /api/queues/tasks": { items: [], total: 0, limit: 4, offset: 0 },
    })

    renderApp("/home")

    expect(await screen.findByText(/we could not load your teams right now/i)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument()
  })
})
