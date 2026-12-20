import { createRootRoute, Outlet } from "@tanstack/react-router"
import { MotionConfig } from "framer-motion"
import { Toaster } from "sonner"
import { useTheme } from "@/lib/theme-context"

export const Route = createRootRoute({
  component: RootRoute,
})

function RootRoute() {
  const { resolvedTheme } = useTheme()
  return (
    <MotionConfig reducedMotion="user">
      <Toaster richColors theme={resolvedTheme} position="top-right" />
      <Outlet />
    </MotionConfig>
  )
}
