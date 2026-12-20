import { screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { mockApi, renderApp, setUpApiClient, tearDownApp } from "../support/app"

describe("PublicLayout", () => {
  beforeEach(setUpApiClient)
  afterEach(tearDownApp)

  it("renders exactly one main landmark and skip link on /landing", async () => {
    mockApi({})
    renderApp("/landing")

    expect(await screen.findByRole("heading", { name: /litestar fullstack/i })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /skip to content/i })).toHaveAttribute("href", "#main-content")

    const mains = document.querySelectorAll("main")
    expect(mains).toHaveLength(1)
    expect(mains[0]).toHaveAttribute("id", "main-content")
  })

  it("renders Icons.LogoBrand in header and footer on content pages", async () => {
    mockApi({})
    renderApp("/privacy")

    expect(await screen.findByRole("link", { name: /skip to content/i })).toHaveAttribute("href", "#main-content")
    const headerSvgs = document.querySelectorAll("header svg")
    const footerSvgs = document.querySelectorAll("footer svg")
    expect(headerSvgs.length).toBeGreaterThanOrEqual(1)
    expect(footerSvgs.length).toBeGreaterThanOrEqual(1)
  })
})
