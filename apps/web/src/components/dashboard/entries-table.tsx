"use client";

import { loadEntries } from "@/app/(app)/entries-action";
import { createDetailTable } from "@/components/dashboard/detail-table";
import { csvAmount } from "@/lib/csv";
import type { Entry } from "@/lib/dashboard";
import { formatDate, formatEurosExact } from "@/lib/format";

/** Apuntes contables que componen una cifra. */
export const EntriesTable = createDetailTable<Entry>({
  columns: [
    { id: "fecha", label: "Fecha", sort: "fecha", date: true, render: (r) => formatDate(r.fecha), csv: (r) => r.fecha },
    { id: "asiento", label: "Asiento", render: (r) => r.asiento ?? "—", csv: (r) => r.asiento },
    {
      id: "cuenta",
      label: "Cuenta",
      sort: "cuenta",
      render: (r) => (
        <>
          <span className="text-muted-foreground">{r.cuenta_codigo}</span> {r.cuenta}
        </>
      ),
      csv: (r) => `${r.cuenta_codigo ?? ""} ${r.cuenta ?? ""}`.trim(),
    },
    { id: "contacto", label: "Contacto", sort: "contacto", render: (r) => r.contacto ?? "—", csv: (r) => r.contacto },
    { id: "concepto", label: "Concepto", render: (r) => r.concepto ?? "—", csv: (r) => r.concepto },
    { id: "debe", label: "Debe", numeric: true, render: (r) => (Number(r.debe) ? formatEurosExact(r.debe) : ""), csv: (r) => csvAmount(r.debe) },
    { id: "haber", label: "Haber", numeric: true, render: (r) => (Number(r.haber) ? formatEurosExact(r.haber) : ""), csv: (r) => csvAmount(r.haber) },
    { id: "saldo", label: "Saldo", sort: "importe", numeric: true, render: (r) => formatEurosExact(r.saldo), csv: (r) => csvAmount(r.saldo) },
  ],
  defaultHidden: ["asiento"],
  defaultSort: "fecha",
  noun: ["apunte", "apuntes"],
  searchPlaceholder: "Buscar por asiento, cuenta, contacto o concepto",
  rowKey: (r) => r.apunte_id,
  odoo: (r) => ({ url: r.url_odoo, name: r.asiento ?? "el asiento" }),
  total: (id, total) =>
    id === "debe" || id === "haber" || id === "saldo" ? formatEurosExact(String(total[id])) : null,
  load: loadEntries,
});
