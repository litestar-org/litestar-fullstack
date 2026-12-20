import { zodResolver } from "@hookform/resolvers/zod"
import { browserSupportsWebAuthn } from "@simplewebauthn/browser"
import { useMutation } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { Eye, EyeOff } from "lucide-react"
import { type FormEvent, useId, useState } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { GitHubSignInButton } from "@/components/auth/github-signin-button"
import { OAuthDivider } from "@/components/auth/oauth-divider"
import { PasskeySignInButton } from "@/components/auth/passkey-signin-button"
import { Icons } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useAuthConfig } from "@/lib/api/hooks/auth"
import { extractApiErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/lib/auth"
import { localVerificationResendMutation } from "@/lib/generated/api/@tanstack/react-query.gen"
import { DEFAULT_AUTH_REDIRECT } from "@/lib/redirect-utils"
import { type LoginFormData, loginFormSchema } from "@/lib/validation"

interface UserLoginFormProps {
  redirectUrl?: string | null
}

export function UserLoginForm({ redirectUrl }: Readonly<UserLoginFormProps>) {
  const navigate = useNavigate()
  const { login, isLoading } = useAuthStore()
  const { data: authConfig } = useAuthConfig()
  const [isPasswordVisible, setIsPasswordVisible] = useState(false)
  const [showResendForm, setShowResendForm] = useState(false)
  const [resendEmail, setResendEmail] = useState("")
  const resendEmailId = useId()

  const resendVerification = useMutation({
    ...localVerificationResendMutation(),
    onSuccess: () => {
      toast.success("If an unverified account exists for that email, a new verification link has been sent.")
      setShowResendForm(false)
      setResendEmail("")
    },
    onError: (error) => {
      toast.error(extractApiErrorMessage(error, "Unable to resend verification email"))
    },
  })

  const isGithubEnabled = authConfig?.githubEnabled ?? false
  const canUsePasskeys = (authConfig?.passkeysEnabled ?? false) && browserSupportsWebAuthn()
  const hasAlternativeMethods = isGithubEnabled || canUsePasskeys

  const redirectTarget = redirectUrl || DEFAULT_AUTH_REDIRECT

  const form = useForm<LoginFormData>({
    resolver: zodResolver(loginFormSchema),
    defaultValues: {
      username: "",
      password: "",
    },
    mode: "onBlur",
    reValidateMode: "onChange",
  })

  const handleLogin = async (credentials: LoginFormData) => {
    const { mfaRequired, authenticated } = await login(credentials.username, credentials.password)
    if (mfaRequired) {
      void navigate({ to: "/mfa-challenge", search: { redirect: redirectTarget } })
      return
    }
    if (authenticated) {
      void navigate({ to: redirectTarget })
    }
  }

  const handleResendVerification = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const normalized = resendEmail.trim().toLowerCase()
    if (!normalized) {
      toast.error("Enter your email address")
      return
    }
    resendVerification.mutate({ body: { identifier: normalized } })
  }

  return (
    <div>
      <div className="grid gap-6">
        <Form {...form}>
          <form onSubmit={form.handleSubmit(handleLogin)} className="grid gap-4">
            <FormField
              control={form.control}
              name="username"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Email</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      placeholder="name@example.com"
                      autoCapitalize="none"
                      autoComplete="username webauthn"
                      autoCorrect="off"
                      spellCheck={false}
                      enterKeyHint="next"
                      {...field}
                      disabled={isLoading}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="password"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Password</FormLabel>
                  <div className="relative">
                    <FormControl>
                      <Input
                        placeholder="Enter your password"
                        type={isPasswordVisible ? "text" : "password"}
                        autoCapitalize="none"
                        autoCorrect="off"
                        autoComplete="current-password"
                        enterKeyHint="done"
                        className="pr-10"
                        {...field}
                        disabled={isLoading}
                      />
                    </FormControl>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="absolute top-0 right-0 h-full px-3"
                      aria-label={isPasswordVisible ? "Hide password" : "Show password"}
                      aria-pressed={isPasswordVisible}
                      onClick={() => setIsPasswordVisible((visible) => !visible)}
                    >
                      {isPasswordVisible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                    </Button>
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />

            <Button type="submit" className="mt-2 w-full" disabled={isLoading}>
              {isLoading && <Icons.Spinner className="mr-2 h-4 w-4" />}
              Sign In
            </Button>
          </form>
        </Form>

        {hasAlternativeMethods && (
          <>
            <OAuthDivider />
            <div className="grid gap-2">
              {canUsePasskeys && <PasskeySignInButton authRedirect={redirectTarget} className="w-full" />}
              {isGithubEnabled && <GitHubSignInButton variant="signin" className="w-full" authRedirect={redirectTarget} />}
            </div>
          </>
        )}

        <div className="text-center">
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto p-0 text-xs text-muted-foreground"
            onClick={() => {
              const currentEmail = form.getValues("username")
              if (currentEmail && !resendEmail) {
                setResendEmail(currentEmail)
              }
              setShowResendForm((open) => !open)
            }}
          >
            Resend verification email
          </Button>
          {showResendForm && (
            <form onSubmit={handleResendVerification} className="mt-3 space-y-2 rounded-lg border border-border/60 bg-card/60 p-3 text-left">
              <Label htmlFor={resendEmailId} className="text-xs">
                Account email
              </Label>
              <div className="flex gap-2">
                <Input
                  id={resendEmailId}
                  type="email"
                  autoComplete="email"
                  spellCheck={false}
                  enterKeyHint="send"
                  placeholder="name@example.com"
                  value={resendEmail}
                  onChange={(event) => setResendEmail(event.target.value)}
                  disabled={resendVerification.isPending}
                />
                <Button type="submit" size="sm" disabled={resendVerification.isPending}>
                  Send
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
