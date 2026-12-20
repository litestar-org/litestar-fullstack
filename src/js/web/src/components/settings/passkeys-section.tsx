import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { KeyRound, Plus, Trash2 } from "lucide-react"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { StepUpPasswordDialog } from "@/components/auth/step-up-password-dialog"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuthConfig, useStepUpGrant } from "@/lib/api/hooks/auth"
import { extractApiErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/lib/auth"
import {
  passkeyListOptions,
  passkeyListQueryKey,
  passkeyRegistrationOptionsMutation,
  passkeyRegistrationVerifyMutation,
  passkeyRemoveMutation,
} from "@/lib/generated/api/@tanstack/react-query.gen"

type PublicKeyCredentialWithModernApis = typeof PublicKeyCredential & {
  getClientCapabilities?: () => Promise<Record<string, boolean>>
  signalAllAcceptedCredentials?: (options: { rpId: string; userId: string; allAcceptedCredentialIds: string[] }) => Promise<void>
}

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ""
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "")
}

export function PasskeysSection() {
  const queryClient = useQueryClient()
  const user = useAuthStore((state) => state.user)
  const { data: authConfig } = useAuthConfig()
  const { data: passkeys = [], isLoading } = useQuery(passkeyListOptions())
  const beginRegistration = useMutation(passkeyRegistrationOptionsMutation())
  const verifyRegistration = useMutation(passkeyRegistrationVerifyMutation())
  const removePasskey = useMutation(passkeyRemoveMutation())
  const { requestGrant, isPending: isStepUpPending } = useStepUpGrant()

  const [isRegisterDialogOpen, setIsRegisterDialogOpen] = useState(false)
  const [credentialIdToRemove, setCredentialIdToRemove] = useState<string | null>(null)
  const [isWebAuthnSupported, setIsWebAuthnSupported] = useState<boolean>(() => browserSupportsWebAuthn())

  useEffect(() => {
    let active = true
    const detectSupport = async () => {
      const pkc = typeof window !== "undefined" ? (window.PublicKeyCredential as PublicKeyCredentialWithModernApis | undefined) : undefined
      if (pkc && typeof pkc.getClientCapabilities === "function") {
        try {
          const capabilities = await pkc.getClientCapabilities()
          if (active) {
            setIsWebAuthnSupported(Boolean(capabilities.passkeyPlatformAuthenticator ?? capabilities.userVerifyingPlatformAuthenticator ?? browserSupportsWebAuthn()))
          }
          return
        } catch {
          // Fall back to synchronous WebAuthn detection below.
        }
      }
      if (active) {
        setIsWebAuthnSupported(browserSupportsWebAuthn())
      }
    }
    void detectSupport()
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (isLoading || !user?.id || typeof window === "undefined") {
      return
    }
    const pkc = window.PublicKeyCredential as PublicKeyCredentialWithModernApis | undefined
    if (!pkc || typeof pkc.signalAllAcceptedCredentials !== "function") {
      return
    }
    const rpId = window.location.hostname
    if (!rpId) {
      return
    }
    void pkc
      .signalAllAcceptedCredentials({
        rpId,
        userId: encodeBase64Url(user.id),
        allAcceptedCredentialIds: passkeys.map((item) => item.credentialId),
      })
      .catch(() => undefined)
  }, [isLoading, passkeys, user?.id])

  if (authConfig?.passkeysEnabled === false) {
    return null
  }

  const hasPassword = user?.hasPassword ?? true
  const isBusy = isStepUpPending || beginRegistration.isPending || verifyRegistration.isPending || removePasskey.isPending

  const handleRegister = async (password: string) => {
    if (!password) {
      toast.error("Confirm your password to register a passkey")
      return
    }
    try {
      const grant = await requestGrant("passkey-register", password)
      const ceremony = await beginRegistration.mutateAsync({
        body: {
          stepUpGrant: grant,
          userName: user?.email ?? "account",
        },
      })
      const optionsJSON = JSON.parse(ceremony.options)
      const attestation = await startRegistration({ optionsJSON })
      await verifyRegistration.mutateAsync({
        body: {
          accountId: user?.id ?? "",
          binding: ceremony.binding ?? undefined,
          response: JSON.stringify(attestation),
        },
      })
      await queryClient.invalidateQueries({ queryKey: passkeyListQueryKey() })
      toast.success("Passkey registered")
      setIsRegisterDialogOpen(false)
    } catch (error) {
      if (error instanceof Error && (error.name === "AbortError" || error.name === "NotAllowedError")) {
        toast.info("Passkey registration was cancelled")
        return
      }
      toast.error("Unable to register passkey", {
        description: extractApiErrorMessage(error, "Please try again"),
      })
    }
  }

  const handleRemove = async (password: string) => {
    if (!credentialIdToRemove || !password) {
      toast.error("Confirm your password to remove this passkey")
      return
    }
    try {
      const grant = await requestGrant("passkey-remove", password)
      await removePasskey.mutateAsync({
        path: { credential_id: credentialIdToRemove },
        body: { stepUpGrant: grant },
      })
      await queryClient.invalidateQueries({ queryKey: passkeyListQueryKey() })
      toast.success("Passkey removed")
      setCredentialIdToRemove(null)
    } catch (error) {
      toast.error("Unable to remove passkey", {
        description: extractApiErrorMessage(error, "Please try again"),
      })
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <div>
          <CardTitle>Passkeys</CardTitle>
          <CardDescription>Sign in securely with biometrics or a hardware security key.</CardDescription>
        </div>
        {isWebAuthnSupported && hasPassword && (
          <StepUpPasswordDialog
            open={isRegisterDialogOpen}
            onOpenChange={setIsRegisterDialogOpen}
            title="Register a new passkey"
            description="Confirm your password, then follow your browser prompt to enroll your passkey."
            submitLabel="Register passkey"
            isPending={isBusy}
            onConfirm={handleRegister}
            trigger={
              <Button type="button" size="sm">
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                Add passkey
              </Button>
            }
          />
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {!hasPassword && (
          <Alert>
            <AlertDescription>Managing passkeys requires password step-up verification, which is only available for accounts with a local password.</AlertDescription>
          </Alert>
        )}
        {!isWebAuthnSupported && <p className="text-muted-foreground text-sm">This browser does not support WebAuthn passkeys.</p>}
        {isLoading && <p className="text-muted-foreground text-sm">Loading passkeys...</p>}
        {!isLoading && passkeys.length === 0 && <p className="text-muted-foreground text-sm">No passkeys registered yet.</p>}
        {!isLoading &&
          passkeys.map((passkey) => (
            <div key={passkey.credentialId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/30 px-4 py-3">
              <div className="flex items-center gap-3">
                <KeyRound className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <div>
                  <p className="font-medium">{passkey.displayName || "Passkey"}</p>
                  <p className="text-muted-foreground text-xs">
                    Added {new Date(passkey.createdAt).toLocaleDateString()}
                    {passkey.lastUsedAt ? ` · Last used ${new Date(passkey.lastUsedAt).toLocaleDateString()}` : ""}
                  </p>
                </div>
              </div>
              {hasPassword && (
                <Button type="button" variant="outline" size="sm" onClick={() => setCredentialIdToRemove(passkey.credentialId)} disabled={isBusy}>
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Remove
                </Button>
              )}
            </div>
          ))}
      </CardContent>

      <StepUpPasswordDialog
        open={credentialIdToRemove !== null}
        onOpenChange={(open) => {
          if (!open) {
            setCredentialIdToRemove(null)
          }
        }}
        title="Remove passkey"
        description="Confirm your password to permanently remove this passkey."
        submitLabel="Remove passkey"
        submitVariant="destructive"
        isPending={isBusy}
        onConfirm={handleRemove}
      />
    </Card>
  )
}
