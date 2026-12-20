import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { Eye, EyeOff, Key, Shield, Trash2 } from "lucide-react"
import { useEffect, useId, useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"
import { AvatarSection } from "@/components/profile/avatar-section"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageContainer, PageHeader, PageSection } from "@/components/ui/page-layout"
import { PasswordStrength } from "@/components/ui/password-strength"
import { useConfirmedAction } from "@/hooks/use-confirmed-action"
import { extractApiErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/lib/auth"
import { accountDeleteMutation, accountPasswordUpdateMutation, accountProfileUpdateMutation } from "@/lib/generated/api/@tanstack/react-query.gen"
import { newPasswordSchema } from "@/lib/validation"

export const Route = createFileRoute("/_app/profile/")({
  component: ProfilePage,
})

const profileFormSchema = z.object({
  name: z.string().trim().max(100, "Name must be 100 characters or fewer").optional(),
  username: z
    .string()
    .trim()
    .refine((value) => value === "" || /^[a-z0-9_-]{3,30}$/.test(value), {
      message: "Username must be 3-30 lowercase letters, digits, hyphens, or underscores",
    })
    .optional(),
  phone: z
    .string()
    .trim()
    .refine((value) => value === "" || /^\+?[0-9\s().-]{7,20}$/.test(value), {
      message: "Enter a valid phone number",
    })
    .optional(),
})

type ProfileFormValues = z.infer<typeof profileFormSchema>

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Current password is required"),
    newPassword: newPasswordSchema,
    confirmPassword: z.string().min(1, "Please confirm your new password"),
  })
  .refine((values) => values.newPassword === values.confirmPassword, {
    message: "Passwords don't match",
    path: ["confirmPassword"],
  })

type ChangePasswordValues = z.infer<typeof changePasswordSchema>

function ProfilePage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const user = useAuthStore((state) => state.user)
  const setUser = useAuthStore((state) => state.setUser)
  const clearSession = useAuthStore((state) => state.clearSession)
  const { runConfirmed, confirmationDialog } = useConfirmedAction()

  const [isCurrentVisible, setIsCurrentVisible] = useState(false)
  const [isNewVisible, setIsNewVisible] = useState(false)
  const [isConfirmVisible, setIsConfirmVisible] = useState(false)
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false)
  const [deleteConfirmation, setDeleteConfirmation] = useState("")
  const deleteInputId = useId()

  const profileForm = useForm<ProfileFormValues>({
    resolver: zodResolver(profileFormSchema),
    defaultValues: {
      name: user?.name ?? "",
      username: user?.username ?? "",
      phone: user?.phone ?? "",
    },
    mode: "onBlur",
    reValidateMode: "onChange",
  })

  useEffect(() => {
    profileForm.reset({
      name: user?.name ?? "",
      username: user?.username ?? "",
      phone: user?.phone ?? "",
    })
  }, [user?.name, user?.username, user?.phone, profileForm])

  const passwordForm = useForm<ChangePasswordValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: {
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    },
    mode: "onBlur",
    reValidateMode: "onChange",
  })

  const newPassword = passwordForm.watch("newPassword")
  const hasPassword = user?.hasPassword ?? true

  const updateProfile = useMutation(accountProfileUpdateMutation())
  const updatePassword = useMutation(accountPasswordUpdateMutation())
  const deleteAccount = useMutation(accountDeleteMutation())

  const handleProfileSave = async (values: ProfileFormValues) => {
    try {
      const updatedUser = await updateProfile.mutateAsync({
        body: {
          name: values.name?.trim() || null,
          username: values.username?.trim() || null,
          phone: values.phone?.trim() || null,
        },
      })
      setUser(updatedUser)
      toast.success("Profile updated")
    } catch (error) {
      toast.error("Unable to update profile", {
        description: extractApiErrorMessage(error, "Please check your details and try again"),
      })
    }
  }

  const handlePasswordChange = async (values: ChangePasswordValues) => {
    try {
      await updatePassword.mutateAsync({
        body: {
          currentPassword: values.currentPassword,
          newPassword: values.newPassword,
        },
      })
      clearSession()
      queryClient.clear()
      toast.success("Password changed. Please sign in with your new password.")
      void navigate({ to: "/login" })
    } catch (error) {
      toast.error("Unable to change password", {
        description: extractApiErrorMessage(error, "Check your current password and try again"),
      })
    }
  }

  const handleDeleteAccount = async () => {
    setIsDeleteDialogOpen(false)
    setDeleteConfirmation("")
    await runConfirmed({
      failureTitle: "Unable to delete account",
      run: async (currentPassword) => {
        await deleteAccount.mutateAsync({
          body: currentPassword ? { currentPassword } : null,
        })
        clearSession()
        queryClient.clear()
        toast.success("Your account has been deleted.")
        void navigate({ to: "/landing" })
      },
    })
  }

  return (
    <PageContainer className="flex-1 space-y-8">
      <PageHeader
        eyebrow="Account"
        title="Profile settings"
        description="Manage your profile identity, password, and account lifecycle."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to="/settings/security">
                <Shield className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Security &amp; Passkeys
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/settings/api-keys">
                <Key className="mr-1.5 h-4 w-4" aria-hidden="true" />
                API Keys
              </Link>
            </Button>
          </div>
        }
      />

      <PageSection>
        <AvatarSection />
      </PageSection>

      <PageSection delay={0.05}>
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Profile details</CardTitle>
              <CardDescription>Update how your name, handle, and contact number appear across teams.</CardDescription>
            </CardHeader>
            <CardContent>
              <Form {...profileForm}>
                <form onSubmit={profileForm.handleSubmit(handleProfileSave)} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="profile-email">Email</Label>
                    <Input id="profile-email" value={user?.email ?? ""} disabled readOnly />
                  </div>

                  <FormField
                    control={profileForm.control}
                    name="name"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Name</FormLabel>
                        <FormControl>
                          <Input placeholder="Your display name" autoComplete="name" {...field} value={field.value ?? ""} disabled={updateProfile.isPending} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={profileForm.control}
                    name="username"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Username</FormLabel>
                        <FormControl>
                          <Input placeholder="handle" autoComplete="username" spellCheck={false} {...field} value={field.value ?? ""} disabled={updateProfile.isPending} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={profileForm.control}
                    name="phone"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Phone</FormLabel>
                        <FormControl>
                          <Input type="tel" placeholder="+1 555 010 9999" autoComplete="tel" {...field} value={field.value ?? ""} disabled={updateProfile.isPending} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <Button type="submit" disabled={updateProfile.isPending}>
                    {updateProfile.isPending ? "Saving..." : "Save profile"}
                  </Button>
                </form>
              </Form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Change password</CardTitle>
              <CardDescription>Changing your password signs out all active sessions so you can sign in fresh.</CardDescription>
            </CardHeader>
            <CardContent>
              {!hasPassword ? (
                <Alert>
                  <AlertDescription>
                    Your account signs in with an external OAuth provider and does not have a local password configured. Manage your linked providers and passkeys in{" "}
                    <Link to="/settings/security" className="font-medium underline underline-offset-4">
                      Security settings
                    </Link>
                    .
                  </AlertDescription>
                </Alert>
              ) : (
                <Form {...passwordForm}>
                  <form onSubmit={passwordForm.handleSubmit(handlePasswordChange)} className="space-y-4">
                    <FormField
                      control={passwordForm.control}
                      name="currentPassword"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Current password</FormLabel>
                          <div className="relative">
                            <FormControl>
                              <Input
                                type={isCurrentVisible ? "text" : "password"}
                                autoComplete="current-password"
                                className="pr-10"
                                placeholder="Enter current password"
                                {...field}
                                disabled={updatePassword.isPending}
                              />
                            </FormControl>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="absolute top-0 right-0 h-full px-3"
                              aria-label={isCurrentVisible ? "Hide current password" : "Show current password"}
                              aria-pressed={isCurrentVisible}
                              onClick={() => setIsCurrentVisible((visible) => !visible)}
                            >
                              {isCurrentVisible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                            </Button>
                          </div>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={passwordForm.control}
                      name="newPassword"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>New password</FormLabel>
                          <div className="relative">
                            <FormControl>
                              <Input
                                type={isNewVisible ? "text" : "password"}
                                autoComplete="new-password"
                                className="pr-10"
                                placeholder="Create a new password"
                                {...field}
                                disabled={updatePassword.isPending}
                              />
                            </FormControl>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="absolute top-0 right-0 h-full px-3"
                              aria-label={isNewVisible ? "Hide new password" : "Show new password"}
                              aria-pressed={isNewVisible}
                              onClick={() => setIsNewVisible((visible) => !visible)}
                            >
                              {isNewVisible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                            </Button>
                          </div>
                          {newPassword && <PasswordStrength password={newPassword} />}
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={passwordForm.control}
                      name="confirmPassword"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Confirm new password</FormLabel>
                          <div className="relative">
                            <FormControl>
                              <Input
                                type={isConfirmVisible ? "text" : "password"}
                                autoComplete="new-password"
                                className="pr-10"
                                placeholder="Confirm your new password"
                                {...field}
                                disabled={updatePassword.isPending}
                              />
                            </FormControl>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="absolute top-0 right-0 h-full px-3"
                              aria-label={isConfirmVisible ? "Hide confirm new password" : "Show confirm new password"}
                              aria-pressed={isConfirmVisible}
                              onClick={() => setIsConfirmVisible((visible) => !visible)}
                            >
                              {isConfirmVisible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                            </Button>
                          </div>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <Button type="submit" disabled={updatePassword.isPending}>
                      {updatePassword.isPending ? "Updating..." : "Update password"}
                    </Button>
                  </form>
                </Form>
              )}
            </CardContent>
          </Card>
        </div>
      </PageSection>

      <PageSection delay={0.1}>
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle className="text-destructive">Danger zone</CardTitle>
            <CardDescription>Permanently deactivate your account and revoke all active sessions and API keys.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-sm text-muted-foreground">This action cannot be undone.</p>
            <Dialog
              open={isDeleteDialogOpen}
              onOpenChange={(nextOpen) => {
                setIsDeleteDialogOpen(nextOpen)
                if (!nextOpen) {
                  setDeleteConfirmation("")
                }
              }}
            >
              <DialogTrigger asChild>
                <Button type="button" variant="destructive">
                  <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
                  Delete account
                </Button>
              </DialogTrigger>
              <DialogContent>
                <form
                  onSubmit={(event) => {
                    event.preventDefault()
                    if (deleteConfirmation !== "DELETE") {
                      return
                    }
                    void handleDeleteAccount()
                  }}
                  className="space-y-4"
                >
                  <DialogHeader>
                    <DialogTitle>Delete your account</DialogTitle>
                    <DialogDescription>Type DELETE below to confirm that you want to permanently remove your account.</DialogDescription>
                  </DialogHeader>
                  <div className="space-y-2">
                    <Label htmlFor={deleteInputId}>Confirmation</Label>
                    <Input
                      id={deleteInputId}
                      placeholder="Type DELETE to confirm"
                      value={deleteConfirmation}
                      onChange={(event) => setDeleteConfirmation(event.target.value)}
                      autoComplete="off"
                    />
                  </div>
                  <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => setIsDeleteDialogOpen(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" variant="destructive" disabled={deleteConfirmation !== "DELETE" || deleteAccount.isPending}>
                      Permanently delete account
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          </CardContent>
        </Card>
      </PageSection>

      {confirmationDialog}
    </PageContainer>
  )
}
