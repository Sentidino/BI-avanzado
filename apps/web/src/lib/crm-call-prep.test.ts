import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";

import type { CallContext } from "./crm-call";
import { prepPayload, preparePrep, prepPrompt, type PrepCall } from "./crm-call-prep";

type Message = Anthropic.Beta.BetaMessage;
const usage = { input_tokens: 3000, output_tokens: 900, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const reply = (input: unknown, id = "t1"): Message =>
  ({ content: [{ type: "tool_use", id, name: "preparar_llamada", input }], stop_reason: "tool_use", usage }) as unknown as Message;

/** Galerías Monteverde, el ejemplo del documento de CRM, como lo devuelve el motor. */
const CONTEXT: CallContext = {
  corte: "2026-11-24",
  moneda: "EUR",
  ficha: {
    id: 1,
    nombre: "Flagship 400 m²",
    etapa: "New",
    equipo: "Contract & Retail",
    comercial_id: 7,
    comercial: "Beatriz Navas Gil",
    importe: "520000.00",
    probabilidades: {
      oportunidad: "99",
      automatica_odoo: null,
      historica: { nivel: "equipo", equipo: "Contract & Retail", tasa: "0.7059", ganadas: 12, n: 17, desde: "2025-11-24", hasta: "2026-11-24" },
    },
    dias_abierta: 36,
    dias_en_etapa: 10,
    creada: "2026-10-19",
    en_etapa_desde: "2026-11-14",
    cierre_previsto: null,
    origen: { origen: "Feria del sector", medio: "Direct", campana: null, referido: null },
    presupuestos: [],
    canales: { correo: true, telefono: false },
    url_odoo: "https://odoo.example/web#id=1&model=crm.lead&view_type=form",
  },
  actividad: {
    realizadas: [],
    pendientes: [],
    vencidas: [{ id: 11, tipo: "Tarea", resumen: "Solicitar planos al cliente", fecha_limite: "2026-11-08", fecha_realizada: null, responsable: "Beatriz Navas Gil", dias_vencida: 16 }],
    total_realizadas: 0,
  },
  cliente: { cliente_asociado: false, empresa: "Galerías Monteverde", contacto: null, nombre_en_titulo: "Flagship 400 m²" },
  historico: { perdidas_del_comercial: { n: 1, motivos: [{ motivo: "Precio", n: 1 }] } },
  candidatos: [{ id: 3, regla: "vencida", prioridad: "alta", evidencia: { fecha_limite: "2026-11-08" } }],
  limitaciones: ["Sin actividad realizada registrada en el historial disponible."],
};

const GOOD = {
  resultado_principal: "acceso_decisor",
  objetivo: "Averiguar si el proyecto sigue activo y acordar con quién revisar los planos.",
  lectura_de_claude: "La tarea de planos venció hace 16 días y no consta actividad realizada. Los 520.000 € no tienen fecha de cierre.",
  antes_de_marcar: ["El origen es «Feria del sector»: no consta con quién se habló allí."],
  canal_previo: "Buenos días, soy Beatriz. ¿Con quién puedo revisar los planos del proyecto de 400 m²?",
  apertura_literal: "Gracias por atenderme. Quería entender en qué punto está el proyecto.",
  preguntas: [
    { momento: "Interlocutor", pregunta: "¿Quién coordina ahora el proyecto?" },
    { momento: "Tiempos", pregunta: "¿Cuándo queréis decidir sobre proveedores?" },
  ],
  objeciones_posibles: [{ si_dice: "Está parado.", respuesta: "¿De qué decisión depende que se reactive?" }],
  cierre_literal: "¿Fijamos un día para recibir los planos y una revisión de quince minutos?",
  siguiente_paso: { propuesta: "Recibir la documentación.", fecha_propuesta: "2026-11-25" },
  alternativa_sin_avance: "¿Cuándo tendría sentido retomarlo?",
  registrar_despues: ["Interlocutor y función.", "Próxima actividad con fecha."],
  revisar_forecast: "La fecha de decisión permitiría fechar la previsión.",
  riesgos: [{ senal: "Seguimiento vencido.", interpretacion: "Puede haber cambiado el interlocutor.", pregunta: "¿Quién lleva hoy el proyecto?" }],
  evidencias: ["ficha", "actividad:11", "aviso:3"],
  limitaciones: ["Sin teléfono registrado."],
};

function run(replies: Message[]) {
  const sent: unknown[][] = [];
  const queue = [...replies];
  const call: PrepCall = async (messages) => {
    sent.push(structuredClone(messages));
    const next = queue.shift();
    if (!next) throw new Error("sin respuestas");
    return next;
  };
  return { sent, result: preparePrep({ context: CONTEXT, audience: "comercial", model: "claude-sonnet-5-5", call }) };
}

describe("preparePrep", () => {
  it("devuelve el guion si pasa las comprobaciones a la primera", async () => {
    const { result } = run([reply(GOOD)]);
    const value = await result;
    expect(value.ok).toBe(true);
    expect(value.intentos).toBe(1);
    expect(value.costUsd).toBeGreaterThan(0);
  });

  it("devuelve a Claude las cifras inventadas y acepta la corrección", async () => {
    const invented = { ...GOOD, lectura_de_claude: "Con un 10 % de descuento cerraría 468.000 €." };
    const { result, sent } = run([reply(invented, "a"), reply(GOOD, "b")]);
    const value = await result;
    expect(value.ok).toBe(true);
    expect(value.intentos).toBe(2);
    const feedback = JSON.stringify(sent[1]!.at(-1));
    expect(feedback).toContain("10 %");
    expect(feedback).toContain("468.000 €");
    expect(feedback).toContain("is_error");
  });

  it("nunca devuelve un guion que no pasa: tras tres intentos, error con los motivos", async () => {
    const bad = { ...GOOD, canal_previo: null };
    const { result } = run([reply(bad, "a"), reply(bad, "b"), reply(bad, "c")]);
    const value = await result;
    expect(value.ok).toBe(false);
    if (!value.ok) expect(value.errores?.join(" ")).toContain("canal_previo");
  });
});

describe("prepPayload", () => {
  it("envía la ficha, el día de la semana y las referencias citables; sin la URL de Odoo como instrucción", () => {
    const payload = prepPayload(CONTEXT, "comercial");
    expect(payload.contexto.dia_semana_corte).toBe("martes");
    expect(payload.referencias).toEqual(["ficha", "cliente", "historico", "actividad:11", "aviso:3"]);
    expect(JSON.stringify(payload)).not.toMatch(/correo_cuerpo|body|nota/i);
  });
  it("el prompt prohíbe calcular cifras y pide citar referencias", () => {
    expect(prepPrompt()).toContain("no calcules importes");
    expect(prepPrompt()).toContain("preparar_llamada");
  });
});
