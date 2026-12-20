import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { buildTeam, buildUser, jsonResponse, mockApi, renderApp, setUpApiClient, tearDownApp } from "../support/app"

class FakeWebSocket extends EventTarget {
  static instances: FakeWebSocket[] = []
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3

  readonly url: string
  readyState = FakeWebSocket.CONNECTING
  closed = false

  constructor(url: string | URL) {
    super()
    this.url = String(url)
    FakeWebSocket.instances.push(this)
  }

  emitOpen() {
    this.readyState = FakeWebSocket.OPEN
    this.dispatchEvent(new Event("open"))
  }

  emitMessage(payload: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(payload) }))
  }

  emitClose(code = 1000) {
    this.readyState = FakeWebSocket.CLOSED
    const event = new Event("close")
    Object.defineProperty(event, "code", { value: code })
    this.dispatchEvent(event)
  }

  send = vi.fn()

  close() {
    this.closed = true
    this.readyState = FakeWebSocket.CLOSED
  }
}

describe("TasksPage", () => {
  const originalWebSocket = globalThis.WebSocket

  beforeEach(() => {
    setUpApiClient()
    FakeWebSocket.instances = []
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket
  })

  afterEach(() => {
    globalThis.WebSocket = originalWebSocket
    FakeWebSocket.instances = []
    tearDownApp()
  })

  it("lists user tasks, opens task-scoped stream only for active tasks, enqueues team report, and stops reconnecting on 4003", async () => {
    const team = buildTeam({ id: "team-1", name: "Core Platform" })
    const tasks = [
      {
        taskId: "task-done",
        taskName: "team.summary_report",
        queue: "default",
        status: "completed",
        createdAt: "2026-11-24T10:00:00Z",
        completedAt: "2026-11-24T10:00:05Z",
      },
      {
        taskId: "task-active",
        taskName: "team.summary_report",
        queue: "default",
        status: "running",
        createdAt: "2026-11-24T10:01:00Z",
      },
    ]

    mockApi({
      "GET /api/me": buildUser(),
      "GET /api/teams": { items: [team], total: 1, limit: 50, offset: 0 },
      "GET /api/queues/tasks": () => jsonResponse({ items: tasks, total: tasks.length, limit: 20, offset: 0 }),
      "POST /api/queues/reports/team-summary/team-1": () => {
        const queued = {
          taskId: "task-new",
          taskName: "team.summary_report",
          queue: "default",
          status: "pending",
          createdAt: "2026-11-24T10:02:00Z",
        }
        tasks.unshift(queued)
        return jsonResponse(queued, 201)
      },
    })

    const user = userEvent.setup()
    renderApp("/tasks")

    expect(await screen.findByText("task-active")).toBeInTheDocument()
    expect(screen.getByText("task-done")).toBeInTheDocument()

    await waitFor(() => {
      expect(FakeWebSocket.instances.map((ws) => new URL(ws.url).pathname)).toEqual(["/api/queues/events/tasks/task-active"])
    })

    const activeSocket = FakeWebSocket.instances[0]
    act(() => {
      activeSocket.emitOpen()
      activeSocket.emitMessage({
        type: "task.progress",
        scope: "task",
        taskId: "task-active",
        taskName: "team.summary_report",
        queue: "default",
        progressCurrent: 2,
        progressTotal: 5,
        message: "Aggregating members",
      })
    })
    expect(await screen.findByText("Progress: 2 / 5")).toBeInTheDocument()

    act(() => {
      activeSocket.emitClose(4003)
    })
    expect(await screen.findByText(/live task stream authorization failed/i)).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: /run team summary report/i }))
    expect(await screen.findByText("task-new")).toBeInTheDocument()
    await waitFor(() => {
      const paths = FakeWebSocket.instances.map((ws) => new URL(ws.url).pathname)
      expect(paths).toContain("/api/queues/events/tasks/task-new")
    })
  })
})
