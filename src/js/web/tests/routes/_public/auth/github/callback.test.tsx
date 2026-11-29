import { screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { mockApi, renderApp, setUpApiClient, tearDownApp } from "../../../../support/app"

describe("GitHub callback page", () => {
  beforeEach(setUpApiClient)
  afterEach(() => {
    vi.unstubAllGlobals()
    tearDownApp()
  })

  it("restarts GitHub sign-in when the user chooses to try again", async () => {
    const assign = vi.fn()
    vi.stubGlobal("location", { ...window.location, assign })
    mockApi({})

    renderApp("/auth/github/callback?error=access_denied")
    expect(await screen.findByText("You denied access to your GitHub account")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Try Again" }))

    expect(assign).toHaveBeenCalledWith(`/api/auth/oauth/github/login?return_to=${encodeURIComponent("/auth/github/callback")}`)
  })

  it.each([
    ["account_conflict", "This GitHub account is already linked to another user."],
    ["invalid_callback", "This sign-in attempt expired or was already used. Please try again."],
    ["unavailable", "Sign-in is temporarily unavailable. Please try again in a moment."],
  ])("explains the %s callback error", async (error, message) => {
    mockApi({})

    renderApp(`/auth/github/callback?error=${error}`)

    expect(await screen.findByText(message)).toBeInTheDocument()
  })

  it("shows a generic message instead of an unrecognized error code", async () => {
    mockApi({})

    renderApp(`/auth/github/callback?error=${encodeURIComponent("Injected text")}`)

    expect(await screen.findByText("GitHub sign-in failed. Please try again.")).toBeInTheDocument()
    expect(screen.queryByText("Injected text", { exact: false })).not.toBeInTheDocument()
  })
})
