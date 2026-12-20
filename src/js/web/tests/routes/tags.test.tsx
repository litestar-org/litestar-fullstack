import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { buildUser, jsonResponse, mockApi, renderApp, setUpApiClient, tearDownApp } from "../support/app"

describe("TagsCatalogPage", () => {
  beforeEach(setUpApiClient)
  afterEach(tearDownApp)

  it("lists tags, creates a new tag, and links chips to /teams?tag=<slug>", async () => {
    const tags = [{ id: "tag-1", name: "Backend", slug: "backend" }]
    mockApi({
      "GET /api/me": buildUser(),
      "GET /api/teams": { items: [], total: 0 },
      "GET /api/tags": () => jsonResponse({ items: tags, total: tags.length, limit: 24, offset: 0 }),
      "POST /api/tags": async (request) => {
        const body = (await request.json()) as { name: string }
        const created = { id: "tag-2", name: body.name, slug: body.name.toLowerCase() }
        tags.push(created)
        return jsonResponse(created, 201)
      },
    })

    const user = userEvent.setup()
    renderApp("/tags")

    const backendLink = await screen.findByRole("link", { name: /#backend/i })
    expect(backendLink).toHaveAttribute("href", "/teams?tag=backend")

    await user.type(screen.getByLabelText(/tag name/i), "Frontend")
    await user.click(screen.getByRole("button", { name: /create tag/i }))

    await waitFor(() => {
      expect(screen.getByRole("link", { name: /#frontend/i })).toHaveAttribute("href", "/teams?tag=frontend")
    })
  })
})
