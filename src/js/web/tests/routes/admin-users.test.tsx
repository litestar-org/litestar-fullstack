import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { buildUser, jsonResponse, mockApi, renderApp, setUpApiClient, tearDownApp } from "../support/app"

describe("Admin Users flows", () => {
  beforeEach(setUpApiClient)
  afterEach(tearDownApp)

  it("validates password length and username != email local-part in Create User modal", async () => {
    let createdPayload: Record<string, unknown> | null = null
    mockApi({
      "GET /api/me": buildUser({ id: "admin-1", isSuperuser: true }),
      "GET /api/teams": { items: [], total: 0 },
      "GET /api/admin/users": { items: [], total: 0 },
      "POST /api/users": async (request) => {
        createdPayload = await request.json()
        return jsonResponse({ id: "u-new", email: "alice@example.com" }, 201)
      },
    })

    const user = userEvent.setup()
    renderApp("/admin/users")

    await user.click(await screen.findByRole("button", { name: /create user/i }))
    await user.type(screen.getByLabelText(/^email$/i), "alice@example.com")
    await user.type(screen.getByLabelText(/username/i), "alice")
    await user.type(screen.getByLabelText(/^password$/i), "short")
    await user.click(screen.getByRole("button", { name: /create account/i }))
    expect(await screen.findByRole("alert")).toHaveTextContent(/12 and 128 characters/i)

    await user.clear(screen.getByLabelText(/^password$/i))
    await user.type(screen.getByLabelText(/^password$/i), "StrongAdminPass!123")
    await user.click(screen.getByRole("button", { name: /create account/i }))
    expect(await screen.findByRole("alert")).toHaveTextContent(/email local-part/i)

    await user.clear(screen.getByLabelText(/username/i))
    await user.type(screen.getByLabelText(/username/i), "alice_eng")
    await user.click(screen.getByRole("button", { name: /create account/i }))

    await waitFor(() => expect(createdPayload?.email).toBe("alice@example.com"))
    expect(createdPayload?.username).toBe("alice_eng")
  })

  it("edits user details, revokes role, shows actor and target audit trails, and disables self-delete", async () => {
    let updatedBody: Record<string, unknown> = {}
    let revokedRoleSlug = ""
    mockApi({
      "GET /api/me": buildUser({ id: "user-1", email: "admin@example.com", isSuperuser: true }),
      "GET /api/teams": { items: [], total: 0 },
      "GET /api/admin/users/user-1": {
        id: "user-1",
        email: "admin@example.com",
        name: "Admin One",
        username: "admin1",
        phone: null,
        isActive: true,
        isSuperuser: true,
        isVerified: true,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        roles: [{ roleId: "r-1", roleName: "Analyst", roleSlug: "analyst", assignedAt: "2026-01-01T00:00:00Z" }],
      },
      "GET /api/roles": {
        items: [
          { id: "r-1", name: "Analyst", slug: "analyst", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" },
          { id: "r-2", name: "Auditor", slug: "auditor", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" },
        ],
        total: 2,
      },
      "GET /api/admin/audit/user/user-1": { items: [{ id: "a-1", action: "user.login", createdAt: "2026-11-24T12:00:00Z" }], total: 1 },
      "GET /api/admin/audit/target/user/user-1": { items: [{ id: "t-1", action: "role.assigned", actorEmail: "root@example.com", createdAt: "2026-11-24T12:01:00Z" }], total: 1 },
      "PATCH /api/admin/users/user-1": async (request) => {
        updatedBody = await request.json()
        return jsonResponse({ id: "user-1", email: "admin@example.com", ...updatedBody })
      },
      "POST /api/roles/analyst/revoke": () => {
        revokedRoleSlug = "analyst"
        return jsonResponse({ message: "Revoked" })
      },
    })

    const user = userEvent.setup()
    renderApp("/admin/users/user-1")

    expect(await screen.findByText("user.login")).toBeInTheDocument()
    expect(screen.getByText("role.assigned")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /delete user/i })).toBeDisabled()

    const nameInput = screen.getByLabelText(/^name$/i)
    await user.clear(nameInput)
    await user.type(nameInput, "Admin Updated")
    await user.click(screen.getByRole("button", { name: /save details/i }))
    await waitFor(() => expect(updatedBody.name).toBe("Admin Updated"))

    await user.click(screen.getByRole("button", { name: /revoke analyst/i }))
    await waitFor(() => expect(revokedRoleSlug).toBe("analyst"))
  })
})
