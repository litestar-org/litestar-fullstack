import { useMutation } from "@tanstack/react-query"
import { useState } from "react"
import { toast } from "sonner"
import { StepUpPasswordDialog } from "@/components/auth/step-up-password-dialog"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { useStepUpGrant } from "@/lib/api/hooks/auth"
import { extractApiErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/lib/auth"
import { mfaRemoveTotpMutation } from "@/lib/generated/api/@tanstack/react-query.gen"

interface MfaDisableDialogProps {
  disabled?: boolean
  methodId?: string | null
}

export function MfaDisableDialog({ disabled, methodId }: Readonly<MfaDisableDialogProps>) {
  const [open, setOpen] = useState(false)
  const user = useAuthStore((state) => state.user)
  const checkAuth = useAuthStore((state) => state.checkAuth)
  const { requestGrant, isPending: isStepUpPending } = useStepUpGrant()
  const removeTotp = useMutation(mfaRemoveTotpMutation())

  const hasPassword = user?.hasPassword ?? true
  const resolvedMethodId = methodId ?? user?.totpMethodId ?? null
  const isPending = isStepUpPending || removeTotp.isPending

  const handleDisable = async (password: string) => {
    if (!password) {
      toast.error("Enter your password to disable MFA")
      return
    }
    if (!resolvedMethodId) {
      toast.error("Unable to identify active MFA factor. Reload and try again.")
      return
    }
    try {
      const grant = await requestGrant("totp-remove", password)
      await removeTotp.mutateAsync({
        path: { method_id: resolvedMethodId },
        body: { stepUpGrant: grant },
      })
      await checkAuth()
      toast.success("MFA disabled")
      setOpen(false)
    } catch (error) {
      toast.error("Unable to disable MFA", {
        description: extractApiErrorMessage(error, "Check your password and try again"),
      })
    }
  }

  const trigger = (
    <Button variant="outline" disabled={disabled}>
      Disable MFA
    </Button>
  )

  if (hasPassword) {
    return (
      <StepUpPasswordDialog
        open={open}
        onOpenChange={setOpen}
        title="Disable multi-factor authentication"
        description="Confirm your password to turn off MFA."
        submitLabel="Disable MFA"
        placeholder="Password"
        passwordLabel="Password"
        requirePassword={false}
        isPending={isPending}
        onConfirm={handleDisable}
        trigger={trigger}
      />
    )
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Disable multi-factor authentication</DialogTitle>
          <DialogDescription>
            Disabling MFA requires password step-up verification, which is only available for accounts with a local password. Contact an administrator if you need assistance
            recovering access.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
