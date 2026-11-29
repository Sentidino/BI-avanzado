import { ExternalLink } from "lucide-react";

import { cn } from "@/lib/utils";

/** Enlace al registro de Odoo que origina una cifra. Sin URL (Odoo sin configurar) no se pinta. */
export function OdooLink({ href, children, className }: { href: string | null; children: React.ReactNode; className?: string }) {
  if (!href) return <>{children}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={cn("inline-flex items-center gap-1 rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50", className)}>
      {children}
      <ExternalLink aria-hidden className="size-3" />
      <span className="sr-only"> (se abre en Odoo, en una pestaña nueva)</span>
    </a>
  );
}

export function Tile({ label, value, detail, tone }: { label: string; value: string; detail?: string; tone?: "bad" | "good" }) {
  return (
    <div className="min-w-0 rounded-xl border bg-card p-4">
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className={cn("mt-1 text-2xl font-semibold tracking-[-0.01em] tabular-nums", tone === "bad" && "text-destructive")}>{value}</dd>
      {detail ? <dd className="mt-1 text-[13px] text-muted-foreground">{detail}</dd> : null}
    </div>
  );
}

export function DataTable({ caption, columns, children }: { caption: string; columns: { label: string; right?: boolean }[]; children: React.ReactNode }) {
  return (
    <div className="relative overflow-x-auto rounded-xl border bg-card">
      <table className="w-full min-w-max border-collapse text-[13px] tabular-nums">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-muted-foreground">
          <tr className="border-b">
            {columns.map((column) => (
              <th key={column.label} scope="col" className={cn("px-3 py-2 font-medium whitespace-nowrap", column.right ? "text-right" : "text-left")}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export const cell = "px-3 py-2 whitespace-nowrap";
