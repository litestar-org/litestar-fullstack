import { createFileRoute } from "@tanstack/react-router"
import { ApiKeysSection, McpConnectionPanel } from "@/components/settings/api-keys-section"
import { PageContainer, PageHeader, PageSection } from "@/components/ui/page-layout"

export const Route = createFileRoute("/_app/settings/api-keys")({
  component: ApiKeysSettingsPage,
})

function ApiKeysSettingsPage() {
  return (
    <PageContainer className="flex-1 space-y-8">
      <PageHeader eyebrow="Settings" title="API Keys & MCP" description="Issue, rotate, and revoke personal API keys and connect MCP clients over Streamable HTTP." />
      <PageSection>
        <ApiKeysSection />
      </PageSection>
      <PageSection delay={0.05}>
        <McpConnectionPanel />
      </PageSection>
    </PageContainer>
  )
}
