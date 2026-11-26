"use client";

import { BridgeChart, type BridgeStep } from "@/components/cashflow/charts";
import { ChartCard, LegendItem } from "@/components/cashflow/chart-card";
import { formatEurosExact } from "@/lib/format";

const NOTES: Record<string, string> = {
  inicio: "Margen bruto (ventas menos coste de ventas contabilizado) de los 12 meses anteriores.",
  volumen: "Efecto de vender más o menos unidades en total, con la mezcla y los márgenes unitarios anteriores.",
  mezcla: "Efecto de vender más de los productos de más margen unitario o de los de menos.",
  precio: "Efecto de cambiar el precio medio de cada producto, con las cantidades actuales.",
  coste_unitario: "Efecto de cambiar el coste de ventas por unidad de cada producto, con las cantidades actuales.",
  nuevos: "Productos que no se vendían en el periodo anterior.",
  retirados: "Productos que ya no se venden.",
  sin_coste: "Productos sin coste de ventas vinculado en algún periodo: su margen no es fiable y no se reparte en efectos.",
  no_comparables: "Productos con cantidad nula o negativa en algún periodo.",
  sin_producto: "Apuntes de ventas o de coste sin producto.",
  residuo: "Diferencia de redondeo a céntimos, aparte para que el puente cierre exactamente.",
  fin: "Margen bruto de los últimos 12 meses.",
};

/** Puente de margen entre dos periodos. El motor da los efectos ya calculados: aquí solo se dibujan. */
export function MarginBridge({ steps, moneda }: { steps: BridgeStep[]; moneda: string | null }) {
  return (
    <ChartCard
      title="Del margen del año anterior al de este año"
      description={`Volumen, mezcla, precio y coste unitario de los productos con coste vinculado; los demás bloques aparte. Importes en ${moneda ?? "la moneda de la empresa"}.`}
      legend={
        <>
          <LegendItem color="var(--chart-positive)" label="Suma margen" />
          <LegendItem color="var(--chart-negative)" label="Resta margen" />
          <LegendItem color="var(--chart-total)" label="Total del periodo" />
        </>
      }
      table={{
        columns: ["Concepto", "Importe"],
        rows: steps.map((step) => [step.tipo === "paso" ? `   ${step.nombre}` : step.nombre.toUpperCase(), formatEurosExact(step.valor)]),
      }}
    >
      <BridgeChart steps={steps} notes={NOTES} label="Puente de margen" effects={{ positive: "Suma margen", negative: "Resta margen" }} />
    </ChartCard>
  );
}
