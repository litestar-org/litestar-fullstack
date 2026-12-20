import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ThemeProvider, useTheme } from "@/lib/theme-context"

function ThemeProbe() {
  const { theme, resolvedTheme, setTheme } = useTheme()
  return (
    <div>
      <span data-testid="theme">{theme}</span>
      <span data-testid="resolved">{resolvedTheme}</span>
      <button type="button" onClick={() => setTheme("dark")}>
        Dark
      </button>
      <button type="button" onClick={() => setTheme("system")}>
        System
      </button>
    </div>
  )
}

describe("ThemeProvider", () => {
  const originalMatchMedia = window.matchMedia
  let matches = false
  let listeners: Array<() => void> = []

  beforeEach(() => {
    localStorage.clear()
    document.documentElement.classList.remove("light", "dark")
    matches = false
    listeners = []
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        get matches() {
          return matches
        },
        media: query,
        addEventListener: (_event: string, listener: () => void) => {
          listeners.push(listener)
        },
        removeEventListener: (_event: string, listener: () => void) => {
          listeners = listeners.filter((item) => item !== listener)
        },
      })),
    })
  })

  afterEach(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: originalMatchMedia,
    })
    vi.restoreAllMocks()
  })

  it("defaults to system theme, resolves prefers-color-scheme, and reacts to OS media changes", () => {
    matches = true
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    )

    expect(screen.getByTestId("theme")).toHaveTextContent("system")
    expect(screen.getByTestId("resolved")).toHaveTextContent("dark")
    expect(document.documentElement.classList.contains("dark")).toBe(true)

    act(() => {
      matches = false
      for (const listener of listeners) {
        listener()
      }
    })

    expect(screen.getByTestId("resolved")).toHaveTextContent("light")
    expect(document.documentElement.classList.contains("light")).toBe(true)
  })

  it("allows explicit theme selection and persists it to localStorage", async () => {
    const user = userEvent.setup()
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    )

    await user.click(screen.getByRole("button", { name: "Dark" }))
    expect(screen.getByTestId("theme")).toHaveTextContent("dark")
    expect(screen.getByTestId("resolved")).toHaveTextContent("dark")
    expect(localStorage.getItem("theme")).toBe("dark")
  })
})
