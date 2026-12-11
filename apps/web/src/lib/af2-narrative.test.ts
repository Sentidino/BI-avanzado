import { describe, expect, it } from "vitest";

import { shown, type Explanation } from "./af2-explanation";
import { templateExplanation, verifyDraft } from "./af2-narrative";
import { packageSchema, type Af2Package } from "./af2-package";

const plain = (text: string) => text.replace(/[  ]/g, " ");

const PACKAGE = {
  run_id: "5f0c2f6e-6a7b-4a8e-9f0a-1b2c3d4e5f60",
  plantilla: "weekly_liquidity",
  version_plantilla: "1",
  informe: "I05",
  estado: "partial",
  perimetro: { tipo: "company", empresa_id: 1, empresa: "Empresa Demo" },
  corte: "2026-12-10",
  moneda: "EUR",
  sincronizado: "2026-12-10T07:30:00+00:00",
  parametros: {},
  periodo_comparable: null,
  fuentes: ["Odoo: saldo contable de caja y bancos"],
  conciliacion: "no_medida",
  supuestos_version: "base",
  hechos: [
    { id: "caja_utilizable", etiqueta: "Caja utilizable al corte", valor: "20000.00", unidad: "moneda", naturaleza: "observado", fecha: "2026-12-10", comparacion: null, cobertura: null, evidencias: ["saldo_bancos"] },
    { id: "base_min", etiqueta: "Menor colchón sobre la reserva (base)", valor: "-130000.00", unidad: "moneda", naturaleza: "estimado", fecha: "2026-12-17", comparacion: null, cobertura: null, evidencias: ["calendario"] },
    { id: "base_argmin", etiqueta: "Semana del menor colchón (base)", valor: "1", unidad: "semanas", naturaleza: "estimado", fecha: "2026-12-17", comparacion: null, cobertura: null, evidencias: ["calendario"] },
    { id: "linea_disponible", etiqueta: "Línea de crédito disponible", valor: null, unidad: "moneda", naturaleza: "observado", fecha: "2026-12-10", comparacion: null, cobertura: null, evidencias: [] },
  ],
  series: [
    { id: "holgura_base", etiqueta: "Colchón sobre la reserva (base)", grano: "semana", eje: "Semana", unidad: "moneda", escenario: "base", puntos: [{ x: "2026-12-17", etiqueta: "Semana 1", valor: "-130000.00", estado: "previsto" }] },
  ],
  graficas: [{ id: "headroom_by_week", tipo: "lineas", titulo: "Colchón semanal sobre la reserva", series: ["holgura_base"], umbral: "0.00", umbral_etiqueta: "Reserva operativa cubierta" }],
  evidencias: [
    { id: "saldo_bancos", tipo: "consulta", etiqueta: "Saldo contable de caja y bancos", referencia: {} },
    { id: "calendario", tipo: "consulta", etiqueta: "Cobros y pagos previstos", referencia: {} },
  ],
  limitaciones: [{ codigo: "sin_lineas_de_credito", mensaje: "Faltan las líneas de crédito: se da la caja antes de financiación.", afecta: ["linea_disponible"], detalle: null }],
  huella: "a".repeat(64),
  creado: "2026-12-10T08:00:00+00:00",
};

const pkg: Af2Package = packageSchema.parse(PACKAGE);

/** Una explicación de Claude válida sobre el paquete; cada prueba cambia una sola cosa. */
const draft = (changes: Record<string, unknown> = {}) => ({
  respuesta: { texto: "Sí, el colchón baja de la reserva en la {base_argmin}.", ids_hechos: ["base_argmin"] },
  hechos: [{ texto: "El mayor déficit sobre la reserva es {base_min}.", ids_hechos: ["base_min"], ids_evidencias: ["calendario"] }],
  hipotesis: [],
  acciones: [],
  limitaciones: ["Faltan las líneas de crédito."],
  grafica: "headroom_by_week",
  pie_grafica: "Mira dónde la línea cruza la reserva.",
  pregunta_siguiente: null,
  ...changes,
});

const errorsOf = (input: unknown) => {
  const checked = verifyDraft(input, pkg);
  return checked.ok ? [] : checked.errors;
};

describe("verificación de la explicación de Claude", () => {
  it("acepta una explicación con marcadores y resuelve cada cifra con el valor del motor", () => {
    const checked = verifyDraft(draft(), pkg);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    const [answer, fact] = checked.value.afirmaciones;
    expect(plain(fact!.texto)).toBe("El mayor déficit sobre la reserva es −130.000,00 €.");
    expect(answer!.texto).toBe("Sí, el colchón baja de la reserva en la Semana 1.");
    expect(answer!.veredicto).toBe("pass");
    expect(fact!.tipo).toBe("estimado");
    expect(checked.value.grafica).toBe("headroom_by_week");
  });

  it("rechaza una cifra escrita a mano: el modelo no calcula", () => {
    const errors = errorsOf(draft({ hechos: [{ texto: "El mayor déficit es de 130000 €.", ids_hechos: ["base_min"], ids_evidencias: [] }] }));
    expect(errors.join(" ")).toMatch(/solo con marcadores/);
  });

  it("un marcador solo puede usar un hecho citado en ese mismo texto", () => {
    const errors = errorsOf(draft({ hechos: [{ texto: "Déficit: {base_min}.", ids_hechos: ["caja_utilizable"], ids_evidencias: [] }] }));
    expect(errors.join(" ")).toMatch(/\{base_min\} no está entre los hechos citados/);
  });

  it("un hecho sin dato no se afirma como cifra", () => {
    const errors = errorsOf(draft({ hechos: [{ texto: "La línea es {linea_disponible}.", ids_hechos: ["linea_disponible"], ids_evidencias: [] }] }));
    expect(errors.join(" ")).toMatch(/no tiene dato; di que falta/);
  });

  it("las referencias que el análisis no tiene se rechazan", () => {
    expect(errorsOf(draft({ hechos: [{ texto: "Texto.", ids_hechos: ["cifra_inventada"], ids_evidencias: [] }] })).join(" ")).toMatch(/«cifra_inventada» no existe|el hecho «cifra_inventada» no está/);
    expect(errorsOf(draft({ hechos: [{ texto: "Texto.", ids_hechos: ["base_min"], ids_evidencias: ["extracto_inventado"] }] })).join(" ")).toMatch(/extracto_inventado/);
  });

  it("la gráfica y su frase van juntas, y la gráfica tiene que existir en el análisis", () => {
    expect(errorsOf(draft({ grafica: "otra_grafica" })).join(" ")).toMatch(/no es de este análisis/);
    expect(errorsOf(draft({ pie_grafica: null })).join(" ")).toMatch(/o las dos o ninguna/);
  });

  it("el esquema es cerrado: una clave que no está en él se rechaza", () => {
    expect(errorsOf({ ...draft(), estado: "ok" }).join(" ")).toMatch(/explicación|estado|Unrecognized/i);
  });

  it("cada texto tiene su límite: uno que lo supera no pasa", () => {
    expect(errorsOf(draft({ limitaciones: ["x".repeat(301)] })).join(" ")).toMatch(/limitaciones|301|300|too_big|demasiado/i);
  });

  it("una hipótesis lleva su comprobación y se marca como hipótesis", () => {
    const checked = verifyDraft(
      draft({ hipotesis: [{ texto: "Quizá el cobro se retrase.", ids_base: ["base_min"], comprobacion: "La fecha de abono del cliente." }] }),
      pkg,
    );
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    const hypothesis = checked.value.afirmaciones.find((item) => item.seccion === "hypothesis");
    expect(hypothesis?.tipo).toBe("hipotesis");
    expect(hypothesis?.texto).toContain("Comprobación: La fecha de abono del cliente.");
  });

  it("una acción sin impacto medido queda como pendiente de simular", () => {
    const checked = verifyDraft(
      draft({ acciones: [{ texto: "Confirmar el cobro.", responsable: "Tesorería", plazo: "Esta semana", impacto_hecho: null, condicion: "Fecha de abono pendiente." }] }),
      pkg,
    );
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    const action = checked.value.afirmaciones.find((item) => item.seccion === "action");
    expect(action?.fact_ids).toEqual([]);
    expect(action?.tipo).toBe("hipotesis");
  });
});

describe("explicación de plantilla", () => {
  it("usa solo los hechos del análisis y pasa la misma comprobación", () => {
    const explanation = templateExplanation(pkg, "Sin IA.");
    expect(explanation.fuente).toBe("plantilla");
    expect(explanation.aviso).toBe("Sin IA.");
    const answer = shown(explanation, "answer")[0];
    expect(plain(answer!.texto)).toBe("El colchón más bajo sobre la reserva sería −130.000,00 €, en Semana 1.");
    // Lo que no tiene dato no se enseña como cifra.
    expect(shown(explanation, "fact").map((item) => item.fact_ids[0])).not.toContain("linea_disponible");
    expect(shown(explanation, "limit")[0]?.texto).toBe("Faltan las líneas de crédito: se da la caja antes de financiación.");
  });

  it("sin dato de colchón, dice que no se puede saber y no inventa una semana", () => {
    const noData = packageSchema.parse({
      ...PACKAGE,
      hechos: PACKAGE.hechos.map((item) => (item.id === "base_min" ? { ...item, valor: null } : item)),
    });
    const explanation = templateExplanation(noData, null);
    expect(shown(explanation, "answer")[0]?.texto).toMatch(/no se puede saber cuándo podría faltar dinero/);
    expect(shown(explanation, "fact").flatMap((item) => item.fact_ids)).not.toContain("base_min");
  });
});

describe("lo que se enseña de una explicación", () => {
  it("solo muestra lo que ha pasado la revisión", () => {
    const explanation: Explanation = {
      fuente: "ia",
      aviso: null,
      estado: "partial",
      grafica: null,
      afirmaciones: [
        { seccion: "fact", tipo: "observado", texto: "Uno.", fact_ids: [], evidence_ids: [], veredicto: "pass", motivo: null },
        { seccion: "fact", tipo: "estimado", texto: "Dos.", fact_ids: [], evidence_ids: [], veredicto: "insufficient", motivo: "No lo sostiene ningún dato." },
      ],
    };
    expect(shown(explanation, "fact").map((item) => item.texto)).toEqual(["Uno."]);
  });
});
