import { createFileRoute, Link } from "@tanstack/react-router"
import { ArrowLeft, Home } from "lucide-react"
import { Icons } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { useAuthStore } from "@/lib/auth"

export const Route = createFileRoute("/$")({
  component: NotFoundPage,
})

function NotFoundPage() {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated)
  const homePath = isAuthenticated ? "/home" : "/landing"

  return (
    <main id="main-content" tabIndex={-1} className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-16 text-center">
      <title>Page Not Found | Litestar Fullstack</title>
      <Icons.LogoBrand className="mb-6 h-12 w-12" />
      <p className="text-sm font-semibold uppercase tracking-[0.2em] text-muted-foreground">Error 404</p>
      <h1 className="mt-2 font-heading text-4xl font-bold tracking-tight text-foreground sm:text-5xl">Page not found</h1>
      <p className="mt-4 max-w-md text-muted-foreground">The page you are looking for does not exist or may have been moved.</p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Button asChild>
          <Link to={homePath}>
            <Home className="mr-2 h-4 w-4" aria-hidden="true" />
            {isAuthenticated ? "Back to dashboard" : "Go home"}
          </Link>
        </Button>
        <Button type="button" variant="outline" onClick={() => window.history.back()}>
          <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
          Go back
        </Button>
      </div>
    </main>
  )
}
