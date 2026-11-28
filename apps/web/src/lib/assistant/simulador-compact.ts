/**
 * Lo que la ayuda con Claude ve del simulador (SIM-7b): el plan, el escenario con sus palancas, los
 * escenarios guardados y su comparación, ya reducidos a lo que hace falta para explicarlos. Sin acceso
 * a datos para poder probarlo.
 *
 * Aquí **no se calcula nada** (regla 3 de CLAUDE.md): cada cifra, diferencia y efecto es el que
 * devolvió el motor. Se reordena, se quitan las gráficas y las cuentas de sensibilidad, y se deja el
 * texto decimal tal cual, que es lo que luego comprueba el verificador de cifras.
 */
import type { Lab } from "@/lib/simulador-lab";
import type { Compare, ScenarioList } from "@/lib/simulador-scenarios";

type Run = Lab["base"];

const run = (value: Run) => ({
  indicadores: value.indicadores,
  alertas: value.alertas.map((alert) => alert.texto),
  meses: value.meses.map((mes, index) => ({
    mes,
    ventas: value.pyg.ventas[index] ?? null,
    resultado: value.pyg.resultado[index] ?? null,
    caja_al_final_del_mes: value.caja.caja_final[index] ?? null,
  })),
});

/**
 * El plan simulado sin tocar nada y, si hay palancas, el escenario, lo que cambia y qué palanca
 * explica cuánto. `applied` son las palancas que se probaron, para que Claude pueda citarlas.
 */
export function compactSimLab(lab: Lab, applied: Record<string, unknown> | null, kind: "actual" | "hipotesis" | null): Record<string, unknown> {
  const moved = applied !== null && Object.keys(applied).length > 0;
  return {
    etiqueta: lab.etiqueta,
    plan: {
      anio: lab.plan.anio,
      mes_de_inicio: lab.plan.mes_inicio,
      meses: lab.plan.horizonte,
      lineas_de_venta: lab.plan.ventas.map((line) => line.nombre),
      puestos: lab.plan.puestos.map((position) => position.nombre),
      dias_de_cobro: lab.plan.dias_cobro,
      dias_de_pago: lab.plan.dias_pago,
    },
    avisos_del_plan: lab.avisos,
    plan_simulado_sin_palancas: run(lab.base),
    ...(moved
      ? {
          // Una hipótesis la pidió Claude y no está guardada; la actual es lo que el usuario tiene movido.
          escenario: kind === "hipotesis" ? "hipotesis_probada_no_guardada" : "palancas_que_el_usuario_tiene_movidas_ahora",
          palancas_aplicadas: applied,
          escenario_simulado: run(lab.escenario),
          diferencias_frente_al_plan: lab.diferencias,
          efecto_de_cada_palanca: lab.descomposicion.efectos.map((effect) => ({ palanca: effect.etiqueta, efecto_en_el_resultado: effect.efecto_resultado, efecto_en_la_caja_final: effect.efecto_caja_final })),
        }
      : { escenario: "sin_palancas_movidas: el escenario es igual que el plan" }),
    nota: "Simulación, no real. Quedan fuera el IVA, el impuesto por tramos, las existencias y las retenciones.",
  };
}

const summary = (value: ScenarioList["escenarios"][number]["resultado_guardado"]) => ({
  ventas_total: value.ventas_total,
  resultado_total: value.resultado_total,
  caja_minima: value.caja_minima,
  caja_final: value.caja_final,
  meses_en_deficit: value.meses_en_deficit,
});

export function compactSimScenarios(list: ScenarioList): Record<string, unknown> {
  return {
    maximo_por_plan: list.maximo,
    escenarios_guardados: list.escenarios.map((scenario) => ({
      id: scenario.id,
      nombre: scenario.nombre,
      palancas: scenario.palancas,
      vigente: scenario.vigente,
      // Son las cifras de cuando se guardó: si no está vigente, el plan ha cambiado desde entonces.
      resultado_guardado: summary(scenario.resultado_guardado),
      guardado: scenario.creado,
    })),
    nota: list.escenarios.length === 0 ? "No hay escenarios guardados en este plan." : "Un escenario no vigente se guardó con una versión anterior del plan: sus cifras guardadas son de entonces. Para cifras de hoy, usa `comparar`.",
  };
}

export function compactSimCompare(compare: Compare): Record<string, unknown> {
  return {
    etiqueta: compare.etiqueta,
    nota: "Todos recalculados hoy con el plan actual. Las diferencias son frente a la primera columna.",
    columnas: compare.columnas.map((column, index) => ({
      id: column.id,
      nombre: column.nombre,
      es_la_referencia: index === 0,
      guardado_con_el_plan_actual: column.vigente,
      palancas: column.palancas,
      indicadores: summary(column.indicadores),
      diferencias_frente_a_la_primera: column.diferencias,
    })),
  };
}
