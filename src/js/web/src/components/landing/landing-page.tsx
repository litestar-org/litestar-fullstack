import { Link } from "@tanstack/react-router"
import { ArrowRight, KeyRound, Moon, Radio, ShieldCheck, Sun, Users } from "lucide-react"
import { AuthHeroPanel } from "@/components/auth/auth-hero-panel"
import { Icons } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { useTheme } from "@/lib/theme-context"

const STACK_CAPABILITIES = [
  { icon: ShieldCheck, label: "Passkeys, MFA & OAuth" },
  { icon: Users, label: "Teams & RBAC" },
  { icon: Radio, label: "Live Queue Streams" },
  { icon: KeyRound, label: "API Keys & MCP" },
] as const

export function LandingPage() {
  const { toggleTheme, theme } = useTheme()

  return (
    <div className="relative flex min-h-dvh w-full">
      <AuthHeroPanel description="Build high-performance web applications with Python and React. Seamless SPA experience powered by Vite." />

      <div className="flex flex-1 flex-col bg-brand-gray-light dark:bg-background">
        <div className="flex items-center justify-end gap-2 p-4 md:p-8">
          <Button variant="ghost" size="icon" onClick={toggleTheme} className="size-9 rounded-full" aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}>
            {theme === "light" ? <Moon className="size-4" /> : <Sun className="size-4" />}
          </Button>
          <Button asChild variant="ghost">
            <Link to="/login">Sign in</Link>
          </Button>
        </div>

        <main className="flex flex-1 flex-col items-center justify-center px-4 pb-16">
          <Icons.LogoBrand className="h-16 w-16" />

          <h1 className="mt-8 font-heading text-4xl font-bold tracking-tight text-foreground sm:text-5xl">Litestar Fullstack</h1>

          <p className="mt-4 max-w-md text-center text-lg text-muted-foreground">A production-ready Python + React reference application</p>

          <ul className="mt-6 flex max-w-lg flex-wrap items-center justify-center gap-2">
            {STACK_CAPABILITIES.map(({ icon: Icon, label }) => (
              <li
                key={label}
                className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-background/70 px-3 py-1 text-xs font-medium text-muted-foreground"
              >
                <Icon className="h-3.5 w-3.5 text-foreground" aria-hidden="true" />
                {label}
              </li>
            ))}
          </ul>

          <div className="mt-10 flex flex-wrap justify-center gap-4">
            <Button asChild size="lg">
              <Link to="/signup">Try the demo</Link>
            </Button>
            <Button asChild variant="outline" size="lg">
              <a href="https://github.com/litestar-org/litestar-fullstack" target="_blank" rel="noopener noreferrer">
                View source
                <ArrowRight className="ml-2 h-4 w-4" />
              </a>
            </Button>
          </div>
        </main>

        <footer className="py-6 text-center text-sm text-muted-foreground">© {new Date().getFullYear()} Litestar Organization · MIT License</footer>
      </div>
    </div>
  )
}
