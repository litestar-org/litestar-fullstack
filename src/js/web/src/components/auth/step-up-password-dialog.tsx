import { type FormEvent, type ReactNode, useId, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export interface StepUpPasswordDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  submitLabel: string
  submitVariant?: "default" | "destructive" | "outline"
  placeholder?: string
  passwordLabel?: string
  isPending?: boolean
  requirePassword?: boolean
  onConfirm: (password: string) => Promise<void> | void
  trigger?: ReactNode
}

export function StepUpPasswordDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  submitVariant = "default",
  placeholder = "Current password",
  passwordLabel = "Current password",
  isPending = false,
  requirePassword = true,
  onConfirm,
  trigger,
}: Readonly<StepUpPasswordDialogProps>) {
  const [password, setPassword] = useState("")
  const inputId = useId()

  const handleOpenChange = (nextOpen: boolean) => {
    onOpenChange(nextOpen)
    if (!nextOpen) {
      setPassword("")
    }
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (requirePassword && !password) {
      return
    }
    await onConfirm(password)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={inputId}>{passwordLabel}</Label>
            <Input
              id={inputId}
              type="password"
              autoComplete="current-password"
              placeholder={placeholder}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={isPending}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={isPending}>
              Cancel
            </Button>
            <Button type="submit" variant={submitVariant} disabled={isPending || (requirePassword && !password)}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
