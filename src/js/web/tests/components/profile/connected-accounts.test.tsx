import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ConnectedAccounts } from "@/components/profile/connected-accounts"
import { useAuthStore } from "@/lib/auth"
import { buildUser, createQueryWrapper, jsonResponse, setUpApiClient, tearDownApp } from "../../support/app"

describe("ConnectedAccounts", () => {
  const originalLocation = window.location

  beforeEach(() => {
    setUpApiClient()
  })

  afterEach(() => {
    Object.defineProperty(window, "location", {
      value: originalLocation,
      writable: true,
      configurable: true,
    })
    tearDownApp()
  })

  it("starts step-up GitHub linking via POST /api/auth/oauth/github/link and redirects to the returned authorization URL", async () => {
    const assignMock = vi.fn()
    Object.defineProperty(window, "location", {
      value: { ...originalLocation, assign: assignMock },
      writable: true,
      configurable: true,
    })

    useAuthStore.setState({
      user: buildUser({ hasPassword: true, oauthAccounts: [] }),
      isAuthenticated: true,
    })

    let linkBody: Record<string, unknown> = {}
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init)
      const pathname = new URL(request.url).pathname
      if (pathname === "/api/config/auth") {
        return jsonResponse({ githubEnabled: true, passkeysEnabled: true, mfaEnabled: true })
      }
      if (pathname === "/api/access/step-up/oauth-link" && request.method === "POST") {
        return jsonResponse({ grant: "grant-oauth-link", purpose: "oauth-link", expiresAt: "2099-01-01T00:00:00Z" })
      }
      if (pathname === "/api/auth/oauth/github/link" && request.method === "POST") {
        linkBody = await request.json()
        return jsonResponse({ authorizationUrl: "https://github.com/login/oauth/authorize?state=abc" })
      }
      return jsonResponse({ detail: "Not found" }, 404)
    })

    const user = userEvent.setup()
    render(<ConnectedAccounts />, { wrapper: createQueryWrapper() })

    await user.click(await screen.findByRole("button", { name: /link github account/i }))
    await user.type(screen.getByLabelText(/current password/i), "StrongPassword!123")
    await user.click(screen.getByRole("button", { name: /continue to github/i }))

    await waitFor(() => {
      expect(assignMock).toHaveBeenCalledWith("https://github.com/login/oauth/authorize?state=abc")
    })
    expect(linkBody).toEqual({
      stepUpGrant: "grant-oauth-link",
      returnTo: "/settings/security",
    })
  })

  it("guards GitHub linking with a clear notice when the user has no local password", async () => {
    useAuthStore.setState({
      user: buildUser({ hasPassword: false, oauthAccounts: [] }),
      isAuthenticated: true,
    })
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init)
      if (new URL(request.url).pathname === "/api/config/auth") {
        return jsonResponse({ githubEnabled: true })
      }
      return jsonResponse({ detail: "Not found" }, 404)
    })

    render(<ConnectedAccounts />, { wrapper: createQueryWrapper() })

    expect(await screen.findByText(/only available for accounts with a local password/i)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /link github account/i })).not.toBeInTheDocument()
  })
})
