import { useMutation } from "@tanstack/react-query"
import { Copy } from "lucide-react"
import { QRCodeSVG } from "qrcode.react"
import { type FormEvent, useId, useState } from "react"
import { toast } from "sonner"
import { BackupCodesDisplay } from "@/components/mfa/backup-codes-display"
import { TOTP_CODE_LENGTH, TotpInput } from "@/components/mfa/totp-input"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useStepUpGrant } from "@/lib/api/hooks/auth"
import { extractApiErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/lib/auth"
import type { TotpProvisioning } from "@/lib/generated/api"
import { mfaEnrollTotpMutation, mfaVerifyTotpEnrollmentMutation } from "@/lib/generated/api/@tanstack/react-query.gen"

interface MfaSetupDialogProps {
  disabled?: boolean
  onEnrolled?: (methodId: string) => void
}

const DEFAULT_DEVICE_LABEL = "Authenticator"

function extractManualSecret(provisioningUri: string): string | null {
  try {
    return new URL(provisioningUri).searchParams.get("secret")
  } catch {
    return null
  }
}

const STEP_DESCRIPTIONS = {
  password: "Confirm your current password to generate a new authenticator QR code.",
  verify: "Scan the QR code with your authenticator app, then enter the 6-digit verification code.",
  codes: "Save your recovery codes in a secure location.",
} as const

type SetupStep = keyof typeof STEP_DESCRIPTIONS

function resolveStep(provisioning: TotpProvisioning | null, recoveryCodes: string[] | null): SetupStep {
  if (recoveryCodes) {
    return "codes"
  }
  return provisioning ? "verify" : "password"
}

export function MfaSetupDialog({ disabled, onEnrolled }: Readonly<MfaSetupDialogProps>) {
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState("")
  const [deviceLabel, setDeviceLabel] = useState(DEFAULT_DEVICE_LABEL)
  const [provisioning, setProvisioning] = useState<TotpProvisioning | null>(null)
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null)
  const [totpCode, setTotpCode] = useState("")
  const deviceLabelId = useId()
  const passwordId = useId()
  const totpInputId = useId()

  const user = useAuthStore((state) => state.user)
  const checkAuth = useAuthStore((state) => state.checkAuth)
  const { requestGrant, isPending: isStepUpPending } = useStepUpGrant()
  const enroll = useMutation(mfaEnrollTotpMutation())
  const verify = useMutation(mfaVerifyTotpEnrollmentMutation())

  const hasPassword = user?.hasPassword ?? true
  const isBusy = isStepUpPending || enroll.isPending || verify.isPending
  const isTotpCodeComplete = totpCode.length >= TOTP_CODE_LENGTH
  const manualSecret = provisioning ? extractManualSecret(provisioning.provisioningUri) : null
  const step = resolveStep(provisioning, recoveryCodes)

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)
    if (!nextOpen) {
      setPassword("")
      setDeviceLabel(DEFAULT_DEVICE_LABEL)
      setProvisioning(null)
      setRecoveryCodes(null)
      setTotpCode("")
    }
  }

  const handleStartSetup = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!password) {
      toast.error("Confirm your password to begin MFA enrollment")
      return
    }
    try {
      const grant = await requestGrant("totp-enroll", password)
      const totpProvisioning = await enroll.mutateAsync({
        body: {
          label: deviceLabel.trim() || DEFAULT_DEVICE_LABEL,
          stepUpGrant: grant,
        },
      })
      setProvisioning(totpProvisioning)
      setPassword("")
    } catch (error) {
      toast.error("Unable to start MFA setup", {
        description: extractApiErrorMessage(error, "Check your password and try again"),
      })
    }
  }

  const handleVerify = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!provisioning || !isTotpCodeComplete) {
      toast.error("Enter the 6-digit code from your authenticator app")
      return
    }
    try {
      const { codes } = await verify.mutateAsync({
        body: {
          enrollmentId: provisioning.enrollmentId,
          code: totpCode,
        },
      })
      setRecoveryCodes(codes ?? [])
      onEnrolled?.(provisioning.methodId)
      await checkAuth()
      toast.success("MFA enabled")
    } catch (error) {
      toast.error("Verification failed", {
        description: extractApiErrorMessage(error, "Check the code and try again"),
      })
    }
  }

  const handleCopySecret = async () => {
    if (!manualSecret) return
    try {
      await navigator.clipboard.writeText(manualSecret)
      toast.success("Manual setup key copied")
    } catch {
      toast.error("Unable to copy setup key")
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" disabled={disabled}>
          Enable MFA
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Enable multi-factor authentication</DialogTitle>
          <DialogDescription>
            {hasPassword
              ? STEP_DESCRIPTIONS[step]
              : "Enrolling an authenticator app requires password step-up verification, which is only available for accounts with a local password."}
          </DialogDescription>
        </DialogHeader>

        {!hasPassword ? (
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
              Close
            </Button>
          </DialogFooter>
        ) : step === "codes" && recoveryCodes ? (
          <>
            <BackupCodesDisplay codes={recoveryCodes} description="Save these codes in a secure place. Each code can be used once if you lose access to your authenticator." />
            <DialogFooter>
              <Button type="button" onClick={() => handleOpenChange(false)}>
                Done
              </Button>
            </DialogFooter>
          </>
        ) : step === "verify" && provisioning ? (
          <form onSubmit={handleVerify} className="space-y-4">
            <div className="flex justify-center rounded-lg border border-border/60 bg-white p-4">
              <QRCodeSVG value={provisioning.provisioningUri} size={192} role="img" aria-label="Authenticator setup QR code" />
            </div>
            {manualSecret && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/30 px-4 py-2.5">
                <code className="truncate font-mono text-sm">{manualSecret}</code>
                <Button type="button" variant="ghost" size="sm" onClick={handleCopySecret} aria-label="Copy setup key">
                  <Copy className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor={totpInputId}>Verification code</Label>
              <TotpInput id={totpInputId} value={totpCode} onChange={setTotpCode} disabled={isBusy} autoFocus />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={isBusy}>
                Cancel
              </Button>
              <Button type="submit" disabled={isBusy || !isTotpCodeComplete}>
                Verify &amp; finish
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <form onSubmit={handleStartSetup} className="space-y-4">
            <div className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor={deviceLabelId}>Device label</Label>
                <Input
                  id={deviceLabelId}
                  placeholder="Device label (e.g. Authenticator)"
                  value={deviceLabel}
                  onChange={(event) => setDeviceLabel(event.target.value)}
                  disabled={isBusy}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor={passwordId}>Current password</Label>
                <Input
                  id={passwordId}
                  type="password"
                  autoComplete="current-password"
                  placeholder="Current password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={isBusy}
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={isBusy}>
                Cancel
              </Button>
              <Button type="submit" disabled={isBusy || !password}>
                Continue
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
