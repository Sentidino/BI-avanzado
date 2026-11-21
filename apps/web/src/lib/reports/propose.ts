import "server-only";

import Anthropic from "@anthropic-ai/sdk";

import { addUsage, costUsd, EMPTY_USAGE, type Usage } from "@/lib/assistant/pricing";

import { defaultReport } from "./defaults";
import type { ReportConfig } from "./schema";

/**
 * Creación de informes con IA. Claude no escribe código ni cifras: devuelve una configuración con
 * la herramienta `proponer_informe`, y esa configuración pasa la misma validación que cualquier
 * otra (esquema y catálogo) antes de llegar al editor. El usuario la revisa y decide si la guarda.
 */
type Message = Anthropic.Beta.BetaMessage;
type MessageParam = Anthropic.Beta.BetaMessageParam;
export type ProposeCall = (messages: MessageParam[]) => Promise<Message>;

const MAX_ATTEMPTS = 3;
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

export const PROPOSE_TOOL: Anthropic.Beta.BetaTool = {
  name: "proponer_informe",
  description:
    "Propone la configuración de un informe. Es la única forma de responder: llámala una vez con el informe completo. Si el servidor la rechaza, devuelve la lista de errores y hay que volver a llamarla con el informe corregido.",
  input_schema: {
    type: "object",
    properties: {
      informe: { type: "object", description: "El informe completo, con el formato descrito en las instrucciones." },
      explicacion: { type: "string", description: "Dos o tres frases para el usuario: qué enseña el informe y qué se ha dejado fuera, si algo no se podía." },
    },
    required: ["informe", "explicacion"],
  },
};

const example = () => JSON.stringify(defaultReport("ventas"), null, 1);

export function proposePrompt(): string {
  return `Diseñas informes para una aplicación de business intelligence conectada a Odoo. El usuario describe en español lo que quiere ver y tú respondes llamando a la herramienta proponer_informe con la configuración del informe. No escribas cifras, SQL ni código: un informe solo nombra métricas y dimensiones del catálogo, que está al final.

# Formato del informe

{ "esquema": 1, "slug": "identificador-en-minusculas-con-guiones", "titulo": "…", "descripcion": "una o dos frases", "elementos": [ … ] }

Cada elemento lleva "id" (único, minúsculas y guiones), "pos" { "x", "y", "w", "h" } en una rejilla de 12 columnas (x + w ≤ 12; dos elementos no pueden solaparse), y según su tipo:

- Tarjetas: { "tipo": "kpi", "grupos": [ { "metricas": ["…"], "aplica": [] } ] }. Ocupan w 12, h 2 y van arriba.
- Evolución: { "tipo": "grafica", "forma": "evolucion", "titulo", "descripcion", "metricas": [1 a 4], "aplica": [] }. w 12, h 3.
- Ranking: { "tipo": "grafica", "forma": "barras", "titulo", "descripcion", "metrica", "dimension", "limite": 10, "filtra": "<dimension>" (opcional), "aplica": [], "columna": "Cliente", "vacio": "…" }. w 6, h 3: se ponen de dos en dos.
- Antigüedad de saldos: { "tipo": "grafica", "forma": "antiguedad", "titulo", "descripcion", "metrica" }. Solo para métricas que se desglosan por «antiguedad». w 6 o 12, h 2.
- Cuenta de resultados en cascada: { "tipo": "grafica", "forma": "cascada", "titulo", "descripcion" }. w 12, h 3.
- Tabla de facturas: { "tipo": "tabla", "fuente": "facturas", "titulo", "descripcion", "clase": "venta" | "compra", "pendientes": true | false, "aplica": [] }. w 12, h 4, al final.
- Texto: { "tipo": "texto", "titulo", "cuerpo" }. w 12, h 1.

# Reglas

- Usa solo identificadores de métricas del catálogo, escritos exactamente igual.
- "dimension" tiene que estar en «Desglosa por» de esa métrica.
- Filtro cruzado: si un ranking lleva "filtra": "comercial", un clic en una barra filtra el informe por ese comercial. Para que el resto reaccione, pon "comercial" en el "aplica" de los elementos cuyas métricas tengan «comercial» en «Filtra por»; no lo pongas en los que no. "filtra" solo admite: linea, cuenta, contacto, cliente, proveedor, comercial, producto, categoria, y debe coincidir con la "dimension" del ranking.
- En una tabla de facturas, "aplica" solo admite "cliente:contacto" (clase venta) o "proveedor:contacto" (clase compra).
- «Los peores clientes en cobro» es un ranking de pendiente_cobro por cliente; «los N mayores» se consigue con "limite": N.
- Títulos y descripciones en español, claros y cortos. La descripción dice cómo leer el elemento.
- Entre 3 y 9 elementos. No añadas lo que no se ha pedido.
- Si algo de lo que pide el usuario no se puede hacer con el catálogo, haz el informe con lo que sí se puede y dilo en "explicacion". No inventes métricas.

# Ejemplo de informe válido

${example()}`;
}

/** Llamada real a Claude para proponer un informe. Mismo modelo y opciones que el asistente. */
export function proposeCall(catalog: string): { call: ProposeCall; model: string } {
  const model = process.env.CLAUDE_MODEL?.trim() ?? "";
  const client = new Anthropic();
  const effort = EFFORTS.find((level) => level === process.env.ASSISTANT_EFFORT) ?? "medium";
  const call: ProposeCall = (messages) =>
    client.beta.messages
      .stream({
        model,
        max_tokens: 16000,
        thinking: { type: "adaptive" },
        output_config: { effort },
        // Instrucciones y catálogo son iguales en todas las peticiones: van en caché.
        system: [
          { type: "text", text: proposePrompt() },
          { type: "text", text: catalog, cache_control: { type: "ephemeral" } },
        ],
        tools: [PROPOSE_TOOL],
        messages,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      })
      .finalMessage();
  return { call, model };
}

export type Proposal =
  | { ok: true; config: ReportConfig; explicacion: string; usage: Usage; costUsd: number | null; intentos: number }
  | { ok: false; message: string; errores?: string[]; usage: Usage; costUsd: number | null; intentos: number };

type Validate = (input: unknown) => Promise<{ ok: true; config: ReportConfig } | { ok: false; errores: string[] }>;

const usageOf = (message: Message): Usage => ({
  input: message.usage.input_tokens,
  output: message.usage.output_tokens,
  cacheRead: message.usage.cache_read_input_tokens ?? 0,
  cacheWrite: message.usage.cache_creation_input_tokens ?? 0,
});

/**
 * Pide a Claude un informe y lo valida. Si no pasa la validación, le devuelve los errores y le
 * deja corregirlo hasta dos veces. Nunca devuelve una configuración que no haya validado.
 */
export async function proposeReport(input: {
  description: string;
  model: string;
  call: ProposeCall;
  validate: Validate;
}): Promise<Proposal> {
  const messages: MessageParam[] = [{ role: "user", content: input.description }];
  let usage = EMPTY_USAGE;
  let lastErrors: string[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const message = await input.call(messages);
    usage = addUsage(usage, usageOf(message));
    const done = { usage, costUsd: costUsd(input.model, usage), intentos: attempt };
    if (message.stop_reason === "refusal") return { ok: false, message: "El asistente no ha podido atender esta petición.", ...done };
    const use = message.content.find((block): block is Anthropic.Beta.BetaToolUseBlock => block.type === "tool_use" && block.name === PROPOSE_TOOL.name);
    if (!use) {
      const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join(" ").trim();
      return { ok: false, message: text.slice(0, 400) || "El asistente no ha propuesto ningún informe.", ...done };
    }
    const proposed = use.input as { informe?: unknown; explicacion?: unknown };
    const checked = await input.validate(proposed.informe);
    if (checked.ok) {
      return { ok: true, config: checked.config, explicacion: typeof proposed.explicacion === "string" ? proposed.explicacion.slice(0, 600) : "", ...done };
    }
    lastErrors = checked.errores;
    messages.push({ role: "assistant", content: message.content });
    messages.push({
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: use.id,
          is_error: true,
          content: `El informe no es válido. Corrige estos errores y vuelve a llamar a proponer_informe con el informe completo:\n- ${checked.errores.join("\n- ")}`,
        },
      ],
    });
  }
  return {
    ok: false,
    message: "El asistente no ha conseguido un informe válido. Prueba a describirlo de otra forma.",
    errores: lastErrors,
    usage,
    costUsd: costUsd(input.model, usage),
    intentos: MAX_ATTEMPTS,
  };
}
