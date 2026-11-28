import type Anthropic from "@anthropic-ai/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  class EngineError extends Error {
    constructor(
      readonly kind: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { EngineError, scope: { comercial: null as number | null }, modules: ["simulador"] as string[] };
});

vi.mock("@/lib/engine", () => ({ EngineError: state.EngineError, engineFetch: vi.fn() }));
vi.mock("@/lib/scope", () => ({
  currentScope: async () => state.scope,
  requireModuleData: async (module: string) => {
    if (!state.modules.includes(module)) throw new state.EngineError("restricted", "Tu usuario no tiene activado este módulo.");
  },
  restricted: () => new state.EngineError("restricted", "Tu usuario solo ve los datos de su cartera comercial."),
}));
vi.mock("@/lib/metrics", () => ({ queryMetrics: vi.fn() }));
vi.mock("@/lib/dashboard", () => ({ getEntries: vi.fn(), getInvoices: vi.fn() }));
vi.mock("@/lib/forecasts", () => ({ getForecasts: vi.fn() }));
vi.mock("@/lib/bi-plus", () => ({}));
vi.mock("@/lib/simulador", () => ({ getSimLabForPlan: vi.fn(), listSimScenarios: vi.fn(), compareSimScenarios: vi.fn(), simHelpEnabled: vi.fn() }));

import { compareSimScenarios, getSimLabForPlan, listSimScenarios, simHelpEnabled } from "@/lib/simulador";
import { labSchema } from "@/lib/simulador-lab";

import { contextBlock, SYSTEM_PROMPT } from "./prompt";
import { assistantConfigured, runAssistant, type AssistantEvent, type ModelCall, type RunSummary } from "./run";
import { newToolContext, runTool, TOOLS } from "./tools";

const indicators = (result: string, cash: string, deficit: string[] = []) => ({
  ventas_total: "120000.00",
  ebitda_total: "40500.00",
  resultado_total: result,
  caja_inicial: "50500.00",
  caja_final: cash,
  caja_minima: { importe: cash, mes: "2027-01" },
  meses_en_deficit: deficit,
  punto_de_equilibrio: { evaluable: false, motivo: "No hay gastos fijos." },
});
const run = (result: string, cash: string, deficit: string[] = []) => ({
  meses: ["2026-12", "2027-01"],
  pyg: { ventas: ["10000.00", "10000.00"], resultado: ["1.00", "2.00"] },
  caja: { caja_final: ["30000.00", cash] },
  indicadores: indicators(result, cash, deficit),
  alertas: deficit.length ? [{ codigo: "deficit", texto: "La caja queda en negativo." }] : [],
});
const lab = labSchema.parse({
  etiqueta: "SIMULACIÓN — NO REAL",
  empresa: { id: 1, nombre: "Empresa Demo" },
  corte: "2026-11-30",
  avisos: ["Faltan datos de personal."],
  fiable: true,
  fuera_del_plan: {},
  plan: { anio: 2026, mes_inicio: 12, horizonte: 2, ventas: [{ id: "v", nombre: "Equipos", proveedor: null }], puestos: [{ id: "p", nombre: "Plantilla actual" }], dias_cobro: "30", dias_pago: "30" },
  origen: {},
  proveedores_principales: [],
  base: run("40500.00", "20000.00"),
  escenario: run("54300.00", "-3000.00", ["2027-01"]),
  diferencias: { ventas: "5000.00", resultado: "13800.00", resultado_pct: "34.07", caja_minima: "-23000.00", caja_final: "-1.50" },
  descomposicion: { efectos: [{ palanca: "precio_pct", etiqueta: "Precio de venta", efecto_resultado: "13800.00", efecto_caja_final: "13000.00" }], total: { resultado: "13800.00", caja_final: "13000.00" } },
  sensibilidad: { aviso: "No se suman.", filas: [] },
});
const PRICE = { precio_pct: "10.0000" };
const ctx = (palancas: Record<string, unknown> | null = PRICE) => newToolContext("t1", { userId: "u1", simulador: { plan: 7, palancas } });
const parse = (content: string) => JSON.parse(content) as Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  state.scope.comercial = null;
  state.modules = ["simulador"];
  vi.mocked(simHelpEnabled).mockResolvedValue(true);
  vi.mocked(getSimLabForPlan).mockResolvedValue(lab);
});

describe("herramienta simulador del asistente", () => {
  it("está declarada, es de solo lectura y no admite parámetros extra", () => {
    const tool = TOOLS.find((t) => t.name === "simulador");
    const schema = tool?.input_schema as unknown as { required: string[]; additionalProperties: boolean; properties: { tipo: { enum: string[] } } };
    expect(schema.required).toEqual(["tipo"]);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.tipo.enum).toEqual(["plan", "escenario_actual", "escenarios", "comparar", "probar"]);
    expect(tool?.description).toContain("solo lectura");
    expect(tool?.description).toContain("no se guarda");
  });

  it("rechaza parámetros que no existen", async () => {
    const result = await runTool("simulador", { tipo: "plan", usuario: "otro" }, ctx());
    expect(result.isError).toBe(true);
    expect(getSimLabForPlan).not.toHaveBeenCalled();
  });

  describe("quién puede usarla", () => {
    it("sin el módulo del simulador no devuelve nada", async () => {
      state.modules = ["finanzas"];
      const result = await runTool("simulador", { tipo: "plan" }, ctx());
      expect(result.isError).toBe(true);
      expect(result.content).toMatch(/No disponible para este usuario/);
      expect(getSimLabForPlan).not.toHaveBeenCalled();
    });

    it("con ámbito de cartera comercial tampoco", async () => {
      state.scope.comercial = 4;
      const result = await runTool("simulador", { tipo: "plan" }, ctx());
      expect(result.isError).toBe(true);
      expect(getSimLabForPlan).not.toHaveBeenCalled();
    });

    it("con la ayuda desactivada en Ajustes lo dice sin rodeos", async () => {
      vi.mocked(simHelpEnabled).mockResolvedValue(false);
      const result = await runTool("simulador", { tipo: "plan" }, ctx());
      expect(result.isError).toBe(true);
      expect(result.content).toContain("desactivada");
      expect(getSimLabForPlan).not.toHaveBeenCalled();
    });

    it("sin usuario de sesión no lee nada", async () => {
      const result = await runTool("simulador", { tipo: "plan", plan: 7 }, newToolContext("t1"));
      expect(result.isError).toBe(true);
      expect(getSimLabForPlan).not.toHaveBeenCalled();
    });

    it("lee con el usuario de la sesión, nunca con uno que venga en la petición", async () => {
      await runTool("simulador", { tipo: "plan" }, ctx());
      expect(vi.mocked(getSimLabForPlan).mock.calls[0]?.slice(0, 3)).toEqual(["t1", "u1", 7]);
    });

    it("sin plan en la petición ni en la página pide al usuario que abra uno", async () => {
      const result = await runTool("simulador", { tipo: "plan" }, newToolContext("t1", { userId: "u1" }));
      expect(result.isError).toBe(true);
      expect(result.content).toContain("Falta el `plan`");
    });

    it("el error del motor (un plan ajeno no existe) vuelve como texto, sin inventar nada", async () => {
      vi.mocked(getSimLabForPlan).mockRejectedValue(new state.EngineError("not_found", "Ese plan no existe."));
      const result = await runTool("simulador", { tipo: "plan", plan: 99 }, ctx());
      expect(result).toEqual({ content: "El motor no ha podido responder: Ese plan no existe.", isError: true });
    });
  });

  describe("qué devuelve", () => {
    it("plan: el plan simulado sin palancas, mes a mes, y nada de escenario", async () => {
      const context = ctx();
      const result = await runTool("simulador", { tipo: "plan" }, context);
      expect(result.isError).toBe(false);
      expect(vi.mocked(getSimLabForPlan).mock.calls[0]?.[3]).toEqual({});
      const out = parse(result.content);
      expect(out.escenario).toMatch(/sin_palancas_movidas/);
      expect(out).not.toHaveProperty("escenario_simulado");
      const base = out.plan_simulado_sin_palancas as { meses: Record<string, unknown>[]; indicadores: { resultado_total: string } };
      expect(base.indicadores.resultado_total).toBe("40500.00");
      expect(base.meses[1]).toEqual({ mes: "2027-01", ventas: "10000.00", resultado: "2.00", caja_al_final_del_mes: "20000.00" });
      expect(out.plan).toMatchObject({ lineas_de_venta: ["Equipos"], puestos: ["Plantilla actual"], dias_de_cobro: "30" });
      expect(out.avisos_del_plan).toEqual(["Faltan datos de personal."]);
      // Sin gráficas ni cuentas de sensibilidad: solo lo necesario para explicar.
      expect(out).not.toHaveProperty("sensibilidad");
      expect(context.data).toHaveLength(1);
    });

    it("escenario_actual: manda al motor las palancas del usuario y devuelve diferencias y efectos tal cual", async () => {
      const context = ctx({ precio_pct: "10.0000" });
      const result = await runTool("simulador", { tipo: "escenario_actual" }, context);
      expect(vi.mocked(getSimLabForPlan).mock.calls[0]?.[3]).toEqual({ precio_pct: "10.0000" });
      const out = parse(result.content);
      expect(out.escenario).toBe("palancas_que_el_usuario_tiene_movidas_ahora");
      expect(out.palancas_aplicadas).toEqual({ precio_pct: "10.0000" });
      // La diferencia de caja es la del motor (-1.50) aunque la resta de las cifras diera otra.
      expect(out.diferencias_frente_al_plan).toMatchObject({ resultado: "13800.00", resultado_pct: "34.07", caja_final: "-1.50" });
      expect(out.efecto_de_cada_palanca).toEqual([{ palanca: "Precio de venta", efecto_en_el_resultado: "13800.00", efecto_en_la_caja_final: "13000.00" }]);
      expect((out.escenario_simulado as { alertas: string[] }).alertas).toEqual(["La caja queda en negativo."]);
    });

    it("escenario_actual sin palancas movidas no inventa un escenario", async () => {
      const out = parse((await runTool("simulador", { tipo: "escenario_actual" }, ctx(null))).content);
      expect(out.escenario).toMatch(/sin_palancas_movidas/);
      expect(out).not.toHaveProperty("diferencias_frente_al_plan");
    });

    it("probar: simula lo que propone Claude y lo marca como hipótesis no guardada", async () => {
      const result = await runTool("simulador", { tipo: "probar", palancas: { volumen_pct: "-10" } }, ctx(null));
      expect(vi.mocked(getSimLabForPlan).mock.calls[0]?.[3]).toEqual({ volumen_pct: "-10" });
      expect(parse(result.content).escenario).toBe("hipotesis_probada_no_guardada");
      const missing = await runTool("simulador", { tipo: "probar" }, ctx(null));
      expect(missing.isError).toBe(true);
      const huge = await runTool("simulador", { tipo: "probar", palancas: { nota: "x".repeat(21_000) } }, ctx(null));
      expect(huge.isError).toBe(true);
    });

    it("escenarios: la lista guardada con su vigencia", async () => {
      vi.mocked(listSimScenarios).mockResolvedValue({
        etiqueta: "SIMULACIÓN — NO REAL",
        maximo: 20,
        es_mio: true,
        con_contenido: true,
        escenarios: [{ id: 3, plan_id: 7, nombre: "Prudente", palancas: { volumen_pct: "-10.0" }, resultado_guardado: indicators("20700.00", "4000.00"), vigente: false, creado: "2026-11-28T10:00:00+00:00", creado_por: null }],
      });
      const out = parse((await runTool("simulador", { tipo: "escenarios" }, ctx())).content);
      expect(vi.mocked(listSimScenarios).mock.calls[0]).toEqual(["t1", "u1", 7]);
      expect(out.escenarios_guardados).toEqual([expect.objectContaining({ id: 3, nombre: "Prudente", vigente: false, resultado_guardado: expect.objectContaining({ resultado_total: "20700.00" }) })]);
      expect(out.nota).toMatch(/no vigente/);
    });

    it("comparar: pide de 2 a 3 escenarios y devuelve las diferencias del motor frente al primero", async () => {
      const missing = await runTool("simulador", { tipo: "comparar" }, ctx());
      expect(missing.isError).toBe(true);
      const one = await runTool("simulador", { tipo: "comparar", escenarios: [1] }, ctx());
      expect(one.isError).toBe(true);
      vi.mocked(compareSimScenarios).mockResolvedValue({
        plan_id: 7,
        etiqueta: "SIMULACIÓN — NO REAL",
        columnas: [
          { id: 1, nombre: "Base", palancas: {}, vigente: true, indicadores: indicators("26100.00", "9000.00"), diferencias: null },
          { id: 2, nombre: "Prudente", palancas: {}, vigente: false, indicadores: indicators("20700.00", "4000.00"), diferencias: { ventas: "-10000.00", resultado: "-5400.00", resultado_pct: "-20.69", caja_minima: "-5000.00", caja_final: "-5000.00" } },
        ],
      });
      const out = parse((await runTool("simulador", { tipo: "comparar", escenarios: [1, 2] }, ctx())).content);
      expect(vi.mocked(compareSimScenarios).mock.calls[0]).toEqual(["t1", "u1", [1, 2]]);
      const columns = out.columnas as { es_la_referencia: boolean; diferencias_frente_a_la_primera: unknown }[];
      expect(columns[0]).toMatchObject({ es_la_referencia: true, diferencias_frente_a_la_primera: null });
      expect(columns[1]).toMatchObject({ es_la_referencia: false, diferencias_frente_a_la_primera: { resultado: "-5400.00", resultado_pct: "-20.69" } });
    });
  });
});

describe("instrucciones y contexto del simulador", () => {
  it("las instrucciones fijan que Claude no calcula, que probar es una hipótesis y que el coste de empresa no lleva porcentaje legal", () => {
    expect(SYSTEM_PROMPT).toContain("# Simulador de gestión");
    for (const rule of ["No sumes, no restes y no calcules porcentajes", "una hipótesis que no se guarda", "Tú no puedes mover palancas ni guardar nada", "no des un porcentaje legal", "«No lo sé» es una respuesta válida", "Resultado y caja no son lo mismo", "No inventes datos del plan"]) {
      expect(SYSTEM_PROMPT, rule).toContain(rule);
    }
    expect(SYSTEM_PROMPT).not.toMatch(/\b20\d{2}-\d{2}-\d{2}\b/);
  });

  it("el contexto dice el plan y avisa de las palancas movidas sin copiarlas en el texto", () => {
    const block = contextBlock({ pagina: "Simulador de gestión: laboratorio de escenarios", simulador: { plan: 7, palancas: { precio_pct: "10.0000" } } }, "2026-11-28");
    expect(block).toContain("Simulador de gestión, plan (identificador): 7.");
    expect(block).toContain("escenario_actual");
    expect(block).not.toContain("10.0000");
    expect(contextBlock({ simulador: { plan: 7 } }, "2026-11-28")).not.toContain("escenario_actual");
  });
});

describe("una pregunta del simulador de principio a fin", () => {
  type Message = Anthropic.Beta.BetaMessage;
  const usage = { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const toolUse = (input: unknown): Message => ({ content: [{ type: "tool_use", id: "t1", name: "simulador", input }], stop_reason: "tool_use", usage }) as unknown as Message;
  const text = (value: string): Message => ({ content: [{ type: "text", text: value }], stop_reason: "end_turn", usage }) as unknown as Message;

  async function ask(replies: Message[]) {
    const queue = [...replies];
    const call: ModelCall = async () => {
      const next = queue.shift();
      if (!next) throw new Error("el modelo de prueba se ha quedado sin respuestas");
      return next;
    };
    const generator = runAssistant({
      tenantId: "t1",
      userId: "u1",
      question: "¿Qué ha cambiado y por qué?",
      history: [],
      context: { pagina: "Simulador de gestión: laboratorio de escenarios", simulador: { plan: 7, palancas: PRICE } },
      today: "2026-11-28",
      model: "claude-sonnet-5-5",
      call,
      tokenLimit: 250_000,
    });
    const events: AssistantEvent[] = [];
    let next = await generator.next();
    while (!next.done) {
      events.push(next.value);
      next = await generator.next();
    }
    return { events, summary: next.value as RunSummary };
  }

  it("la respuesta con cifras del motor se enseña, y la herramienta recibe el plan y las palancas de la página", async () => {
    const { events, summary } = await ask([toolUse({ tipo: "escenario_actual" }), text("El resultado pasa de 40.500,00 € a 54.300,00 €: 13.800,00 € más que el plan, un 34,07 % más.\n\nPreguntas de seguimiento:\n- ¿Y la caja?\n- ¿Qué mes es el peor?\n- ¿Qué palanca pesa más?")]);
    expect(summary.outcome).toBe("ok");
    expect(summary.calls).toEqual([{ name: "simulador", input: { tipo: "escenario_actual" } }]);
    expect(vi.mocked(getSimLabForPlan).mock.calls[0]?.slice(0, 4)).toEqual(["t1", "u1", 7, PRICE]);
    expect(events.map((e) => e.tipo)).toEqual(["estado", "respuesta"]);
    expect(events[0]).toEqual({ tipo: "estado", texto: "Leyendo el plan del simulador" });
    expect((events.at(-1) as Extract<AssistantEvent, { tipo: "respuesta" }>).verificada).toBe(true);
  });

  it("una cifra inventada no llega a la pantalla: se pide corregir y, si insiste, no se enseña", async () => {
    const bad = text("El resultado sube a 99.999,00 € con ese cambio.");
    const { events, summary } = await ask([toolUse({ tipo: "escenario_actual" }), bad, bad, bad]);
    expect(summary.outcome).toBe("sin_verificar");
    expect(summary.unsupported).toEqual(["99.999,00 €"]);
    const answer = events.at(-1) as Extract<AssistantEvent, { tipo: "respuesta" }>;
    expect(answer.verificada).toBe(false);
    expect(answer.texto).not.toContain("99.999");
  });

  it("si el modelo se corrige con una cifra del motor, se enseña la corregida", async () => {
    const { summary, events } = await ask([toolUse({ tipo: "escenario_actual" }), text("El resultado sube a 99.999,00 €."), text("El resultado sube a 54.300,00 €.")]);
    expect(summary.outcome).toBe("ok");
    expect((events.at(-1) as Extract<AssistantEvent, { tipo: "respuesta" }>).texto).toContain("54.300,00 €");
  });
});

describe("sin clave de Claude el módulo funciona entero", () => {
  it("«Pregúntame» solo se pinta con clave y modelo configurados", () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("CLAUDE_MODEL", "claude-sonnet-5-5");
    expect(assistantConfigured()).toBe(false);
    vi.stubEnv("ANTHROPIC_API_KEY", "clave");
    vi.stubEnv("CLAUDE_MODEL", "  ");
    expect(assistantConfigured()).toBe(false);
    vi.stubEnv("CLAUDE_MODEL", "claude-sonnet-5-5");
    expect(assistantConfigured()).toBe(true);
    vi.unstubAllEnvs();
  });
});
