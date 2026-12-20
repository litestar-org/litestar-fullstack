import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { buildUser, jsonResponse, mockApi, renderApp, setUpApiClient, tearDownApp } from "../support/app"

describe("Admin Roles and Tags CRUD", () => {
  beforeEach(setUpApiClient)
  afterEach(tearDownApp)

  it("protects application-access and superuser roles and allows CRUD on custom roles", async () => {
    const roles = [
      { id: "r-app", name: "Application Access", slug: "application-access", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" },
      { id: "r-su", name: "Superuser", slug: "superuser", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" },
      { id: "r-custom", name: "Analyst", slug: "analyst", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" },
    ]
    let deletedId = ""

    mockApi({
      "GET /api/me": buildUser({ isSuperuser: true }),
      "GET /api/teams": { items: [], total: 0 },
      "GET /api/roles": () => jsonResponse({ items: roles, total: roles.length }),
      "POST /api/roles": async (request) => {
        const body = (await request.json()) as { name: string }
        const created = { id: "r-new", name: body.name, slug: "auditor", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" }
        roles.push(created)
        return jsonResponse(created, 201)
      },
      "DELETE /api/roles/r-custom": () => {
        deletedId = "r-custom"
        const idx = roles.findIndex((role) => role.id === "r-custom")
        if (idx >= 0) roles.splice(idx, 1)
        return new Response(null, { status: 204 })
      },
    })

    const user = userEvent.setup()
    renderApp("/admin/roles")

    expect(await screen.findByText("Application Access")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Edit Application Access" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Delete Application Access" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Edit Superuser" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Delete Superuser" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Delete Analyst" })).toBeEnabled()

    await user.type(screen.getByLabelText(/role name/i), "Auditor")
    await user.click(screen.getByRole("button", { name: /create role/i }))
    expect(await screen.findByText("Auditor")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Delete Analyst" }))
    await user.click(await screen.findByRole("button", { name: /confirm delete/i }))
    await waitFor(() => expect(deletedId).toBe("r-custom"))
  })

  it("creates, edits, and deletes tags with confirmation in /admin/tags", async () => {
    const tags = [{ id: "t-1", name: "Backend", slug: "backend" }]
    let deletedTagId = ""

    mockApi({
      "GET /api/me": buildUser({ isSuperuser: true }),
      "GET /api/teams": { items: [], total: 0 },
      "GET /api/tags": () => jsonResponse({ items: tags, total: tags.length }),
      "PATCH /api/tags/t-1": async (request) => {
        const body = (await request.json()) as { name: string }
        tags[0] = { ...tags[0], name: body.name }
        return jsonResponse(tags[0])
      },
      "DELETE /api/tags/t-1": () => {
        deletedTagId = "t-1"
        tags.length = 0
        return new Response(null, { status: 204 })
      },
    })

    const user = userEvent.setup()
    renderApp("/admin/tags")

    expect(await screen.findByText("Backend")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Edit Backend" }))
    const editInput = await screen.findByDisplayValue("Backend")
    await user.clear(editInput)
    await user.type(editInput, "Platform")
    await user.click(screen.getByRole("button", { name: /save tag/i }))
    expect(await screen.findByText("Platform")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Delete Platform" }))
    await user.click(await screen.findByRole("button", { name: /confirm delete/i }))
    await waitFor(() => expect(deletedTagId).toBe("t-1"))
  })
})
