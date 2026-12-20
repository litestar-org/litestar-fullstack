import { useMutation } from "@tanstack/react-query"
import { createFileRoute, Link, useNavigate, useSearch } from "@tanstack/react-router"
import { AlertCircle } from "lucide-react"
import { type FormEvent, useId, useState } from "react"
import { toast } from "sonner"
import { z } from "zod"
import { AuthSplitLayout } from "@/components/auth/auth-hero-panel"
import { TOTP_CODE_LENGTH, TotpInput } from "@/components/mfa/totp-input"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { extractApiErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/lib/auth"
import { localSessionMfaLoginMutation } from "@/lib/generated/api/@tanstack/react-query.gen"
import { getSafeRedirectUrl } from "@/lib/redirect-utils"

export const Route = createFileRoute("/_public/mfa-challenge")({
  validateSearch: (search) =>
    z
      .object({
        redirect: z.string().optional(),
      })
      .parse(search),
  component: MfaChallengePage,
})

function MfaChallengePage() {
  const navigate = useNavigate()
  const { redirect } = useSearch({ from: "/_public/mfa-challenge" })
  const completeMfaLogin = useAuthStore((state) => state.completeMfaLogin)
  const mfaChallenge = useAuthStore((state) => state.mfaChallenge)
  const verify = useMutation(localSessionMfaLoginMutation())
  const [activeTab, setActiveTab] = useState("totp")
  const [totpCode, setTotpCode] = useState("")
  const [recoveryCode, setRecoveryCode] = useState("")
  const totpInputId = useId()
  const totpHelpId = useId()
  const recoveryInputId = useId()

  const redirectTarget = getSafeRedirectUrl(redirect)

  const submitVerification = async (method: "totp" | "recovery-code", code: string) => {
    if (!mfaChallenge) {
      toast.error("Your sign-in session expired. Please log in again.")
      void navigate({ to: "/login", search: { redirect: redirectTarget } })
      return
    }
    try {
      await verify.mutateAsync({
        body: {
          accountId: mfaChallenge.accountId,
          challenge: mfaChallenge.challenge,
          method,
          methodId: method === "totp" ? mfaChallenge.totpMethodIds[0] : undefined,
          code,
        },
      })
      await completeMfaLogin()
      toast.success("MFA verified")
      void navigate({ to: redirectTarget })
    } catch (error) {
      toast.error("Verification failed", {
        description: extractApiErrorMessage(error, "Try again"),
      })
    }
  }

  const handleTotpSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (totpCode.length < TOTP_CODE_LENGTH) {
      return
    }
    void submitVerification("totp", totpCode)
  }

  const handleRecoverySubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const normalized = recoveryCode.trim().toUpperCase()
    if (!normalized) {
      return
    }
    void submitVerification("recovery-code", normalized)
  }

  if (!mfaChallenge) {
    return (
      <AuthSplitLayout heroDescription="Two-factor authentication keeps your account secure.">
        <div className="text-center">
          <h1 className="text-2xl font-semibold tracking-tight">Verification session expired</h1>
          <p className="mt-2 text-sm text-muted-foreground">Start a fresh sign-in to complete multi-factor authentication.</p>
        </div>
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>Your sign-in challenge has expired or is missing. Sign in again to continue.</AlertDescription>
        </Alert>
        <Button asChild className="w-full">
          <Link to="/login" search={{ redirect: redirectTarget }}>
            Back to login
          </Link>
        </Button>
      </AuthSplitLayout>
    )
  }

  return (
    <AuthSplitLayout heroDescription="Two-factor authentication keeps your account secure.">
      <div className="text-center">
        <h1 className="text-2xl font-semibold tracking-tight">Verify your identity</h1>
        <p className="mt-2 text-sm text-muted-foreground">Enter a code from your authenticator app or a recovery code.</p>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="totp">Authenticator</TabsTrigger>
          <TabsTrigger value="recovery">Recovery code</TabsTrigger>
        </TabsList>
        <TabsContent value="totp" className="pt-4">
          <form onSubmit={handleTotpSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor={totpInputId}>Authenticator code</Label>
              <TotpInput id={totpInputId} aria-describedby={totpHelpId} value={totpCode} onChange={setTotpCode} disabled={verify.isPending} autoFocus />
              <p id={totpHelpId} className="text-xs text-muted-foreground">
                Enter the 6-digit code generated by your authenticator app.
              </p>
            </div>
            <Button type="submit" className="w-full" disabled={verify.isPending || totpCode.length < TOTP_CODE_LENGTH}>
              Verify
            </Button>
          </form>
        </TabsContent>
        <TabsContent value="recovery" className="pt-4">
          <form onSubmit={handleRecoverySubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor={recoveryInputId}>Recovery code</Label>
              <Input
                id={recoveryInputId}
                placeholder="XXXX-XXXX"
                autoComplete="one-time-code"
                spellCheck={false}
                value={recoveryCode}
                onChange={(event) => setRecoveryCode(event.target.value)}
                disabled={verify.isPending}
              />
            </div>
            <Button type="submit" className="w-full" disabled={verify.isPending || !recoveryCode.trim()}>
              Verify
            </Button>
          </form>
        </TabsContent>
      </Tabs>
    </AuthSplitLayout>
  )
}
