"use client";

import { FileSpreadsheet } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { SheetCell, SheetColumn } from "@/lib/xlsx";

/** Descarga una tabla ya calculada como Excel. Las cifras son las de la pantalla: no recalcula nada. */
export function ExportButton({ name, sheet, columns, rows, label = "Excel" }: { name: string; sheet: string; columns: SheetColumn[]; rows: SheetCell[][]; label?: string }) {
  const [busy, setBusy] = useState(false);
  const exportXlsx = async () => {
    setBusy(true);
    try {
      const { buildWorkbook } = await import("@/lib/xlsx");
      const url = URL.createObjectURL(await buildWorkbook(sheet, columns, rows));
      Object.assign(document.createElement("a"), { href: url, download: `${name}.xlsx` }).click();
      URL.revokeObjectURL(url);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button type="button" variant="outline" size="sm" className="h-9 print:hidden" onClick={exportXlsx} disabled={busy}>
      <FileSpreadsheet aria-hidden />
      {busy ? "Preparando…" : label}
    </Button>
  );
}
