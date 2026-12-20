import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { useAuthStore } from "@/lib/auth"
import { buildUser, jsonResponse, mockApi, renderApp, setUpApiClient, tearDownApp } from "../support/app"

describe("ProfilePage", () => {
  beforeEach(setUpApiClient)
  afterEach(tearDownApp)

  it("updates profile details via PATCH /api/me and syncs auth store", async () => {
    let submitted: Record<string, unknown> = {}
    const user = buildUser({ name: "Original Name", username: "orig", phone: null })
    mockApi({
      "GET /api/me": user,
      "GET /api/teams": { items: [], total: 0, limit: 20, offset: 0 },
      "GET /api/config/auth": { avatarUploadEnabled: false },
      "PATCH /api/me": async (request) => {
        submitted = await request.json()
        return jsonResponse({ ...user, ...submitted })
      },
    })

    const actor = userEvent.setup()
    renderApp("/profile")

    const nameInput = await screen.findByLabelText(/^name$/i)
    await actor.clear(nameInput)
    await actor.type(nameInput, "Updated Name")
    await actor.click(screen.getByRole("button", { name: /save profile/i }))

    await waitFor(() => expect(useAuthStore.getState().user?.name).toBe("Updated Name"))
    expect(submitted.name).toBe("Updated Name")
  })

  it("changes password via PATCH /api/me/password, clears session, and redirects to /login", async () => {
    let submitted: Record<string, unknown> = {}
    const user = buildUser({ hasPassword: true })
    mockApi({
      "GET /api/me": user,
      "GET /api/teams": { items: [], total: 0, limit: 20, offset: 0 },
      "GET /api/config/auth": { avatarUploadEnabled: false },
      "PATCH /api/me/password": async (request) => {
        submitted = await request.json()
        return new Response(null, { status: 204 })
      },
    })

    const actor = userEvent.setup()
    const { router } = renderApp("/profile")

    await actor.type(await screen.findByLabelText(/^current password$/i), "OldPassword!123")
    await actor.type(screen.getByLabelText(/^new password$/i), "BrandNewPassword!456")
    await actor.type(screen.getByLabelText(/^confirm new password$/i), "BrandNewPassword!456")
    await actor.click(screen.getByRole("button", { name: /update password/i }))

    await waitFor(() => expect(router.state.location.pathname).toBe("/login"))
    expect(submitted).toEqual({
      currentPassword: "OldPassword!123",
      newPassword: "BrandNewPassword!456",
    })
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(useAuthStore.getState().user).toBeNull()
  })

  it("deletes the account via DELETE /api/me, clears session, and redirects to /landing", async () => {
    const user = buildUser({ hasPassword: true })
    const api = mockApi({
      "GET /api/me": user,
      "GET /api/teams": { items: [], total: 0, limit: 20, offset: 0 },
      "GET /api/config/auth": { avatarUploadEnabled: false },
      "DELETE /api/me": () => new Response(null, { status: 204 }),
    })

    const actor = userEvent.setup()
    const { router } = renderApp("/profile")

    await actor.click(await screen.findByRole("button", { name: /delete account/i }))
    await actor.type(screen.getByLabelText(/confirmation/i), "DELETE")
    await actor.click(screen.getByRole("button", { name: /permanently delete account/i }))

    await waitFor(() => expect(router.state.location.pathname).toBe("/landing"))
    expect(api.requestCount("DELETE /api/me")).toBe(1)
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
  })

  it("renders OAuth-only notice instead of password form when user has no local password", async () => {
    mockApi({
      "GET /api/me": buildUser({ hasPassword: false }),
      "GET /api/teams": { items: [], total: 0, limit: 20, offset: 0 },
      "GET /api/config/auth": { avatarUploadEnabled: false },
    })

    renderApp("/profile")

    expect(await screen.findByText(/does not have a local password configured/i)).toBeInTheDocument()
    expect(screen.queryByLabelText(/^current password$/i)).not.toBeInTheDocument()
  })
})
