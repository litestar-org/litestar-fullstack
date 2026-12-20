import { fireEvent, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { buildUser, jsonResponse, mockApi, renderApp, setUpApiClient, tearDownApp } from "../support/app"

class SilentFakeWebSocket extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  readyState = SilentFakeWebSocket.OPEN
  send = vi.fn()
  close = vi.fn()
}

describe("Admin Teams, Queues, and Audit flows", () => {
  const originalWebSocket = globalThis.WebSocket

  beforeEach(() => {
    setUpApiClient()
    globalThis.WebSocket = SilentFakeWebSocket as unknown as typeof WebSocket
  })

  afterEach(() => {
    globalThis.WebSocket = originalWebSocket
    tearDownApp()
  })

  it("renders team detail members, updates team, and deletes with confirmation", async () => {
    let deleted = false
    mockApi({
      "GET /api/me": buildUser({ isSuperuser: true }),
      "GET /api/teams": { items: [], total: 0 },
      "GET /api/admin/teams": { items: [], total: 0 },
      "GET /api/admin/teams/team-1": {
        id: "team-1",
        name: "Core",
        slug: "core",
        description: "Core services",
        isActive: true,
        memberCount: 1,
        ownerEmail: "owner@example.com",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        members: [{ isOwner: true, role: "ADMIN", user: { id: "u-1", email: "owner@example.com", name: "Owner User" } }],
      },
      "GET /api/admin/audit/target/team/team-1": {
        items: [{ id: "log-t1", action: "team.updated", actorEmail: "admin@example.com", createdAt: "2026-11-24T12:00:00Z" }],
        total: 1,
      },
      "DELETE /api/admin/teams/team-1": () => {
        deleted = true
        return new Response(null, { status: 204 })
      },
    })

    const user = userEvent.setup()
    const { router } = renderApp("/admin/teams/team-1")

    expect(await screen.findByText("Owner User")).toBeInTheDocument()
    expect(screen.getByText("team.updated")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: /^delete team$/i }))
    expect(deleted).toBe(false)
    await user.click(await screen.findByRole("button", { name: /confirm delete team/i }))
    await waitFor(() => expect(router.state.location.pathname).toBe("/admin/teams"))
    expect(deleted).toBe(true)
  })

  it("opens confirmation dialog before cancelling a queue task", async () => {
    let cancelled = false
    mockApi({
      "GET /api/me": buildUser({ isSuperuser: true }),
      "GET /api/teams": { items: [], total: 0 },
      "GET /api/admin/queues/tasks": {
        items: [{ taskId: "task-99", taskName: "send_email", queue: "emails", status: "running", retryCount: 0, maxRetries: 3 }],
        total: 1,
        limit: 25,
        offset: 0,
      },
      "POST /api/admin/queues/tasks/task-99/cancel": () => {
        cancelled = true
        return jsonResponse({ taskId: "task-99", cancelled: true })
      },
    })

    const user = userEvent.setup()
    renderApp("/admin/queues")

    await user.click(await screen.findByRole("button", { name: /^cancel$/i }))
    expect(cancelled).toBe(false)
    await user.click(await screen.findByRole("button", { name: /confirm cancel task/i }))
    await waitFor(() => expect(cancelled).toBe(true))
  })

  it("serializes audit date picker to UTC end-of-day ISO and opens Inspect drawer with full audit details", async () => {
    let capturedEndDate: string | null = null
    mockApi({
      "GET /api/me": buildUser({ isSuperuser: true }),
      "GET /api/teams": { items: [], total: 0 },
      "GET /api/admin/audit": (request) => {
        capturedEndDate = new URL(request.url).searchParams.get("end_date")
        return jsonResponse({
          items: [{ id: "audit-42", action: "api_key.created", actorEmail: "admin@example.com", targetLabel: "MCP Key", createdAt: "2026-11-24T12:00:00Z" }],
          total: 1,
        })
      },
      "GET /api/admin/audit/audit-42": {
        id: "audit-42",
        action: "api_key.created",
        actorEmail: "admin@example.com",
        actorId: "u-admin",
        targetType: "api_key",
        targetLabel: "MCP Key",
        ipAddress: "203.0.113.42",
        userAgent: "LitestarTest/1.0",
        details: { scopes: ["read", "mcp"] },
        createdAt: "2026-11-24T12:00:00Z",
      },
    })

    const user = userEvent.setup()
    renderApp("/admin/audit")

    expect(await screen.findByText("api_key.created")).toBeInTheDocument()

    const dateInput = screen.getByLabelText(/created on or before/i)
    fireEvent.change(dateInput, { target: { value: "2026-11-24" } })
    await waitFor(() => expect(capturedEndDate).toBe("2026-11-24T23:59:59.999Z"))

    await user.click(screen.getByRole("button", { name: /inspect/i }))
    expect(await screen.findByText("203.0.113.42")).toBeInTheDocument()
    expect(screen.getByText("LitestarTest/1.0")).toBeInTheDocument()
    expect(screen.getByText(/"mcp"/)).toBeInTheDocument()
  })
})
