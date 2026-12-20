import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { useAuthStore } from "@/lib/auth"
import { buildUser, jsonResponse, mockApi, renderApp, setUpApiClient, tearDownApp } from "../support/app"

describe("MfaChallengePage", () => {
  beforeEach(setUpApiClient)
  afterEach(tearDownApp)

  it("shows an immediate expired-session banner with back-to-login link when no challenge is active", async () => {
    mockApi({})
    renderApp("/mfa-challenge")

    expect(await screen.findByRole("heading", { name: /verification session expired/i })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /back to login/i })).toHaveAttribute("href", "/login?redirect=%2Fhome")
  })

  it("submits TOTP code on Enter key via accessible form", async () => {
    let submitted: Record<string, unknown> = {}
    mockApi({
      "POST /api/access/login/mfa": async (request) => {
        submitted = await request.json()
        return jsonResponse({ id: "u-1", email: "member@example.com" })
      },
      "GET /api/me": buildUser(),
      "GET /api/teams": { items: [], total: 0, limit: 20, offset: 0 },
    })
    useAuthStore.setState({
      mfaChallenge: {
        accountId: "u-1",
        challenge: "chal-1",
        methods: ["totp", "recovery-code"],
        totpMethodIds: ["totp-1"],
      },
    })

    const user = userEvent.setup()
    const { router } = renderApp("/mfa-challenge")

    const totpInput = await screen.findByLabelText(/authenticator code/i)
    await user.type(totpInput, "123456{Enter}")

    await waitFor(() => expect(router.state.location.pathname).toBe("/home"))
    expect(submitted).toEqual({
      accountId: "u-1",
      challenge: "chal-1",
      method: "totp",
      methodId: "totp-1",
      code: "123456",
    })
  })

  it("submits recovery code on Enter key", async () => {
    let submitted: Record<string, unknown> = {}
    mockApi({
      "POST /api/access/login/mfa": async (request) => {
        submitted = await request.json()
        return jsonResponse({ id: "u-1", email: "member@example.com" })
      },
      "GET /api/me": buildUser(),
      "GET /api/teams": { items: [], total: 0, limit: 20, offset: 0 },
    })
    useAuthStore.setState({
      mfaChallenge: {
        accountId: "u-1",
        challenge: "chal-1",
        methods: ["totp", "recovery-code"],
        totpMethodIds: ["totp-1"],
      },
    })

    const user = userEvent.setup()
    const { router } = renderApp("/mfa-challenge")

    await user.click(await screen.findByRole("tab", { name: /recovery code/i }))
    const recoveryInput = await screen.findByRole("textbox", { name: /recovery code/i })
    await user.type(recoveryInput, "abcd-efgh{Enter}")

    await waitFor(() => expect(router.state.location.pathname).toBe("/home"))
    expect(submitted).toEqual({
      accountId: "u-1",
      challenge: "chal-1",
      method: "recovery-code",
      code: "ABCD-EFGH",
    })
  })
})
