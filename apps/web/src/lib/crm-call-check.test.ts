import { describe, expect, it } from "vitest";

import { allowedNumbers, checkPrep, evidenceRefs, figureAllowed, figuresIn, prepSchema, type CallPrep } from "./crm-call-check";

const data = {
  oportunidad_seleccionada: { importe: "520000.00", probabilidades: { oportunidad: "99.1", historica: { tasa: "0.7059", n: 17 } } },
  registros: { actividad: { vencidas: [{ id: 11, dias_vencida: 13 }] } },
};

const PREP: CallPrep = prepSchema.parse({
  resultado_principal: "acceso_decisor",
  objetivo: "Averiguar si el proyecto sigue activo y con quién revisar la documentación.",
  lectura_de_claude: "La tarea de planos venció hace 13 días. Los 520.000 € quedan fuera de la previsión fechada.",
  antes_de_marcar: ["Consta 99,1 % en la oportunidad y un 70,59 % histórico del equipo (n = 17)."],
  canal_previo: "Buenos días, quería consultar con quién puedo revisar los planos.",
  apertura_literal: "Gracias por atenderme. Quería entender en qué punto está el proyecto.",
  preguntas: [{ momento: "Interlocutor", pregunta: "¿Quién coordina ahora el proyecto?" }],
  objeciones_posibles: [{ si_dice: "Está parado.", respuesta: "¿De qué decisión depende que se reactive?" }],
  cierre_literal: "¿Te parece que fijemos un día para recibir los planos?",
  siguiente_paso: { propuesta: "Recibir la documentación.", fecha_propuesta: "2026-11-25" },
  alternativa_sin_avance: "¿Cuándo tendría sentido retomarlo?",
  registrar_despues: ["Interlocutor y función."],
  revisar_forecast: "Fecha de decisión del comprador.",
  riesgos: [{ senal: "Seguimiento vencido.", interpretacion: "Puede haber cambiado el interlocutor.", pregunta: "¿Quién lleva hoy el proyecto?" }],
  evidencias: ["ficha", "actividad:11"],
  limitaciones: [],
});

const context = {
  corte: "2026-11-21",
  canales: { telefono: false },
  refs: evidenceRefs({ actividad: { vencidas: [{ id: 11 }], pendientes: [], realizadas: [] }, ficha: { presupuestos: [] }, candidatos: [{ id: 3 }] }),
  data,
};

describe("figuresIn", () => {
  it("lee importes, porcentajes y días en formato español", () => {
    expect(figuresIn("Los 520.000 € y el 70,59 % en 13 días").map((f) => [f.value, f.decimals, f.unit])).toEqual([
      [520000, 0, "euros"],
      [70.59, 2, "porcentaje"],
      [13, 0, "dias"],
    ]);
  });
  it("no confunde fechas ni cifras sin unidad", () => {
    expect(figuresIn("El 25 de noviembre, n = 17, una llamada de diez minutos")).toEqual([]);
  });
});

describe("figureAllowed", () => {
  const allowed = allowedNumbers(data);
  it("acepta las cifras de los datos y su redondeo", () => {
    for (const text of ["520.000 €", "99,1 %", "99 %", "70,59 %", "71 %", "13 días"]) {
      expect(figureAllowed(figuresIn(text)[0]!, allowed), text).toBe(true);
    }
  });
  it("rechaza cifras inventadas", () => {
    // 13 son días, no un porcentaje; 17 es la n, no días.
    for (const text of ["500.000 €", "80 %", "70,5 %", "20 días", "13 %", "17 días", "13 €"]) {
      expect(figureAllowed(figuresIn(text)[0]!, allowed), text).toBe(false);
    }
  });
});

describe("checkPrep", () => {
  it("un guion correcto pasa", () => {
    expect(checkPrep(PREP, context)).toEqual([]);
  });
  it("señala cifras inventadas, referencias que no existen, fechas no viables y falta de canal previo", () => {
    const bad = {
      ...PREP,
      lectura_de_claude: "Con un descuento del 15 % cerraría 450.000 €.",
      evidencias: ["ficha", "actividad:99"],
      siguiente_paso: { propuesta: "Reunión.", fecha_propuesta: "2026-11-28" },
      canal_previo: null,
    };
    const errors = checkPrep(bad, context);
    expect(errors).toHaveLength(4);
    expect(errors[0]).toContain("15 %");
    expect(errors[0]).toContain("450.000 €");
    expect(errors[1]).toContain("actividad:99");
    expect(errors[2]).toContain("fin de semana");
    expect(errors[3]).toContain("canal_previo");
  });
  it("una fecha anterior o igual al corte no vale", () => {
    expect(checkPrep({ ...PREP, siguiente_paso: { propuesta: "x", fecha_propuesta: "2026-11-21" } }, context)[0]).toContain("no es posterior");
  });
});

describe("prepSchema", () => {
  it("rechaza más de cuatro preguntas y claves de más", () => {
    const preguntas = Array.from({ length: 5 }, (_, i) => ({ momento: "m", pregunta: `p${i}` }));
    expect(prepSchema.safeParse({ ...PREP, preguntas }).success).toBe(false);
    expect(prepSchema.safeParse({ ...PREP, importe_estimado: "1" }).success).toBe(false);
  });
});
