import { createFileRoute, useNavigate, useSearch } from "@tanstack/react-router"
import { useEffect } from "react"
import { toast } from "sonner"
import { z } from "zod"
import { ConnectedAccounts } from "@/components/profile/connected-accounts"
import { MfaSection } from "@/components/profile/mfa-section"
import { PasskeysSection } from "@/components/settings/passkeys-section"
import { PageContainer, PageHeader, PageSection } from "@/components/ui/page-layout"
import { useAuthStore } from "@/lib/auth"

const securitySearchSchema = z
  .object({
    provider: z.string().optional(),
    linked: z.coerce.string().optional(),
    oauth_failed: z.string().optional(),
    message: z.string().optional(),
  })
  .passthrough()

export const Route = createFileRoute("/_app/settings/security")({
  validateSearch: (search) => securitySearchSchema.parse(search),
  component: SecuritySettingsPage,
})

function SecuritySettingsPage() {
  const navigate = useNavigate()
  const searchParams = useSearch({ from: "/_app/settings/security" })
  const checkAuth = useAuthStore((state) => state.checkAuth)

  useEffect(() => {
    if (searchParams.linked === "true" && searchParams.provider) {
      void checkAuth()
      const providerName = searchParams.provider.charAt(0).toUpperCase() + searchParams.provider.slice(1)
      toast.success(`Successfully linked ${providerName} account`)
      void navigate({ to: "/settings/security", replace: true })
      return
    }
    if (searchParams.oauth_failed) {
      toast.error(searchParams.message || "Failed to link account")
      void navigate({ to: "/settings/security", replace: true })
    }
  }, [searchParams, checkAuth, navigate])

  return (
    <PageContainer className="flex-1 space-y-8">
      <PageHeader eyebrow="Settings" title="Security" description="Manage multi-factor authentication, passkeys, and linked OAuth providers." />
      <PageSection>
        <div className="grid gap-6 lg:grid-cols-2">
          <MfaSection />
          <PasskeysSection />
          <div className="lg:col-span-2">
            <ConnectedAccounts />
          </div>
        </div>
      </PageSection>
    </PageContainer>
  )
}
