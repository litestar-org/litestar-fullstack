import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { buildTeam, buildUser, jsonResponse, mockApi, renderApp, setUpApiClient, tearDownApp } from "../support/app"

describe("TeamDetail complete lifecycle", () => {
  beforeEach(setUpApiClient)
  afterEach(tearDownApp)

  it("supports team settings edit, report queueing, owner-disabled role select, confirmed member/invitation removal, and confirmed team delete", async () => {
    const ownerUser = buildUser({ id: "user-1", email: "owner@example.com" })
    let team = buildTeam({
      id: "team-1",
      name: "Engineering",
      slug: "engineering",
      description: "Core eng",
      isActive: true,
      tags: [{ id: "t-1", name: "backend", slug: "backend" }],
      members: [
        { id: "m-1", userId: "user-1", email: "owner@example.com", name: "Owner", role: "ADMIN", isOwner: true },
        { id: "m-2", userId: "user-2", email: "dev@example.com", name: "Dev", role: "MEMBER", isOwner: false },
      ],
    })
    let invitations = [{ id: "inv-1", email: "pending@example.com", role: "MEMBER", isAccepted: false, teamId: "team-1" }]
    let updateBody: Record<string, unknown> = {}
    let reportCount = 0
    let removedMember = false
    let cancelledInvite = false
    let deletedTeam = false

    mockApi({
      "GET /api/me": ownerUser,
      "GET /api/teams": () => jsonResponse({ items: deletedTeam ? [] : [team], total: deletedTeam ? 0 : 1 }),
      "GET /api/teams/team-1": () => jsonResponse(team),
      "GET /api/teams/team-1/invitations": () => jsonResponse({ items: invitations, total: invitations.length }),
      "POST /api/queues/reports/team-summary/team-1": () => {
        reportCount += 1
        return jsonResponse({ taskId: "report-1", taskName: "team.summary_report", queue: "default", status: "pending" }, 201)
      },
      "DELETE /api/teams/team-1/members": () => {
        removedMember = true
        team = { ...team, members: team.members?.filter((m) => m.email !== "dev@example.com") }
        return jsonResponse(team)
      },
      "DELETE /api/teams/team-1/invitations/inv-1": () => {
        cancelledInvite = true
        invitations = []
        return new Response(null, { status: 204 })
      },
      "PATCH /api/teams/team-1": async (request) => {
        updateBody = await request.json()
        team = { ...team, name: String(updateBody.name ?? team.name) }
        return jsonResponse(team)
      },
      "DELETE /api/teams/team-1": () => {
        deletedTeam = true
        return new Response(null, { status: 204 })
      },
    })

    const user = userEvent.setup()
    const { router } = renderApp("/teams/team-1")

    expect(await screen.findByText("Dev")).toBeInTheDocument()

    // Owner role select must be disabled
    expect(screen.getByRole("combobox", { name: /role for owner@example.com/i })).toBeDisabled()
    expect(screen.getByRole("combobox", { name: /role for dev@example.com/i })).toBeEnabled()

    // Enqueue summary report
    await user.click(screen.getByRole("button", { name: /run team summary report/i }))
    await waitFor(() => expect(reportCount).toBe(1))

    // Confirmed member removal
    await user.click(screen.getByRole("button", { name: /^remove$/i }))
    expect(removedMember).toBe(false)
    await user.click(await screen.findByRole("button", { name: /confirm remove/i }))
    await waitFor(() => expect(removedMember).toBe(true))

    // Confirmed invitation cancellation
    await user.click(screen.getByRole("button", { name: /cancel invitation for pending@example.com/i }))
    expect(cancelledInvite).toBe(false)
    await user.click(await screen.findByRole("button", { name: /confirm cancel/i }))
    await waitFor(() => expect(cancelledInvite).toBe(true))

    // Settings tab: edit & delete team
    await user.click(screen.getByRole("tab", { name: /settings/i }))
    const nameInput = await screen.findByLabelText(/team name/i)
    await user.clear(nameInput)
    await user.type(nameInput, "Platform Eng")
    await user.click(screen.getByRole("button", { name: /save team settings/i }))
    await waitFor(() => expect(updateBody.name).toBe("Platform Eng"))

    await user.click(screen.getByRole("button", { name: /^delete team$/i }))
    await user.click(await screen.findByRole("button", { name: /confirm delete team/i }))
    await waitFor(() => expect(router.state.location.pathname).toBe("/teams"))
    expect(deletedTeam).toBe(true)
  })
})
