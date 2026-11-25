"use client";

import { BridgeChart, type BridgeStep } from "@/components/cashflow/charts";
import { ChartCard, LegendItem } from "@/components/cashflow/chart-card";
import { formatEurosExact } from "@/lib/format";

const NOTES: Record<string, string> = {
  inicio: "Ingresos de explotación publicados en los 12 meses anteriores, sin IVA.",
  volumen: "Efecto de vender más o menos unidades en total, a la mezcla y los precios del periodo anterior.",
  mezcla: "Efecto de vender más de los productos caros o de los baratos, con el volumen actual y los precios anteriores.",
  precio: "Efecto de cambiar el precio medio de cada producto, con las cantidades actuales.",
  nuevos: "Productos que no se vendían en el periodo anterior.",
  retirados: "Productos que ya no se venden.",
  no_comparables: "Productos con cantidad nula o negativa en algún periodo (por ejemplo, devoluciones netas).",
  sin_producto: "Ventas contabilizadas sin producto: servicios, asientos manuales.",
  residuo: "Diferencia de redondeo a céntimos. Se muestra aparte para que el puente cierre exactamente.",
  fin: "Ingresos de explotación publicados en los últimos 12 meses, sin IVA.",
};

/** Puente de ventas entre dos periodos. El motor da los efectos ya calculados: aquí solo se dibujan. */
export function SalesBridge({ steps, moneda }: { steps: BridgeStep[]; moneda: string | null }) {
  return (
    <ChartCard
      title="De las ventas del año anterior a las de este año"
      description={`Volumen, mezcla y precio de los productos comparables; los demás bloques aparte. Importes en ${moneda ?? "la moneda de la empresa"}.`}
      legend={
        <>
          <LegendItem color="var(--chart-positive)" label="Suma ventas" />
          <LegendItem color="var(--chart-negative)" label="Resta ventas" />
          <LegendItem color="var(--chart-total)" label="Total del periodo" />
        </>
      }
      table={{
        columns: ["Concepto", "Importe"],
        rows: steps.map((step) => [step.tipo === "paso" ? `   ${step.nombre}` : step.nombre.toUpperCase(), formatEurosExact(step.valor)]),
      }}
    >
      <BridgeChart steps={steps} notes={NOTES} label="Puente de ventas" effects={{ positive: "Suma ventas", negative: "Resta ventas" }} />
    </ChartCard>
  );
}
