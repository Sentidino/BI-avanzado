import { describe, expect, it } from "vitest";

import { checkAnswer } from "./af2-pregunta";
import { packageSchema, type Af2Package } from "./af2-package";
import { PACKAGE } from "../../test/af2-fixture";

const pkg: Af2Package = packageSchema.parse(PACKAGE);

/** Una respuesta de Claude válida sobre el paquete; cada prueba cambia una sola cosa. */
const answer = (changes: Record<string, unknown> = {}) => ({
  estado: "partial",
  respuesta: { texto: "El colchón más bajo sería {base_min}, en {base_argmin}.", ids_hechos: ["base_min", "base_argmin"] },
  limitaciones: ["Sin líneas de crédito no se conoce la liquidez con financiación."],
  aclaracion: null,
  ...changes,
});

const clarify = {
  pregunta: "¿Qué importe tiene el cobro grande y en qué fecha entra?",
  por_que: "Según cuándo entre, la caja de esa semana cambia.",
  desbloquea: "Se podrá calcular la semana de la primera caída.",
  opciones: [{ etiqueta: "Importe del cobro", tipo: "importe" }, { etiqueta: "Fecha de abono", tipo: "fecha" }],
};

const errorsOf = (input: unknown) => {
  const checked = checkAnswer(input, pkg);
  return checked.ok ? [] : checked.errors;
};

describe("comprobación de una respuesta libre", () => {
  it("acepta una respuesta con marcadores y resuelve sus cifras con el valor del motor", () => {
    const checked = checkAnswer(answer(), pkg);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.value.texto).toMatch(/^El colchón más bajo sería −130\.000,00\s€, en Semana 1\.$/);
    expect(checked.value.fact_ids).toEqual(["base_min", "base_argmin"]);
    expect(checked.value.aclaracion).toBeNull();
  });

  it("una aclaración va si y solo si la respuesta es clarify", () => {
    expect(errorsOf(answer({ estado: "clarify", aclaracion: null })).join(" ")).toMatch(/clarify/);
    expect(errorsOf(answer({ aclaracion: clarify })).join(" ")).toMatch(/clarify/);
    const checked = checkAnswer(answer({ estado: "clarify", aclaracion: clarify }), pkg);
    expect(checked.ok).toBe(true);
  });

  it("no se da por completa una respuesta si el análisis está parcial", () => {
    expect(errorsOf(answer({ estado: "ok" })).join(" ")).toMatch(/incompleto/);
  });

  it("una cifra escrita a mano se rechaza, también en la aclaración", () => {
    expect(errorsOf(answer({ respuesta: { texto: "El colchón es −130000 €.", ids_hechos: ["base_min"] } })).join(" ")).toMatch(/a mano/);
    expect(errorsOf(answer({ estado: "clarify", aclaracion: { ...clarify, pregunta: "¿Cobras 40000 el día 20?" } })).join(" ")).toMatch(/sin cifras/);
  });

  it("un marcador solo usa hechos citados, con valor, del análisis", () => {
    expect(errorsOf(answer({ respuesta: { texto: "Déficit {base_min}.", ids_hechos: ["base_argmin"] } })).join(" ")).toMatch(/no está entre los hechos citados/);
    expect(errorsOf(answer({ respuesta: { texto: "Línea {linea_disponible}.", ids_hechos: ["linea_disponible"] } })).join(" ")).toMatch(/no tiene dato/);
    expect(errorsOf(answer({ respuesta: { texto: "Otro.", ids_hechos: ["cifra_inventada"] } })).join(" ")).toMatch(/cifra_inventada/);
  });

  it("las opciones de aclaración son una, dos o tres; nunca más", () => {
    const four = { ...clarify, opciones: [1, 2, 3, 4].map((n) => ({ etiqueta: `Opción ${n}`, tipo: "opcion" })) };
    expect(errorsOf(answer({ estado: "clarify", aclaracion: four })).length).toBeGreaterThan(0);
  });
});
