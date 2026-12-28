import { cn } from "@/lib/utils";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";

export interface CompactColumn<T> {
  key: string;
  header: string;
  className?: string;
  render: (row: T, index: number) => React.ReactNode;
}

interface CompactTableProps<T> {
  columns: CompactColumn<T>[];
  data: T[];
  loading?: boolean;
  emptyMessage?: string;
  onRowClick?: (row: T) => void;
  className?: string;
  maxRows?: number;
}

export function CompactTable<T extends { id?: string }>({
  columns,
  data,
  loading,
  emptyMessage,
  onRowClick,
  className,
  maxRows,
}: CompactTableProps<T>) {
  if (loading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </div>
    );
  }

  const rows = maxRows ? data.slice(0, maxRows) : data;

  if (!rows.length) {
    return (
      <p className="text-sm text-muted-foreground text-center py-6">
        {emptyMessage ?? "No data."}
      </p>
    );
  }

  return (
    <div className={cn("overflow-x-auto", className)}>
      <Table className="max-sm:block">
        <TableHeader className="max-sm:sr-only">
          <TableRow>
            {columns.map(col => (
              <TableHead key={col.key} className={cn("text-[11px] font-medium uppercase tracking-wider", col.className)}>
                {col.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody className="max-sm:grid max-sm:gap-3 max-sm:p-3">
          {rows.map((row, i) => (
            <TableRow
              key={row.id ?? i}
              className={cn("max-sm:grid max-sm:min-w-0 max-sm:gap-1 max-sm:rounded-xl max-sm:border max-sm:p-3 max-sm:[&_button]:min-h-11", onRowClick && "cursor-pointer hover:bg-muted/50 active:bg-muted/70")}
              onClick={e => { if (!(e.target as Element).closest("a,button,input,select,textarea,[role=menuitem]")) onRowClick?.(row); }}
              tabIndex={onRowClick ? 0 : undefined}
              role={onRowClick ? "button" : undefined}
              onKeyDown={
                onRowClick
                  ? (e) => {
                      if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                        e.preventDefault();
                        onRowClick(row);
                      }
                    }
                  : undefined
              }
            >
              {columns.map(col => (
                <TableCell key={col.key} className={cn("py-2 max-sm:block max-sm:!w-full max-sm:min-w-0 max-sm:!max-w-full max-sm:whitespace-normal max-sm:break-words max-sm:px-0 max-sm:py-1 max-sm:text-left", col.className)}>
                  {col.header && <span aria-hidden className="mb-0.5 block text-xs text-muted-foreground sm:hidden">{col.header}</span>}
                  {col.render(row, i)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
