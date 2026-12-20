/**
 * Consistent page layout components for standardized spacing and animations
 */

import { motion } from "framer-motion"
import type * as React from "react"
import { cn } from "@/lib/utils"

interface PageContainerProps {
  children: React.ReactNode
  className?: string
  maxWidth?: "sm" | "md" | "lg" | "xl" | "2xl" | "4xl" | "full"
}

const maxWidthClasses = {
  sm: "max-w-screen-sm",
  md: "max-w-screen-md",
  lg: "max-w-screen-lg",
  xl: "max-w-screen-xl",
  "2xl": "max-w-screen-2xl",
  "4xl": "max-w-[1400px]",
  full: "max-w-full",
}

export function PageContainer({ children, className, maxWidth = "2xl" }: PageContainerProps) {
  return <div className={cn("w-full px-4 py-8 md:px-6 md:py-10", maxWidthClasses[maxWidth], className)}>{children}</div>
}

interface PageHeaderProps {
  eyebrow?: string
  title: string
  description?: string
  actions?: React.ReactNode
  className?: string
  animated?: boolean
}

export function PageHeader({ eyebrow, title, description, actions, className, animated = true }: PageHeaderProps) {
  const content = (
    <div className={cn("mb-8 flex flex-col gap-4 md:flex-row md:items-start md:justify-between", className)}>
      <div className="space-y-2">
        {eyebrow && <p className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">{eyebrow}</p>}
        <h1 className="font-heading text-3xl font-semibold tracking-tight md:text-4xl">{title}</h1>
        {description && <p className="max-w-2xl text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-3">{actions}</div>}
    </div>
  )

  if (!animated) return content

  return (
    <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
      {content}
    </motion.div>
  )
}

interface PageSectionProps {
  children: React.ReactNode
  className?: string
  delay?: number
  animated?: boolean
}

export function PageSection({ children, className, delay = 0, animated = true }: PageSectionProps) {
  if (!animated) {
    return <section className={cn("space-y-6", className)}>{children}</section>
  }

  return (
    <motion.section initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay, duration: 0.4 }} className={cn("space-y-6", className)}>
      {children}
    </motion.section>
  )
}
