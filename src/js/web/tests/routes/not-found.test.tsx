import { screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { mockApi, renderApp, setUpApiClient, tearDownApp } from "../support/app"

describe("NotFoundPage", () => {
  beforeEach(setUpApiClient)
  afterEach(tearDownApp)

  it("renders a 404 heading and navigation links instead of redirecting away", async () => {
    mockApi({})
    const { router } = renderApp("/this-route-does-not-exist")

    expect(await screen.findByRole("heading", { name: /page not found/i })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/this-route-does-not-exist")
    expect(screen.getByRole("link", { name: /go home/i })).toHaveAttribute("href", "/landing")
    expect(screen.getByRole("button", { name: /go back/i })).toBeInTheDocument()
  })
})
