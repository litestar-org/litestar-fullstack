import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { listTagsQueryKey } from "@/lib/generated/api/@tanstack/react-query.gen"
import { buildTeam, buildUser, jsonResponse, mockApi, renderApp, setUpApiClient, tearDownApp } from "../../support/app"

describe("CreateTeamForm", () => {
  beforeEach(setUpApiClient)
  afterEach(tearDownApp)

  it("suggests tags from the shared tag cache and lists the new team after creating it", async () => {
    const teams = [buildTeam({ id: "team-1", name: "Engineering" })]
    mockApi({
      "GET /api/me": buildUser(),
      "GET /api/teams": () => jsonResponse({ items: teams, total: teams.length }),
      "GET /api/tags": { items: [{ id: "tag-1", name: "platform", slug: "platform" }], total: 1 },
      "POST /api/teams": () => {
        const created = buildTeam({ id: "team-2", name: "Design", slug: "design" })
        teams.push(created)
        return jsonResponse(created, 201)
      },
    })

    const { router, queryClient } = renderApp("/teams/new")

    await userEvent.type(await screen.findByPlaceholderText("Engineering"), "Design")
    await userEvent.type(screen.getByPlaceholderText("Type a tag and press Enter..."), "plat")
    expect(await screen.findByRole("button", { name: /platform/ })).toBeInTheDocument()
    expect(queryClient.getQueryData(listTagsQueryKey())).toMatchObject({ items: [{ name: "platform" }] })

    await userEvent.click(screen.getByRole("button", { name: "Create Team" }))

    await waitFor(() => expect(router.state.location.pathname).toBe("/teams"))
    expect(await screen.findByText("Showing 2 of 2 teams")).toBeInTheDocument()
  })

  it("selects a clicked tag suggestion without onBlur adding the partial typed prefix", async () => {
    let submitted: { tags?: string[] } = {}
    mockApi({
      "GET /api/me": buildUser(),
      "GET /api/teams": { items: [], total: 0 },
      "GET /api/tags": { items: [{ id: "tag-1", name: "platform", slug: "platform" }], total: 1 },
      "POST /api/teams": async (request) => {
        submitted = await request.json()
        return jsonResponse(buildTeam({ id: "team-2", name: "Infra", slug: "infra" }), 201)
      },
    })

    const user = userEvent.setup()
    const { router } = renderApp("/teams/new")

    await user.type(await screen.findByPlaceholderText("Engineering"), "Infra")
    await user.type(screen.getByPlaceholderText("Type a tag and press Enter..."), "plat")
    await user.click(await screen.findByRole("button", { name: /platform/i }))

    expect(screen.queryByRole("button", { name: /remove plat$/i })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: /remove platform/i })).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Create Team" }))
    await waitFor(() => expect(router.state.location.pathname).toBe("/teams"))
    expect(submitted.tags).toEqual(["platform"])
  })
})
