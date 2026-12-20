import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Copy, Key, Plus, RefreshCw, Terminal, Trash2 } from "lucide-react"
import { type FormEvent, useId, useState } from "react"
import { toast } from "sonner"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useConfirmedAction } from "@/hooks/use-confirmed-action"
import type { ApiKeyItem } from "@/lib/generated/api"
import { createApiKeyMutation, listApiKeysOptions, listApiKeysQueryKey, revokeApiKeyMutation, rotateApiKeyMutation } from "@/lib/generated/api/@tanstack/react-query.gen"

const AVAILABLE_SCOPES = [
  { id: "read", label: "read", description: "Read teams, tags, and profile resources" },
  { id: "write", label: "write", description: "Create tags and enqueue background jobs" },
  { id: "mcp", label: "mcp", description: "Connect over Streamable HTTP MCP" },
] as const

const EXPIRY_OPTIONS = [
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
  { value: "never", label: "Never" },
] as const

const MCP_TOOLS = ["create_tag", "list_my_tasks", "enqueue_team_report"] as const
const MCP_RESOURCES = ["system_health", "user_profile", "teams_list", "team_detail", "tags_catalog"] as const

type PendingKeyAction = { type: "rotate" | "revoke"; key: ApiKeyItem }

export function ApiKeysSection() {
  const queryClient = useQueryClient()
  const { data: apiKeys = [], isLoading } = useQuery(listApiKeysOptions())
  const createKey = useMutation(createApiKeyMutation())
  const rotateKey = useMutation(rotateApiKeyMutation())
  const revokeKey = useMutation(revokeApiKeyMutation())
  const { runConfirmed, confirmationDialog } = useConfirmedAction()

  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false)
  const [name, setName] = useState("")
  const [selectedScopes, setSelectedScopes] = useState<string[]>(["read", "write", "mcp"])
  const [expiryPreset, setExpiryPreset] = useState<string>("90")
  const [revealedSecret, setRevealedSecret] = useState<{ name: string; secret: string } | null>(null)
  const [pendingAction, setPendingAction] = useState<PendingKeyAction | null>(null)

  const nameId = useId()
  const expiryId = useId()

  const isBusy = createKey.isPending || rotateKey.isPending || revokeKey.isPending

  const toggleScope = (scope: string) => {
    setSelectedScopes((current) => (current.includes(scope) ? current.filter((item) => item !== scope) : [...current, scope]))
  }

  const handleCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!name.trim()) {
      toast.error("Enter a name for the API key")
      return
    }
    if (selectedScopes.length === 0) {
      toast.error("Select at least one scope")
      return
    }
    const parsedDays = expiryPreset === "never" ? null : Number.parseInt(expiryPreset, 10)
    void runConfirmed({
      failureTitle: "Unable to create API key",
      run: async (currentPassword) => {
        const issued = await createKey.mutateAsync({
          body: {
            name: name.trim(),
            scopes: selectedScopes,
            expiresInDays: parsedDays !== null && Number.isFinite(parsedDays) && parsedDays > 0 ? parsedDays : null,
            currentPassword,
          },
        })
        await queryClient.invalidateQueries({ queryKey: listApiKeysQueryKey() })
        setIsCreateDialogOpen(false)
        setName("")
        setSelectedScopes(["read", "write", "mcp"])
        setExpiryPreset("90")
        setRevealedSecret({ name: issued.name, secret: issued.secret })
        toast.success("API key created")
      },
    })
  }

  const executePendingAction = () => {
    if (!pendingAction) return
    const action = pendingAction
    setPendingAction(null)
    if (action.type === "rotate") {
      void runConfirmed({
        failureTitle: "Unable to rotate API key",
        run: async (currentPassword) => {
          const rotated = await rotateKey.mutateAsync({ path: { key_id: action.key.id }, body: { currentPassword } })
          await queryClient.invalidateQueries({ queryKey: listApiKeysQueryKey() })
          setRevealedSecret({ name: rotated.name, secret: rotated.secret })
          toast.success("API key rotated")
        },
      })
      return
    }
    void runConfirmed({
      failureTitle: "Unable to revoke API key",
      run: async (currentPassword) => {
        await revokeKey.mutateAsync({ path: { key_id: action.key.id }, body: { currentPassword } })
        await queryClient.invalidateQueries({ queryKey: listApiKeysQueryKey() })
        toast.success("API key revoked")
      },
    })
  }

  const handleCopy = async () => {
    if (!revealedSecret) return
    await navigator.clipboard.writeText(revealedSecret.secret)
    toast.success("API key copied to clipboard")
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <div>
          <CardTitle>Personal API keys</CardTitle>
          <CardDescription>Create scoped bearer keys for MCP clients and programmatic access.</CardDescription>
        </div>
        <Dialog open={isCreateDialogOpen} onOpenChange={setIsCreateDialogOpen}>
          <DialogTrigger asChild>
            <Button type="button" size="sm">
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              Create API key
            </Button>
          </DialogTrigger>
          <DialogContent>
            <form onSubmit={handleCreate} className="space-y-4">
              <DialogHeader>
                <DialogTitle>Create API key</DialogTitle>
                <DialogDescription>Choose a descriptive label, scopes, and expiration. The secret is shown only once.</DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor={nameId}>Key name</Label>
                  <Input id={nameId} placeholder="Key name (e.g. MCP Desktop)" value={name} onChange={(event) => setName(event.target.value)} disabled={isBusy} required />
                </div>

                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">Scopes</legend>
                  <div className="grid gap-2">
                    {AVAILABLE_SCOPES.map((scope) => (
                      <label key={scope.id} className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border/60 bg-muted/20 px-3 py-2 text-sm">
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4 rounded border-border accent-primary"
                          checked={selectedScopes.includes(scope.id)}
                          onChange={() => toggleScope(scope.id)}
                          disabled={isBusy}
                        />
                        <span>
                          <span className="font-mono font-medium">{scope.label}</span>
                          <span className="block text-xs text-muted-foreground">{scope.description}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <div className="space-y-2">
                  <Label htmlFor={expiryId}>Expiration</Label>
                  <Select value={expiryPreset} onValueChange={setExpiryPreset} disabled={isBusy}>
                    <SelectTrigger id={expiryId}>
                      <SelectValue placeholder="Select expiration" />
                    </SelectTrigger>
                    <SelectContent>
                      {EXPIRY_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setIsCreateDialogOpen(false)} disabled={isBusy}>
                  Cancel
                </Button>
                <Button type="submit" disabled={isBusy || !name.trim() || selectedScopes.length === 0}>
                  Create key
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading && <p className="text-muted-foreground text-sm">Loading API keys...</p>}
        {!isLoading && apiKeys.length === 0 && <p className="text-muted-foreground text-sm">No API keys created yet.</p>}
        {!isLoading &&
          apiKeys.map((apiKey) => (
            <div key={apiKey.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/30 px-4 py-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Key className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  <span className="font-medium">{apiKey.name}</span>
                  <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{apiKey.prefix}...</code>
                  {apiKey.revokedAt && <Badge variant="destructive">Revoked</Badge>}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-xs">
                  {apiKey.scopes.map((scope) => (
                    <Badge key={scope} variant="outline" className="text-[11px]">
                      {scope}
                    </Badge>
                  ))}
                  {apiKey.expiresAt && <span>Expires {new Date(apiKey.expiresAt).toLocaleDateString()}</span>}
                  {apiKey.lastUsedAt && <span>· Last used {new Date(apiKey.lastUsedAt).toLocaleDateString()}</span>}
                </div>
              </div>
              {!apiKey.revokedAt && (
                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setPendingAction({ type: "rotate", key: apiKey })} disabled={isBusy}>
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    Rotate
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => setPendingAction({ type: "revoke", key: apiKey })} disabled={isBusy}>
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    Revoke
                  </Button>
                </div>
              )}
            </div>
          ))}
      </CardContent>

      <Dialog
        open={pendingAction !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPendingAction(null)
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{pendingAction?.type === "rotate" ? "Rotate API key" : "Revoke API key"}</DialogTitle>
            <DialogDescription>
              {pendingAction?.type === "rotate"
                ? `Rotating "${pendingAction.key.name}" immediately invalidates its current secret and issues a replacement.`
                : `Revoking "${pendingAction?.key.name}" permanently disables it for all clients using this key.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPendingAction(null)}>
              Cancel
            </Button>
            <Button type="button" variant={pendingAction?.type === "revoke" ? "destructive" : "default"} onClick={executePendingAction}>
              {pendingAction?.type === "rotate" ? "Confirm rotate" : "Confirm revoke"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={revealedSecret !== null}
        onOpenChange={(open) => {
          if (!open) {
            setRevealedSecret(null)
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save your new API key</DialogTitle>
            <DialogDescription>
              This secret for <strong>{revealedSecret?.name}</strong> is shown once and cannot be retrieved again after closing this dialog.
            </DialogDescription>
          </DialogHeader>
          <Alert>
            <AlertDescription className="flex items-center justify-between gap-2">
              <code className="break-all font-mono text-xs">{revealedSecret?.secret}</code>
              <Button type="button" variant="outline" size="sm" onClick={handleCopy}>
                <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Copy
              </Button>
            </AlertDescription>
          </Alert>
          <DialogFooter>
            <Button type="button" onClick={() => setRevealedSecret(null)}>
              I have saved this secret
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {confirmationDialog}
    </Card>
  )
}

export function McpConnectionPanel() {
  const endpointUrl = typeof window !== "undefined" ? `${window.location.origin}/mcp` : "/mcp"

  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        "litestar-fullstack": {
          url: endpointUrl,
          headers: {
            Authorization: "Bearer <YOUR_API_KEY>",
          },
        },
      },
    },
    null,
    2,
  )

  const curlSnippet = [
    `curl -sS -X POST "${endpointUrl}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -H "Authorization: Bearer <YOUR_API_KEY>" \\`,
    `  -H "MCP-Protocol-Version: 2026-07-28" \\`,
    `  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
  ].join("\n")

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`${label} copied to clipboard`)
    } catch {
      toast.error(`Unable to copy ${label.toLowerCase()}`)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Terminal className="h-4 w-4" aria-hidden="true" />
          MCP Server Connection
        </CardTitle>
        <CardDescription>Connect Claude Desktop, Cursor, VS Code, or custom MCP clients over Streamable HTTP using an API key with the mcp scope.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Live Endpoint</p>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
            <code className="break-all font-mono text-sm">{endpointUrl}</code>
            <Button type="button" variant="outline" size="sm" onClick={() => void copyText("MCP endpoint", endpointUrl)}>
              <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Copy endpoint
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Recommended scope: <Badge variant="outline">mcp</Badge> · Header: <code className="font-mono">Authorization: Bearer &lt;token&gt;</code>
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Exposed Tools</p>
            <div className="flex flex-wrap gap-1.5">
              {MCP_TOOLS.map((tool) => (
                <Badge key={tool} variant="secondary" className="font-mono text-xs">
                  {tool}
                </Badge>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Exposed Resources</p>
            <div className="flex flex-wrap gap-1.5">
              {MCP_RESOURCES.map((resource) => (
                <Badge key={resource} variant="outline" className="font-mono text-xs">
                  {resource}
                </Badge>
              ))}
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Client Config (Claude / Cursor / VS Code)</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void copyText("MCP JSON config", mcpConfigJson)}>
              <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Copy JSON
            </Button>
          </div>
          <pre className="overflow-x-auto rounded-lg border border-border/60 bg-muted/40 p-3 font-mono text-xs">{mcpConfigJson}</pre>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Streamable HTTP Quickstart (curl)</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void copyText("curl command", curlSnippet)}>
              <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Copy curl
            </Button>
          </div>
          <pre className="overflow-x-auto rounded-lg border border-border/60 bg-muted/40 p-3 font-mono text-xs">{curlSnippet}</pre>
        </div>
      </CardContent>
    </Card>
  )
}
