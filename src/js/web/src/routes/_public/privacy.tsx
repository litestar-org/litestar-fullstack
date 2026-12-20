import { createFileRoute } from "@tanstack/react-router"

export const Route = createFileRoute("/_public/privacy")({
  component: PrivacyPage,
})

function PrivacyPage() {
  return (
    <article className="mx-auto w-full max-w-3xl space-y-8 px-4 py-12 md:py-16">
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">Legal</p>
        <h1 className="font-heading text-3xl font-semibold tracking-tight md:text-4xl">Privacy Policy</h1>
        <p className="text-muted-foreground">How we collect, store, and use data inside the Litestar reference application.</p>
      </header>
      <div className="space-y-6 text-muted-foreground">
        <p>We collect only the information required to operate this reference application, including account details and security events needed to keep the platform reliable.</p>
        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">Data collected</h2>
          <p>Account profile data, authentication events, team membership metadata, and operational diagnostics for queues and background jobs.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">Retention</h2>
          <p>Logs and operational data are retained for a limited period and deleted automatically unless required for security investigations.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">Third parties</h2>
          <p>We rely on infrastructure providers for hosting, email delivery, and monitoring. Data is shared only as necessary to provide service.</p>
        </section>
      </div>
    </article>
  )
}
