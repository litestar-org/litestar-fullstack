import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Plus, Search } from "lucide-react"
import { type FormEvent, useEffect, useId, useState } from "react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PaginationFooter } from "@/components/ui/pagination-footer"
import { SkeletonTable } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { extractApiErrorMessage } from "@/lib/api-client"
import { adminListUsersOptions, adminListUsersQueryKey, createUserMutation } from "@/lib/generated/api/@tanstack/react-query.gen"

const PAGE_SIZE = 25

export function UserTable() {
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const [searchInput, setSearchInput] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [email, setEmail] = useState("")
  const [name, setName] = useState("")
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [isSuperuser, setIsSuperuser] = useState(false)
  const [isVerified, setIsVerified] = useState(true)
  const [formError, setFormError] = useState<string | null>(null)

  const tableHeadingId = useId()
  const searchId = useId()
  const emailId = useId()
  const nameId = useId()
  const usernameId = useId()
  const passwordId = useId()

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
    }, 150)
    return () => clearTimeout(timer)
  }, [searchInput])

  const {
    data: userPage,
    isLoading,
    isError,
  } = useQuery(
    adminListUsersOptions({
      query: {
        currentPage: page,
        pageSize: PAGE_SIZE,
        searchString: debouncedSearch || undefined,
      },
    }),
  )

  const createUser = useMutation({
    ...createUserMutation(),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: adminListUsersQueryKey() })
      toast.success(`Created user ${created.email}. Assign additional roles from the user detail view.`)
      setIsCreateOpen(false)
      setEmail("")
      setName("")
      setUsername("")
      setPassword("")
      setIsSuperuser(false)
      setIsVerified(true)
      setFormError(null)
    },
    onError: (error) => {
      const message = extractApiErrorMessage(error, "Unable to create user")
      setFormError(message)
      toast.error("Unable to create user", { description: message })
    },
  })

  const handleCreateUser = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError(null)
    const normalizedEmail = email.trim().toLowerCase()
    const normalizedUsername = username.trim().toLowerCase()
    const localPart = normalizedEmail.split("@")[0] ?? ""

    if (password.length < 12 || password.length > 128) {
      setFormError("Password must be between 12 and 128 characters.")
      return
    }
    if (normalizedUsername && normalizedUsername === localPart) {
      setFormError("Username must not match the email local-part.")
      return
    }

    createUser.mutate({
      body: {
        email: normalizedEmail,
        name: name.trim() || null,
        username: normalizedUsername || null,
        password,
        isSuperuser,
        isVerified,
        isActive: true,
      },
    })
  }

  const users = userPage?.items ?? []
  const total = userPage?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle id={tableHeadingId}>Users ({total})</CardTitle>
          <CardDescription>Search accounts, create new users, or inspect roles and audit history.</CardDescription>
        </div>
        <Dialog
          open={isCreateOpen}
          onOpenChange={(nextOpen) => {
            setIsCreateOpen(nextOpen)
            if (!nextOpen) {
              setFormError(null)
            }
          }}
        >
          <DialogTrigger asChild>
            <Button type="button" size="sm">
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              Create User
            </Button>
          </DialogTrigger>
          <DialogContent>
            <form onSubmit={handleCreateUser} className="space-y-4">
              <DialogHeader>
                <DialogTitle>Create user</DialogTitle>
                <DialogDescription>Create a new user account. Default application roles can be assigned or revoked on the user detail view after creation.</DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor={emailId}>Email</Label>
                  <Input id={emailId} type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="user@example.com" required />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={nameId}>Name</Label>
                  <Input id={nameId} value={name} onChange={(event) => setName(event.target.value)} placeholder="Full name" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={usernameId}>Username (optional)</Label>
                  <Input id={usernameId} value={username} onChange={(event) => setUsername(event.target.value)} placeholder="3-30 chars, different from email prefix" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={passwordId}>Password</Label>
                  <Input
                    id={passwordId}
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="12-128 characters"
                    required
                  />
                  <p className="text-xs text-muted-foreground">Must be 12–128 characters and not a common password.</p>
                </div>
                <div className="flex flex-wrap gap-4 pt-1 text-sm">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={isVerified} onChange={(event) => setIsVerified(event.target.checked)} className="h-4 w-4 accent-primary" />
                    Mark verified
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={isSuperuser} onChange={(event) => setIsSuperuser(event.target.checked)} className="h-4 w-4 accent-primary" />
                    Superuser
                  </label>
                </div>
                {formError && (
                  <p role="alert" className="text-sm text-destructive">
                    {formError}
                  </p>
                )}
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setIsCreateOpen(false)} disabled={createUser.isPending}>
                  Cancel
                </Button>
                <Button type="submit" disabled={createUser.isPending}>
                  {createUser.isPending ? "Creating..." : "Create account"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </CardHeader>
      <CardContent className="space-y-4">
        <search aria-label="Filter users" className="relative max-w-md">
          <label htmlFor={searchId} className="sr-only">
            Search users
          </label>
          <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            id={searchId}
            placeholder="Search users by name or email..."
            value={searchInput}
            onChange={(event) => {
              setSearchInput(event.target.value)
              setPage(1)
            }}
            className="pl-10"
          />
        </search>

        {isLoading && <SkeletonTable rows={6} />}
        {!isLoading && (isError || !userPage) && <p className="text-muted-foreground">We could not load users.</p>}
        {!isLoading && !isError && userPage && (
          <>
            <section aria-labelledby={tableHeadingId} className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-muted-foreground">
                        No users found.
                      </TableCell>
                    </TableRow>
                  )}
                  {users.map((user) => (
                    <TableRow key={user.id}>
                      <TableCell>{user.name ?? user.email}</TableCell>
                      <TableCell className="text-muted-foreground">{user.email}</TableCell>
                      <TableCell>
                        <Badge variant={user.isActive ? "default" : "secondary"}>{user.isActive ? "Active" : "Inactive"}</Badge>
                      </TableCell>
                      <TableCell>{user.isSuperuser ? "Superuser" : "Member"}</TableCell>
                      <TableCell className="text-right">
                        <Button asChild variant="outline" size="sm">
                          <Link to="/admin/users/$userId" params={{ userId: user.id }}>
                            View
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </section>
            <PaginationFooter page={page} totalPages={totalPages} total={total} onPageChange={setPage} />
          </>
        )}
      </CardContent>
    </Card>
  )
}
