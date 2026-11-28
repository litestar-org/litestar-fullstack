import { useMutation } from "@tanstack/react-query"
import { useAuthStore } from "@/lib/auth"
import { accountAvatarDeleteMutation, accountAvatarUploadMutation } from "@/lib/generated/api/@tanstack/react-query.gen"

/** Uploads a new profile picture and stores the returned profile, whose `avatarUrl` changes with every upload. */
export function useUploadAvatar() {
  const setUser = useAuthStore((state) => state.setUser)
  const mutation = useMutation({
    ...accountAvatarUploadMutation(),
    onSuccess: (user) => setUser(user),
  })
  return {
    ...mutation,
    upload: (file: File) => mutation.mutateAsync({ body: { file } }),
  }
}

/** Removes the profile picture and clears `avatarUrl` on the stored profile. */
export function useRemoveAvatar() {
  const mutation = useMutation({
    ...accountAvatarDeleteMutation(),
    onSuccess: () => {
      const { user, setUser } = useAuthStore.getState()
      if (user) {
        setUser({ ...user, avatarUrl: null })
      }
    },
  })
  return {
    ...mutation,
    remove: () => mutation.mutateAsync({}),
  }
}
