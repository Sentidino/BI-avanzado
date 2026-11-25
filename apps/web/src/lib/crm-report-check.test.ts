import { describe, expect, it } from "vitest";

import { checkReportAi, reportAiSchema, reportRefs, type ReportAi } from "./crm-report-check";

const report = {
  tablas: [
    { id: "puente", filas: [{ concepto: "Salidas por cambio de fecha", importe: "-80000.00", ponderado: "-40000.00" }] },
    { id: "movimientos", filas: [{ oportunidad_id: 1, oportunidad: "Reforma", variacion: "-80000.00", cambios_de_fecha: 3, probabilidad_antes: "0.5000" }] },
  ],
  comerciales: [{ id: 7 }],
};
const refs = reportRefs(report);
const context = { corte: "2027-02-15", refs, comerciales: [7], data: { tablas: report.tablas } };

const GOOD: ReportAi = reportAiSchema.parse({
  resumen: "Febrero pierde 80.000 € de cartera por un aplazamiento. El ponderado cae 40.000 €. El trimestre no cambia.",
  destacados: [{ texto: "La reforma pasa a marzo; su cierre se ha movido 3 veces y tenía un 50 % de probabilidad.", evidencias: ["oportunidad:1", "tabla:movimientos"] }],
  acciones: [{ accion: "Confirmar el nuevo hito con el comprador.", responsable_id: 7, fecha_propuesta: "2027-02-17", resultado_buscado: "Fecha de decisión confirmada.", evidencias: ["oportunidad:1"] }],
  decision: "Mantener la reforma fuera del compromiso de febrero.",
  limitaciones: [],
});

describe("checkReportAi", () => {
  it("un comentario con cifras de las tablas pasa", () => {
    expect(refs).toEqual(["tabla:puente", "tabla:movimientos", "oportunidad:1", "comercial:7"]);
    expect(checkReportAi(GOOD, context)).toEqual([]);
  });
  it("rechaza cifras inventadas, más de tres frases, referencias y responsables que no existen y fechas no viables", () => {
    const bad: ReportAi = {
      ...GOOD,
      resumen: "Uno. Dos. Tres. Cuatro con 95.000 €.",
      destacados: [{ texto: "Sube un 12 %.", evidencias: ["oportunidad:99"] }],
      acciones: [{ ...GOOD.acciones[0]!, responsable_id: 8, fecha_propuesta: "2027-02-20" }],
    };
    const errors = checkReportAi(bad, context).join(" | ");
    for (const piece of ["más de tres frases", "95.000 €", "12 %", "oportunidad:99", "responsable 8", "fin de semana"]) expect(errors).toContain(piece);
  });
  it("una fecha igual al corte no vale", () => {
    expect(checkReportAi({ ...GOOD, acciones: [{ ...GOOD.acciones[0]!, fecha_propuesta: "2027-02-15" }] }, context)[0]).toContain("no es posterior");
  });
});

describe("reportAiSchema", () => {
  it("como mucho tres destacados y cinco acciones, sin claves de más", () => {
    expect(reportAiSchema.safeParse({ ...GOOD, destacados: Array(4).fill(GOOD.destacados[0]) }).success).toBe(false);
    expect(reportAiSchema.safeParse({ ...GOOD, acciones: Array(6).fill(GOOD.acciones[0]) }).success).toBe(false);
    expect(reportAiSchema.safeParse({ ...GOOD, tablas: [] }).success).toBe(false);
  });
});

describe("cifras de los informes de previsión de cierre, ganadas, origen y velocidad", () => {
  // Nombres de campo y valores como los devuelve el motor: tantos por uno y euros como texto.
  const data = {
    tablas: [
      {
        id: "resumen",
        filas: [
          {
            periodo: "Este periodo",
            tasa: "0.3333",
            tasa_valor: "0.6667",
            importe_ganado: "10000.00",
            importe_velocidad_dia: "666.67",
            ciclo_dias: 30,
            tasa_24h: "0.8000",
            probabilidad_historica: "0.7500",
            a_oportunidad: "0.4500",
            peso: "0.5000",
            cobertura: "0.4750",
          },
        ],
      },
    ],
  };
  const check = (resumen: string) => checkReportAi({ ...GOOD, resumen, destacados: [], acciones: [] }, { ...context, data });

  it("acepta las cifras que están en las tablas, cada una en su unidad", () => {
    expect(check("La tasa de cierre es del 33,33 %, del 66,67 % en importe, con 10.000 € ganados y 30 días de ciclo.")).toEqual([]);
    expect(check("Entran 666,67 € al día y el 80 % se responde en 24 h; el 45 % pasa a oportunidad.")).toEqual([]);
    expect(check("La histórica es del 75 %, pesa un 50 % y cubre el 47,5 % del objetivo.")).toEqual([]);
  });

  it("rechaza una cifra que no está o que está en otra unidad", () => {
    expect(check("La tasa de cierre es del 40 %.")[0]).toMatch(/40 %/);
    // 30 son días de ciclo, no un porcentaje; 0,67 es una tasa, no euros.
    expect(check("El ciclo es del 30 %.")[0]).toMatch(/30 %/);
    expect(check("La tasa por importe es de 0,67 €.")[0]).toMatch(/0,67 €/);
  });
});
