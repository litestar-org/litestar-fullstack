import { useState } from "react"
import { toast } from "sonner"
import { StepUpPasswordDialog } from "@/components/auth/step-up-password-dialog"
import { Icons } from "@/components/icons"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuthConfig, useStepUpGrant } from "@/lib/api/hooks/auth"
import { extractApiErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/lib/auth"
import { client } from "@/lib/generated/api/client.gen"

const GITHUB_LINK_RETURN_TO = "/settings/security"

export function ConnectedAccounts() {
  const user = useAuthStore((state) => state.user)
  const { data: authConfig } = useAuthConfig()
  const { requestGrant, isPending: isStepUpPending } = useStepUpGrant()
  const [isLinkDialogOpen, setIsLinkDialogOpen] = useState(false)
  const [isLinking, setIsLinking] = useState(false)

  const accounts = user?.oauthAccounts ?? []
  const isGithubEnabled = authConfig?.githubEnabled ?? false
  const isGithubLinked = accounts.some((account) => account.oauthName.toLowerCase() === "github")
  const hasPassword = user?.hasPassword ?? true
  const isBusy = isStepUpPending || isLinking

  const handleLinkGitHub = async (password: string) => {
    setIsLinking(true)
    try {
      const grant = await requestGrant("oauth-link", password)
      const result = await client.post({
        url: "/api/auth/oauth/github/link",
        body: {
          stepUpGrant: grant,
          returnTo: GITHUB_LINK_RETURN_TO,
        },
        headers: { "Content-Type": "application/json" },
        redirect: "manual",
      })

      if (result.error) {
        throw result.error
      }

      const payload = typeof result.data === "object" && result.data !== null ? (result.data as { authorizationUrl?: string; url?: string }) : undefined
      const redirectUrl = result.response?.headers.get("location") ?? payload?.authorizationUrl ?? payload?.url
      if (!redirectUrl) {
        throw new Error("OAuth provider did not return an authorization redirect URL")
      }
      setIsLinkDialogOpen(false)
      window.location.assign(redirectUrl)
    } catch (error) {
      toast.error("Unable to link GitHub account", {
        description: extractApiErrorMessage(error, "Check your password and try again"),
      })
    } finally {
      setIsLinking(false)
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle>Connected accounts</CardTitle>
          <CardDescription>External OAuth providers linked to your account.</CardDescription>
        </div>
        {isGithubEnabled && !isGithubLinked && hasPassword && (
          <StepUpPasswordDialog
            open={isLinkDialogOpen}
            onOpenChange={setIsLinkDialogOpen}
            title="Link GitHub account"
            description="Confirm your password before redirecting to GitHub to link your account."
            submitLabel="Continue to GitHub"
            isPending={isBusy}
            onConfirm={handleLinkGitHub}
            trigger={
              <Button type="button" variant="outline" size="sm">
                <Icons.GitHub className="mr-2 h-4 w-4" />
                Link GitHub Account
              </Button>
            }
          />
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {isGithubEnabled && !isGithubLinked && !hasPassword && (
          <Alert>
            <AlertDescription>
              Linking an additional OAuth provider requires password step-up verification, which is only available for accounts with a local password.
            </AlertDescription>
          </Alert>
        )}

        {accounts.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {isGithubEnabled ? "No external accounts linked yet. Link your GitHub account above to sign in with OAuth." : "No OAuth providers are currently enabled."}
          </p>
        ) : (
          <div className="space-y-3">
            {accounts.map((account) => (
              <div key={account.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/30 px-4 py-3">
                <div className="flex items-center gap-3">
                  <Icons.GitHub className="h-4 w-4" />
                  <div>
                    <p className="font-medium capitalize">{account.oauthName}</p>
                    <p className="text-muted-foreground text-sm">{account.accountEmail}</p>
                  </div>
                </div>
                <Badge variant="secondary">Linked</Badge>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
