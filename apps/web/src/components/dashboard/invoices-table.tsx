"use client";

import { loadInvoices } from "@/app/(app)/entries-action";
import { createDetailTable } from "@/components/dashboard/detail-table";
import { csvAmount } from "@/lib/csv";
import type { Invoice } from "@/lib/dashboard";
import { formatDate, formatEurosExact } from "@/lib/format";

/** Facturas de venta o de compra que componen una cifra. */
export const InvoicesTable = createDetailTable<Invoice>({
  columns: [
    { id: "fecha", label: "Fecha", sort: "fecha", date: true, render: (r) => (r.fecha ? formatDate(r.fecha) : "—"), csv: (r) => r.fecha },
    {
      id: "numero",
      label: "Factura",
      render: (r) => (
        <>
          {r.url_odoo ? (
            <a
              href={r.url_odoo}
              target="_blank"
              rel="noreferrer"
              title="Abrir la factura en Odoo"
              className="font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {r.numero ?? "Sin número"}
            </a>
          ) : (
            (r.numero ?? "—")
          )}
          {r.rectificativa ? <span className="ml-1.5 text-xs text-muted-foreground">rectificativa</span> : null}
        </>
      ),
      csv: (r) => r.numero,
    },
    { id: "contacto", label: "Contacto", sort: "contacto", render: (r) => r.contacto ?? "—", csv: (r) => r.contacto },
    { id: "comercial", label: "Comercial", render: (r) => r.comercial ?? "—", csv: (r) => r.comercial },
    {
      id: "vencimiento",
      label: "Vencimiento",
      sort: "vencimiento",
      date: true,
      render: (r) => (
        <>
          {r.vencimiento ? formatDate(r.vencimiento) : "—"}
          {r.dias_vencida > 0 ? (
            <span className="ml-1.5 text-xs font-medium text-destructive">{r.dias_vencida} días vencida</span>
          ) : null}
        </>
      ),
      csv: (r) => r.vencimiento,
    },
    { id: "base", label: "Base", sort: "importe", numeric: true, render: (r) => formatEurosExact(r.base), csv: (r) => csvAmount(r.base) },
    { id: "total", label: "Total", numeric: true, render: (r) => formatEurosExact(r.total), csv: (r) => csvAmount(r.total) },
    {
      id: "pendiente",
      label: "Pendiente",
      sort: "pendiente",
      numeric: true,
      render: (r) => (Number(r.pendiente) ? formatEurosExact(r.pendiente) : "Pagada"),
      csv: (r) => csvAmount(r.pendiente),
    },
  ],
  defaultHidden: ["comercial", "total"],
  defaultSort: "fecha",
  noun: ["factura", "facturas"],
  searchPlaceholder: "Buscar por número, contacto o comercial",
  rowKey: (r) => r.factura_id,
  odoo: (r) => ({ url: r.url_odoo, name: r.numero ?? "la factura" }),
  total: (id, total) =>
    id === "base" || id === "total" || id === "pendiente" ? formatEurosExact(String(total[id])) : null,
  load: loadInvoices,
});
