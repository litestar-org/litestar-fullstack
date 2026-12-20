import { Link, Outlet, useRouterState } from "@tanstack/react-router"
import { Icons } from "@/components/icons"
import { ThemeToggle } from "@/components/theme-toggle"
import { Button } from "@/components/ui/button"

export function PublicLayout() {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })

  const isLandingPage = pathname === "/" || pathname === "/landing"
  const isAuthPage =
    pathname === "/login" ||
    pathname === "/signup" ||
    pathname === "/forgot-password" ||
    pathname === "/reset-password" ||
    pathname === "/mfa-challenge" ||
    pathname === "/verify-email" ||
    pathname.startsWith("/auth/")

  // Landing and auth pages bring their own navigation; only content pages (terms, privacy, about) get the site header and footer.
  const isContentPage = !isLandingPage && !isAuthPage

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main-content" className="visually-hidden">
        Skip to content
      </a>

      {isContentPage && (
        <header className="sticky top-0 z-50 border-b border-border/60 bg-background/80 backdrop-blur">
          <div className="container mx-auto flex h-14 items-center justify-between px-4">
            <Link to="/" className="flex items-center gap-2 text-foreground transition-opacity hover:opacity-80">
              <Icons.LogoBrand className="h-7 w-7" />
              <span className="font-semibold">Litestar Fullstack</span>
            </Link>
            <div className="flex items-center gap-3">
              <ThemeToggle variant="outline" className="size-9 rounded-full text-foreground" />
              <Button asChild variant="ghost" size="sm">
                <Link to="/login">Log in</Link>
              </Button>
              <Button asChild size="sm">
                <Link to="/signup">Sign up</Link>
              </Button>
            </div>
          </div>
        </header>
      )}

      <main id="main-content" tabIndex={-1} className="flex flex-1">
        <Outlet />
      </main>

      {isContentPage && (
        <footer className="border-t border-border/60 bg-background/80">
          <div className="container mx-auto px-4 py-6">
            <div className="flex flex-wrap items-center justify-between gap-4 text-sm text-muted-foreground">
              <div className="flex items-center gap-2">
                <Icons.LogoBrand className="h-6 w-6" />
                <span className="font-medium text-foreground">Litestar Fullstack</span>
              </div>
              <div className="flex gap-6">
                <Link to="/privacy" className="transition-colors hover:text-foreground">
                  Privacy
                </Link>
                <Link to="/terms" className="transition-colors hover:text-foreground">
                  Terms
                </Link>
                <Link to="/about" className="transition-colors hover:text-foreground">
                  About
                </Link>
              </div>
            </div>
          </div>
        </footer>
      )}
    </div>
  )
}
