import { Blob as NodeBlob, File as NodeFile } from "node:buffer"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AvatarSection } from "@/components/profile/avatar-section"
import { configureApiClient, resetApiClientForTest } from "@/lib/api-client"
import { useAuthStore } from "@/lib/auth"
import type { User } from "@/lib/generated/api"
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from "@/lib/generated/routes"

/** The FormData class of the runtime's fetch, which jsdom's global FormData replaces. */
const RuntimeFormData = (await new Response("", { headers: { "Content-Type": "application/x-www-form-urlencoded" } }).formData()).constructor as typeof FormData

const AVATAR_URL = "/api/me/avatar?v=0123456789abcdef0123456789abcdef"

function buildUser(overrides: Partial<User> = {}): User {
  return { id: "user-1", email: "ada@example.com", name: "Ada Lovelace", hasPassword: true, isActive: true, isVerified: true, isSuperuser: false, avatarUrl: null, ...overrides }
}

function imageFile(name: string, type: string, bytes: Uint8Array | string = new Uint8Array([0x89, 0x50, 0x4e, 0x47])): File {
  return new File([bytes], name, { type })
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}

function renderSection() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  return render(<AvatarSection />, { wrapper })
}

interface RecordedRequest {
  method: string
  pathname: string
  csrfToken: string | null
  file: File | null
}

function mockAvatarApi({ uploadsEnabled = true, uploadStatus = 201 }: { uploadsEnabled?: boolean; uploadStatus?: number } = {}) {
  const requests: RecordedRequest[] = []
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init)
    const { pathname } = new URL(request.url)
    let file: File | null = null
    if (request.method === "POST") {
      const entry = (await request.formData()).get("file")
      file = entry instanceof File ? entry : null
    }
    requests.push({ method: request.method, pathname, csrfToken: request.headers.get(CSRF_HEADER_NAME), file })

    if (pathname === "/api/config/auth") {
      return jsonResponse({ avatarUploadsEnabled: uploadsEnabled })
    }
    if (pathname === "/api/me/avatar" && request.method === "POST") {
      return uploadStatus === 201
        ? jsonResponse(buildUser({ avatarUrl: AVATAR_URL }), 201)
        : jsonResponse({ detail: "Avatar images must be JPEG, PNG, GIF, or WebP files." }, uploadStatus)
    }
    if (pathname === "/api/me/avatar" && request.method === "DELETE") {
      return new Response(null, { status: 204 })
    }
    return jsonResponse({ detail: "Not found" }, 404)
  }) as typeof fetch
  return requests
}

describe("AvatarSection", () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    resetApiClientForTest()
    configureApiClient({ baseUrl: "http://localhost" })
    document.cookie = `${CSRF_COOKIE_NAME}=test-csrf-token; path=/`
    // Multipart bodies go through the runtime's fetch, which only accepts its own FormData, Blob, and File.
    vi.stubGlobal("Blob", NodeBlob)
    vi.stubGlobal("File", NodeFile)
    vi.stubGlobal("FormData", RuntimeFormData)
    URL.createObjectURL = vi.fn(() => "blob:avatar-preview")
    URL.revokeObjectURL = vi.fn()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    resetApiClientForTest()
    useAuthStore.getState().clearSession()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it("explains that pictures are unavailable and offers no upload when storage is not configured", async () => {
    mockAvatarApi({ uploadsEnabled: false })
    useAuthStore.setState({ user: buildUser() })

    renderSection()

    expect(await screen.findByText(/file storage is not configured/i)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /upload picture/i })).not.toBeInTheDocument()
    expect(screen.getByText("AL")).toBeInTheDocument()
  })

  it("previews the chosen image and uploads it with the CSRF token on save", async () => {
    const requests = mockAvatarApi()
    useAuthStore.setState({ user: buildUser() })
    const user = userEvent.setup()
    renderSection()

    await user.click(await screen.findByRole("button", { name: /upload picture/i }))
    const picture = imageFile("me.png", "image/png")
    await user.upload(screen.getByLabelText(/profile picture file/i), picture)

    expect(URL.createObjectURL).toHaveBeenCalledWith(picture)
    expect(screen.getByRole("button", { name: /cancel/i })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /save picture/i }))

    await waitFor(() => expect(useAuthStore.getState().user?.avatarUrl).toBe(AVATAR_URL))
    const upload = requests.find((request) => request.method === "POST")
    expect(upload?.pathname).toBe("/api/me/avatar")
    expect(upload?.csrfToken).toBe("test-csrf-token")
    expect(upload?.file?.name).toBe("me.png")
    expect(await screen.findByRole("button", { name: /change picture/i })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /remove/i })).toBeInTheDocument()
  })

  it("rejects an unsupported file before uploading anything", async () => {
    const requests = mockAvatarApi()
    useAuthStore.setState({ user: buildUser() })
    const errorToast = vi.spyOn(toast, "error")
    const user = userEvent.setup({ applyAccept: false })
    renderSection()

    await screen.findByRole("button", { name: /upload picture/i })
    await user.upload(screen.getByLabelText(/profile picture file/i), imageFile("me.svg", "image/svg+xml", "<svg/>"))

    expect(errorToast).toHaveBeenCalledWith("Choose a JPEG, PNG, GIF, or WebP image.")
    expect(screen.queryByRole("button", { name: /save picture/i })).not.toBeInTheDocument()
    expect(requests.some((request) => request.method === "POST")).toBe(false)
  })

  it("shows the server's reason when an upload is refused", async () => {
    mockAvatarApi({ uploadStatus: 400 })
    useAuthStore.setState({ user: buildUser() })
    const errorToast = vi.spyOn(toast, "error")
    const user = userEvent.setup()
    renderSection()

    await screen.findByRole("button", { name: /upload picture/i })
    await user.upload(screen.getByLabelText(/profile picture file/i), imageFile("me.png", "image/png", "fake"))
    await user.click(screen.getByRole("button", { name: /save picture/i }))

    await waitFor(() => expect(errorToast).toHaveBeenCalledWith("Avatar images must be JPEG, PNG, GIF, or WebP files."))
    expect(useAuthStore.getState().user?.avatarUrl).toBeNull()
  })

  it("removes the current picture and falls back to initials", async () => {
    const requests = mockAvatarApi()
    useAuthStore.setState({ user: buildUser({ avatarUrl: AVATAR_URL }) })
    const user = userEvent.setup()
    renderSection()

    await user.click(await screen.findByRole("button", { name: /remove/i }))

    await waitFor(() => expect(useAuthStore.getState().user?.avatarUrl).toBeNull())
    expect(requests.find((request) => request.method === "DELETE")?.pathname).toBe("/api/me/avatar")
    expect(await screen.findByRole("button", { name: /upload picture/i })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument()
    expect(screen.getByText("AL")).toBeInTheDocument()
  })
})
