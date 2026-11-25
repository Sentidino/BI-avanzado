import { describe, expect, it } from "vitest";

import { checkInput, checkOutput, inputSchema, isLinkedinUrl, outputSchema, type LinkedinInput, type LinkedinOutput } from "./linkedin-check";

const INPUT: LinkedinInput = inputSchema.parse({
  autor_id: 1,
  publico: "Gerencia de obradores",
  sector: "Alimentación",
  objetivo: "abrir_conversacion",
  tema: "Pedidos de última hora",
  pregunta_mercado: "",
  hechos: "",
  hechos_autorizados: false,
  longitud: "media",
});

const draft = (enfoque: string, texto: string, pregunta: string) => ({ enfoque, texto_publicable: texto, formato: "Texto", pregunta_final: pregunta, hechos_utilizados: [] });

/** Los tres ejemplos del documento, recortados. */
const OUTPUT: LinkedinOutput = outputSchema.parse({
  autor: "Eugenia",
  publico: "Gerencia de obradores",
  objetivo: "Abrir conversación",
  borradores: [
    draft("abrir_conversacion", "Si una cadena os pide mañana 200 bandejas más, ¿quién puede decirle a qué hora estarán listas?\n\nEn vuestro caso, ¿qué dato cuesta más conseguir cuando entra un pedido de última hora?", "¿Qué dato cuesta más conseguir cuando entra un pedido de última hora?"),
    draft("criterio_practico", "Hay una pregunta que me gusta para revisar una propuesta importante.\n\n¿Qué os ayuda a distinguir una propuesta que avanza de otra que sigue abierta por inercia?", "¿Qué os ayuda a distinguir una propuesta que avanza de otra que sigue abierta por inercia?"),
    draft("pregunta_operativa", "Una ruta puede entregar todos los pedidos y aun así dejar poco margen.\n\n¿Registráis el motivo de la segunda visita?", "¿Registráis el motivo de la segunda visita?"),
  ],
  indice_recomendado: 0,
  motivo: "Situación reconocible y pregunta fácil de contestar.",
  metrica_de_resultado: "Conversaciones comerciales iniciadas desde los comentarios.",
});

describe("checkInput", () => {
  it("importes y porcentajes solo en hechos autorizados", () => {
    expect(checkInput(INPUT)).toEqual([]);
    expect(checkInput({ ...INPUT, tema: "Cómo ahorrar 12.000 € al año" })[0]).toContain("12.000 €");
    expect(checkInput({ ...INPUT, hechos: "Redujimos un 30 % las segundas visitas." })[0]).toContain("autorizados");
    expect(checkInput({ ...INPUT, hechos: "Redujimos un 30 % las segundas visitas.", hechos_autorizados: true })).toEqual([]);
  });
});

describe("checkOutput", () => {
  it("los ejemplos del documento pasan", () => {
    expect(checkOutput(OUTPUT, INPUT)).toEqual([]);
  });
  it("rechaza enfoques repetidos, textos largos, preguntas que no están en el texto, arranques genéricos y cifras sin hecho autorizado", () => {
    const [a, b, c] = OUTPUT.borradores;
    const bad: LinkedinOutput = {
      ...OUTPUT,
      borradores: [
        { ...a!, texto_publicable: `En la era digital todo cambia. ${a!.texto_publicable}` },
        { ...b!, enfoque: "abrir_conversacion", texto_publicable: "x".repeat(1400) },
        { ...c!, texto_publicable: "Bajamos un 40 % las segundas visitas. Fin.", pregunta_final: "¿Lo medís?" },
      ],
    };
    const errors = checkOutput(bad, INPUT).join(" | ");
    for (const piece of ["enfoques distintos", "1400 caracteres", "debe formar parte", "introducción genérica", "40 %"]) expect(errors).toContain(piece);
  });
  it("una cifra de los hechos autorizados sí vale", () => {
    const input = { ...INPUT, hechos: "Redujimos un 30 % las segundas visitas.", hechos_autorizados: true };
    const [a, b, c] = OUTPUT.borradores;
    const withFact = { ...OUTPUT, borradores: [a!, b!, { ...c!, texto_publicable: `Redujimos un 30 % las segundas visitas.\n\n${c!.pregunta_final}`, hechos_utilizados: ["30 % menos de segundas visitas"] }] };
    expect(checkOutput(withFact, input)).toEqual([]);
  });
});

describe("isLinkedinUrl", () => {
  it("solo enlaces https de linkedin.com", () => {
    expect(isLinkedinUrl("https://www.linkedin.com/posts/eugenia_123")).toBe(true);
    expect(isLinkedinUrl("http://www.linkedin.com/posts/x")).toBe(false);
    expect(isLinkedinUrl("https://linkedin.com.evil.example/x")).toBe(false);
    expect(isLinkedinUrl("javascript:alert(1)")).toBe(false);
  });
});
