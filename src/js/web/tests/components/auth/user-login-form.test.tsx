import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { jsonResponse, mockApi, renderApp, setUpApiClient, tearDownApp } from "../../support/app"

describe("UserLoginForm", () => {
  beforeEach(setUpApiClient)
  afterEach(tearDownApp)

  it("submits an email typed with capitals and surrounding spaces trimmed and lower-cased", async () => {
    let submitted: { identifier?: string } = {}
    const api = mockApi({
      "POST /api/access/login": async (request) => {
        submitted = await request.json()
        return jsonResponse({ status: 401, title: "Unauthorized", detail: "Invalid email or password." }, 401)
      },
    })

    renderApp("/login")
    await userEvent.type(await screen.findByPlaceholderText("name@example.com"), "  Member@Example.COM  ")
    await userEvent.type(screen.getByPlaceholderText("Enter your password"), "correct horse battery")
    await userEvent.click(screen.getByRole("button", { name: "Sign In" }))

    await waitFor(() => expect(api.requestCount("POST /api/access/login")).toBe(1))
    expect(submitted.identifier).toBe("member@example.com")
  })

  it("sets webauthn autocomplete, preserves label-to-input association with password toggle, and supports resend verification", async () => {
    let resendPayload: { identifier?: string } = {}
    const api = mockApi({
      "POST /api/access/verification": async (request) => {
        resendPayload = await request.json()
        return jsonResponse({ detail: "Verification email sent." })
      },
    })

    const user = userEvent.setup()
    renderApp("/login")

    const emailInput = await screen.findByLabelText(/^email$/i)
    expect(emailInput).toHaveAttribute("autocomplete", "username webauthn")

    const passwordInput = screen.getByLabelText(/^password$/i)
    expect(passwordInput.tagName).toBe("INPUT")
    expect(passwordInput).toHaveAttribute("type", "password")

    const toggleButton = screen.getByRole("button", { name: /show password/i })
    expect(toggleButton).toHaveAttribute("aria-pressed", "false")
    await user.click(toggleButton)
    expect(passwordInput).toHaveAttribute("type", "text")
    expect(screen.getByRole("button", { name: /hide password/i })).toHaveAttribute("aria-pressed", "true")

    await user.click(screen.getByRole("button", { name: /resend verification email/i }))
    await user.type(screen.getByLabelText(/account email/i), "Unverified@Example.COM")
    await user.click(screen.getByRole("button", { name: /^send$/i }))

    await waitFor(() => expect(api.requestCount("POST /api/access/verification")).toBe(1))
    expect(resendPayload.identifier).toBe("unverified@example.com")
  })
})
