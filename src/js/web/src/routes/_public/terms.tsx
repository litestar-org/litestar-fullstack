import { createFileRoute } from "@tanstack/react-router"

export const Route = createFileRoute("/_public/terms")({
  component: TermsPage,
})

function TermsPage() {
  return (
    <article className="mx-auto w-full max-w-3xl space-y-8 px-4 py-12 md:py-16">
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">Legal</p>
        <h1 className="font-heading text-3xl font-semibold tracking-tight md:text-4xl">Terms of Service</h1>
        <p className="text-muted-foreground">These terms govern your use of the Litestar reference application.</p>
      </header>
      <div className="space-y-6 text-muted-foreground">
        <p>
          By accessing the Litestar reference application you agree to use the service responsibly, follow applicable laws, and avoid any activity that could disrupt platform
          reliability or security.
        </p>
        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">Usage</h2>
          <p>Use the service for legitimate product evaluation. Do not probe for vulnerabilities, overwhelm shared infrastructure, or resell access.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">Data</h2>
          <p>Your account data remains yours. Operational logs are stored to keep the platform secure and are retained only as long as necessary.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">Support</h2>
          <p>Support requests are handled on a best-effort basis during the public preview. Critical issues are prioritized within business hours.</p>
        </section>
      </div>
    </article>
  )
}
