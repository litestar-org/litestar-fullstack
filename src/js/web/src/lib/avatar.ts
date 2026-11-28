/** Image types the server accepts for profile pictures; it re-checks the file's bytes on upload. */
export const AVATAR_ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const

export const AVATAR_MAX_BYTES = 5 * 1024 * 1024

/** Returns why `file` cannot be uploaded as a profile picture, or `null` when it can. */
export function validateAvatarFile(file: File): string | null {
  if (!(AVATAR_ACCEPTED_TYPES as readonly string[]).includes(file.type)) {
    return "Choose a JPEG, PNG, GIF, or WebP image."
  }
  if (file.size === 0) {
    return "The selected file is empty."
  }
  if (file.size > AVATAR_MAX_BYTES) {
    return "Images must be 5 MB or smaller."
  }
  return null
}
