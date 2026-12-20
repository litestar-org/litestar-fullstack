import { Copy, Download } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

interface BackupCodesDisplayProps {
  codes: string[]
  description: string
}

export function BackupCodesDisplay({ codes, description }: Readonly<BackupCodesDisplayProps>) {
  const nonEmptyCodes = codes.filter(Boolean)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(nonEmptyCodes.join("\n"))
      toast.success("Backup codes copied")
    } catch {
      toast.error("Unable to copy backup codes")
    }
  }

  const handleDownload = () => {
    const content = `Litestar Fullstack Recovery Codes\n\n${nonEmptyCodes.join("\n")}\n`
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = "litestar-recovery-codes.txt"
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle>Backup codes</CardTitle>
          <p className="text-muted-foreground text-sm">{description}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={handleCopy}>
            <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Copy
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={handleDownload}>
            <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Download .txt
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid gap-2 sm:grid-cols-2">
          {nonEmptyCodes.map((code) => (
            <div key={code} className="rounded-md border border-border/60 bg-muted/40 px-3 py-2 font-mono text-sm text-foreground">
              {code}
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}
