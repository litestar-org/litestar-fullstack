import { type ChangeEvent, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { UserAvatar } from "@/components/user-avatar"
import { useAuthConfig } from "@/lib/api/hooks/auth"
import { useRemoveAvatar, useUploadAvatar } from "@/lib/api/hooks/profile"
import { extractApiErrorMessage } from "@/lib/api-client"
import { useAuthStore } from "@/lib/auth"
import { AVATAR_ACCEPTED_TYPES, validateAvatarFile } from "@/lib/avatar"

export function AvatarSection() {
  const user = useAuthStore((state) => state.user)
  const { data: authConfig } = useAuthConfig()
  const uploadAvatar = useUploadAvatar()
  const removeAvatar = useRemoveAvatar()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!pendingFile) {
      setPreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(pendingFile)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [pendingFile])

  if (!user) {
    return null
  }

  const uploadsEnabled = authConfig?.avatarUploadsEnabled ?? false
  const isBusy = uploadAvatar.isPending || removeAvatar.isPending

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) {
      return
    }
    const problem = validateAvatarFile(file)
    if (problem) {
      toast.error(problem)
      return
    }
    setPendingFile(file)
  }

  const handleSave = async () => {
    if (!pendingFile) {
      return
    }
    try {
      await uploadAvatar.upload(pendingFile)
      setPendingFile(null)
      toast.success("Profile picture updated")
    } catch (error) {
      toast.error(extractApiErrorMessage(error, "Could not upload your profile picture"))
    }
  }

  const handleRemove = async () => {
    try {
      await removeAvatar.remove()
      toast.success("Profile picture removed")
    } catch (error) {
      toast.error(extractApiErrorMessage(error, "Could not remove your profile picture"))
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Profile picture</CardTitle>
        <CardDescription>{uploadsEnabled ? "JPEG, PNG, GIF, or WebP, up to 5 MB." : "Profile pictures are unavailable because file storage is not configured."}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-6">
        <UserAvatar user={user} src={previewUrl ?? undefined} className="h-20 w-20" fallbackClassName="text-lg" />
        {uploadsEnabled && (
          <div className="flex flex-wrap gap-2">
            <input ref={fileInputRef} type="file" accept={AVATAR_ACCEPTED_TYPES.join(",")} className="hidden" aria-label="Profile picture file" onChange={handleFileChange} />
            {pendingFile ? (
              <>
                <Button onClick={handleSave} disabled={isBusy}>
                  {uploadAvatar.isPending ? "Saving..." : "Save picture"}
                </Button>
                <Button variant="outline" onClick={() => setPendingFile(null)} disabled={isBusy}>
                  Cancel
                </Button>
              </>
            ) : (
              <>
                <Button onClick={() => fileInputRef.current?.click()} disabled={isBusy}>
                  {user.avatarUrl ? "Change picture" : "Upload picture"}
                </Button>
                {user.avatarUrl && (
                  <Button variant="outline" onClick={handleRemove} disabled={isBusy}>
                    Remove
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
