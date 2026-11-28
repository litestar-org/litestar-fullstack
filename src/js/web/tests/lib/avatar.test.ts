import { describe, expect, it } from "vitest"
import { AVATAR_MAX_BYTES, validateAvatarFile } from "@/lib/avatar"

function imageFile({ name = "avatar.png", type = "image/png", size = 1024 }: { name?: string; type?: string; size?: number } = {}): File {
  const file = new File([new Uint8Array(1)], name, { type })
  Object.defineProperty(file, "size", { value: size })
  return file
}

describe("validateAvatarFile", () => {
  it.each(["image/jpeg", "image/png", "image/gif", "image/webp"])("accepts %s images", (type) => {
    expect(validateAvatarFile(imageFile({ type }))).toBeNull()
  })

  it("accepts an image exactly at the size limit", () => {
    expect(validateAvatarFile(imageFile({ size: AVATAR_MAX_BYTES }))).toBeNull()
  })

  it.each(["image/svg+xml", "text/plain", ""])("rejects files of type %j", (type) => {
    expect(validateAvatarFile(imageFile({ name: "avatar.svg", type }))).toMatch(/JPEG, PNG, GIF, or WebP/)
  })

  it("rejects an empty file", () => {
    expect(validateAvatarFile(imageFile({ size: 0 }))).toMatch(/empty/)
  })

  it("rejects an image over 5 MB", () => {
    expect(validateAvatarFile(imageFile({ size: AVATAR_MAX_BYTES + 1 }))).toMatch(/5 MB/)
  })
})
