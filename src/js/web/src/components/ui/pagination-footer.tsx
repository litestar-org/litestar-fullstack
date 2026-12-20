import { Button } from "@/components/ui/button"

export interface PaginationFooterProps {
  page: number
  totalPages: number
  total?: number
  onPageChange: (page: number) => void
}

export function PaginationFooter({ page, totalPages, total, onPageChange }: Readonly<PaginationFooterProps>) {
  return (
    <div className="flex items-center justify-between gap-4">
      <p className="text-xs text-muted-foreground">
        Page {page} of {totalPages}
        {total !== undefined ? ` (${total} total)` : ""}
      </p>
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => onPageChange(Math.max(1, page - 1))} disabled={page <= 1}>
          Previous
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onPageChange(Math.min(totalPages, page + 1))} disabled={page >= totalPages}>
          Next
        </Button>
      </div>
    </div>
  )
}
