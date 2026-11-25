import { DataTable } from "@/components/data-table/data-table";
import type { DataColumn, DataRow } from "@/components/data-table/types";
import type { ReportTable } from "@/lib/crm-reports";

/** Tablas del motor con la tabla de datos común: orden, búsqueda, columnas y exportación. */
export function ReportTables({ tables, exportPrefix }: { tables: ReportTable[]; exportPrefix: string }) {
  return (
    <div className="grid min-w-0 gap-6">
      {tables.map((table) => {
        const columns: DataColumn[] = table.columnas.map((column, index) => ({ id: column.id, label: column.label, kind: column.kind, hideable: index > 0, empty: column.vacio, hidden: column.oculta }));
        const rows: DataRow[] = table.filas.map((row, index) => ({ ...row, _fila: index }));
        return (
          <section key={table.id} aria-labelledby={`t-${table.id}`} className="grid min-w-0 gap-2 [&>*]:min-w-0">
            <div className="grid gap-0.5">
              <h2 id={`t-${table.id}`} className="text-base font-semibold tracking-tight">
                {table.titulo}
              </h2>
              {table.descripcion ? <p className="text-sm text-muted-foreground">{table.descripcion}</p> : null}
            </div>
            <DataTable
              caption={table.titulo}
              columns={columns}
              rows={rows}
              rowKey="_fila"
              footer={table.pie}
              search={table.filas.length > 10 ? "Buscar en la tabla" : undefined}
              exportName={`${exportPrefix}-${table.id}`}
              pageSize={table.filas.length > 25 ? 25 : 50}
              empty="Sin filas en este informe."
            />
          </section>
        );
      })}
    </div>
  );
}
