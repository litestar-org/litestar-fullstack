import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import type { User } from "@/lib/generated/api"
import { cn } from "@/lib/utils"

type AvatarUser = Pick<User, "name" | "username" | "avatarUrl">

export function getUserDisplayName(user: AvatarUser): string {
  return user.name || user.username || "Account"
}

export function getUserInitials(user: AvatarUser): string {
  return getUserDisplayName(user)
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
}

interface UserAvatarProps {
  user: AvatarUser
  /** Shown instead of the stored picture, such as a local preview of a file about to be uploaded. */
  src?: string
  className?: string
  fallbackClassName?: string
}

/** The user's profile picture, falling back to their initials when none is set or it fails to load. */
export function UserAvatar({ user, src, className, fallbackClassName }: UserAvatarProps) {
  return (
    <Avatar className={className}>
      <AvatarImage src={src ?? user.avatarUrl ?? undefined} alt={getUserDisplayName(user)} />
      <AvatarFallback className={cn(fallbackClassName)}>{getUserInitials(user)}</AvatarFallback>
    </Avatar>
  )
}
