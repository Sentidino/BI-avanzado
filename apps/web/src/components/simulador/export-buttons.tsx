"use client";

import { FileSpreadsheet } from "lucide-react";
import { useState } from "react";

import { PrintButton } from "@/components/dashboard/print-button";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { fileSlug, type SimSheet } from "@/lib/simulador-export";

type Props = {
  planName: string;
  /** Periodo del plan en palabras, para la segunda línea de cada hoja. */
  period: string;
  /** Qué se exporta, para el nombre del archivo: «escenario», «comparacion». */
  kind: string;
  /** Las hojas, construidas en el momento de pulsar con lo que hay en pantalla. */
  getSheets: () => SimSheet[];
  /** Si falta, solo sale el botón de Excel (el PDF es la página entera). */
  pdf?: boolean;
  /** Mientras lo que se ve no está al día (el motor aún recalcula), no se exporta. */
  disabled?: boolean;
};

/**
 * Excel y PDF del simulador. Las cifras son las que el motor ya calculó y se ven en pantalla: no se
 * recalcula nada. Cada hoja de Excel y cada página impresa llevan «SIMULACIÓN — NO REAL».
 */
export function SimExportButtons({ planName, period, kind, getSheets, pdf = true, disabled = false }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const exportXlsx = async () => {
    setBusy(true);
    setError(null);
    try {
      const { buildSimWorkbook } = await import("@/lib/simulador-xlsx");
      const today = new Date().toISOString().slice(0, 10);
      const blob = await buildSimWorkbook({ title: planName, subtitle: `${planName} · ${period} · generado el ${formatDate(today)}`, sheets: getSheets() });
      const url = URL.createObjectURL(blob);
      Object.assign(document.createElement("a"), { href: url, download: `simulador-${fileSlug(planName)}-${kind}-${today}.xlsx` }).click();
      URL.revokeObjectURL(url);
    } catch {
      setError("No se ha podido preparar el Excel. Inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <Button type="button" variant="outline" size="sm" className="h-9" onClick={exportXlsx} disabled={busy || disabled} title={disabled ? "Espera a que se recalcule el escenario" : "Descargar un Excel con varias hojas"}>
        <FileSpreadsheet aria-hidden />
        {busy ? "Preparando…" : "Excel"}
      </Button>
      {pdf ? <PrintButton disabled={disabled} /> : null}
      {error ? (
        <span role="alert" className="text-[13px] text-destructive">
          {error}
        </span>
      ) : null}
    </div>
  );
}
