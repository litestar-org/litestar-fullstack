import { Link, useRouter } from "@tanstack/react-router"
import { Icons } from "@/components/icons"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { buttonVariants } from "@/components/ui/button"
import { ACCESS_DENIED_REASON, validateRedirectUrl } from "@/lib/redirect-utils"
import { cn } from "@/lib/utils"

import { AuthHeroPanel } from "./auth-hero-panel"
import { UserLoginForm } from "./user-login-form"
import { UserSignupForm } from "./user-signup-form"

export function AuthForm() {
  const router = useRouter()
  const pathname = router.state.location.pathname

  const isLogin = pathname === "/login"

  const searchParams = new URLSearchParams(router.state.location.searchStr)
  const validatedRedirect = validateRedirectUrl(searchParams.get("redirect"))
  const wasAccessDenied = isLogin && searchParams.get("reason") === ACCESS_DENIED_REASON

  const togglePath = isLogin ? "/signup" : "/login"
  const toggleSearch = validatedRedirect ? { redirect: validatedRedirect } : undefined

  return (
    <div className="relative flex min-h-dvh w-full">
      <AuthHeroPanel title="Litestar Fullstack" description="Build high-performance web applications with Python and React. Seamless SPA experience powered by Vite." />

      <div className="flex flex-1 flex-col items-center justify-center bg-brand-gray-light px-4 py-8 dark:bg-background sm:px-6 lg:px-8">
        <Link to={togglePath} search={toggleSearch} className={cn(buttonVariants({ variant: "ghost" }), "absolute top-4 right-4 md:top-8 md:right-8")}>
          {isLogin ? "Need an account?" : "Sign in"}
        </Link>
        <div className="mx-auto flex w-full flex-col justify-center space-y-6 sm:w-87.5">
          <div className="flex flex-col space-y-2 text-center">
            <h1 className="flex items-center justify-center gap-2 font-semibold text-2xl tracking-tight">
              <Icons.Sparkle className="h-5 w-5" />
              {isLogin ? "Welcome back" : "Create account"}
            </h1>
            <p className="text-muted-foreground text-sm">{isLogin ? "Enter your credentials to sign in to your account" : "Enter your details to create your account"}</p>
          </div>

          {wasAccessDenied && (
            <Alert variant="destructive">
              <AlertDescription>Your account does not have access to this application.</AlertDescription>
            </Alert>
          )}

          {isLogin ? <UserLoginForm redirectUrl={validatedRedirect} /> : <UserSignupForm redirectUrl={validatedRedirect} />}

          {isLogin && (
            <div className="text-center">
              <Link to="/forgot-password" className="text-sm text-muted-foreground underline-offset-4 hover:text-primary hover:underline">
                Forgot your password?
              </Link>
            </div>
          )}

          <p className="px-8 text-center text-muted-foreground text-sm">
            By continuing, you agree to our{" "}
            <Link to="/terms" className="underline underline-offset-4 hover:text-primary">
              Terms of Service
            </Link>{" "}
            and{" "}
            <Link to="/privacy" className="underline underline-offset-4 hover:text-primary">
              Privacy Policy
            </Link>
            .
          </p>
        </div>
      </div>
    </div>
  )
}
