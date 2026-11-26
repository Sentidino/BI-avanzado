import { formatEurosExact } from "@/lib/format";
import { cn } from "@/lib/utils";

export type StatementRow = { id: string; label: string; values: string[]; strong?: boolean };

/** Estado (resultados, balance o caja) por periodos. Los importes ya vienen calculados del motor. */
export function StatementTable({ caption, periods, rows }: { caption: string; periods: string[]; rows: StatementRow[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full min-w-max border-collapse text-[13px] tabular-nums">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b text-muted-foreground">
            <th scope="col" className="sticky left-0 bg-card px-3 py-2 text-left font-medium">
              Concepto
            </th>
            {periods.map((period) => (
              <th key={period} scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">
                {period}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className={cn("border-b last:border-0", row.strong && "bg-muted/40 font-semibold")}>
              <th scope="row" className="sticky left-0 bg-inherit px-3 py-1.5 text-left font-normal whitespace-nowrap">
                {row.label}
              </th>
              {row.values.map((value, index) => (
                <td key={`${row.id}-${periods[index]}`} className="px-3 py-1.5 text-right whitespace-nowrap">
                  {formatEurosExact(value)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
