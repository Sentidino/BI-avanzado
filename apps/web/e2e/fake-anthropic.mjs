// Sustituto local de la API de Anthropic para las pruebas de extremo a extremo: sin clave y sin
// coste. Responde con el mismo protocolo de streaming, de modo que la app recorre su camino
// real: herramientas, consultas al motor, verificación de cifras y registro de uso.
import http from "node:http";

const PORT = Number(process.env.PORT ?? 8098);
let calls = 0;

const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);

function reply(res, blocks, stopReason) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  send(res, "message_start", {
    message: {
      id: `msg_${++calls}`,
      type: "message",
      role: "assistant",
      model: "claude-sonnet-5-5",
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 1200, output_tokens: 1, cache_read_input_tokens: 3000, cache_creation_input_tokens: 0 },
    },
  });
  blocks.forEach((block, index) => {
    if (block.type === "text") {
      send(res, "content_block_start", { index, content_block: { type: "text", text: "" } });
      for (const chunk of block.text.match(/[\s\S]{1,40}/g)) {
        send(res, "content_block_delta", { index, delta: { type: "text_delta", text: chunk } });
      }
    } else {
      send(res, "content_block_start", { index, content_block: { type: "tool_use", id: `toolu_${calls}_${index}`, name: block.name, input: {} } });
      send(res, "content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } });
    }
    send(res, "content_block_stop", { index });
  });
  send(res, "message_delta", { delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 180 } });
  send(res, "message_stop", {});
  res.end();
}

/** Informe que «propone» la IA. El primer intento lleva una métrica inventada, para probar la corrección. */
function proposedReport(corrected) {
  return {
    esquema: 1,
    slug: "ingresos-y-clientes",
    titulo: "Ingresos y clientes",
    descripcion: "Cómo van los ingresos y qué clientes los explican.",
    elementos: [
      { id: "indicadores", tipo: "kpi", pos: { x: 0, y: 0, w: 12, h: 2 }, grupos: [{ metricas: ["ingresos", "ebitda"] }] },
      {
        id: "clientes",
        tipo: "grafica",
        forma: "barras",
        pos: { x: 0, y: 2, w: 12, h: 3 },
        titulo: "Ingresos por cliente",
        descripcion: "Quién aporta más.",
        metrica: corrected ? "ingresos" : "ingresos_inventados",
        dimension: "contacto",
        columna: "Cliente",
      },
    ],
  };
}

function answer(body, res) {
  const last = body.messages.at(-1);
  const results = Array.isArray(last.content) ? last.content.filter((block) => block.type === "tool_result") : [];

  if (body.tools?.[0]?.name === "proponer_informe") {
    const informe = proposedReport(results.length > 0);
    const explicacion = "Ingresos y EBITDA arriba, y debajo los clientes que más aportan.";
    return reply(res, [{ type: "tool_use", name: "proponer_informe", input: { informe, explicacion } }], "tool_use");
  }

  const question = [...body.messages].reverse().find((m) => typeof m.content === "string" && !m.content.startsWith("El servidor"))?.content ?? "";
  const periodo = { desde: "2026-01-01", hasta: "2026-12-31" };

  // La app ha rechazado una respuesta con cifras sin respaldo: se corrige.
  if (typeof last.content === "string" && last.content.startsWith("El servidor ha rechazado")) {
    return reply(res, [{ type: "text", text: "No dispongo de esa cifra con las métricas actuales." }], "end_turn");
  }
  if (results.length === 0) {
    return reply(res, [{ type: "tool_use", name: "consultar", input: { metricas: ["ingresos", "ebitda"], periodo, granularidad: "mes" } }], "tool_use");
  }
  if (question.includes("inventa")) {
    return reply(res, [{ type: "text", text: "El año que viene se ingresarán 777.777 €." }], "end_turn");
  }
  // Responde con una cifra que sale de verdad del resultado de la herramienta.
  let total = null;
  try {
    const data = JSON.parse(String(results[0].content));
    total = data.totales?.ingresos ?? data.filas?.[0]?.valores?.ingresos ?? null;
  } catch {
    total = null;
  }
  const text =
    total === null
      ? "He consultado los ingresos y el EBITDA del año, mes a mes."
      : `Los ingresos del año son ${total} €, según la consulta al motor.`;
  return reply(res, [{ type: "text", text: `${text}\n\nPreguntas de seguimiento:\n- ¿Qué clientes aportan más ingresos?\n- ¿Cómo va la caja?` }], "end_turn");
}

http
  .createServer((req, res) => {
    if (req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end("{}");
    }
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      if (!req.url.startsWith("/v1/messages")) {
        res.writeHead(404);
        return res.end("{}");
      }
      answer(JSON.parse(raw), res);
    });
  })
  .listen(PORT, "127.0.0.1");
