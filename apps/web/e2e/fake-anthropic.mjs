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

/** Lectura de un informe que solo cita referencias reales (salvo el primer intento). */
function reportComment(data, corrected) {
  const next = new Date(`${data.contexto.corte}T12:00:00Z`);
  do next.setUTCDate(next.getUTCDate() + 1);
  while ([0, 6].includes(next.getUTCDay()));
  const person = data.comerciales[0];
  return {
    resumen: corrected ? "La cobertura del mes depende de pocas operaciones. Conviene confirmar sus fechas." : "Al equipo le faltan 99.999 € para el objetivo.",
    destacados: [{ texto: "La previsión se concentra en las mayores operaciones.", evidencias: [data.referencias[0]] }],
    acciones: [{ accion: "Confirmar con el comprador la fecha de las mayores operaciones.", responsable_id: person ? person.id : null, fecha_propuesta: next.toISOString().slice(0, 10), resultado_buscado: "Fechas de decisión confirmadas.", evidencias: [data.referencias[0]] }],
    decision: "Revisar el viernes las operaciones que concentran la previsión.",
    limitaciones: [],
  };
}

/** Narrativa de un informe de BI+: un punto correcto y otro con una cifra que no está en los datos. */
function narrative() {
  return {
    gerencia: {
      resumen: { texto: "El informe recoge los resultados de la última revisión de controles.", evidencias: ["cobertura"] },
      puntos: [
        { hecho: "Hay controles sin ejecutar y la conciliación fiscal no se ha podido concluir.", significado: "Conviene no leer la ausencia de hallazgos como ausencia de diferencias.", abrir: "/bi-plus/fiscalidad", responsable: null, evidencias: ["cobertura"] },
        { hecho: "Hay 99.999 € en riesgo.", significado: "Es una cifra que no está en los datos.", abrir: null, responsable: null, evidencias: ["cobertura"] },
      ],
      decision: null,
    },
    anexo: { notas: [], limitaciones: ["Los controles sin resultado no se han ejecutado."] },
  };
}

/** Guion de llamada con solo cifras de los datos recibidos (salvo el primer intento). */
function callScript(data, corrected) {
  const ficha = data.oportunidad_seleccionada;
  const nextWorkday = new Date(`${data.contexto.corte}T12:00:00Z`);
  do nextWorkday.setUTCDate(nextWorkday.getUTCDate() + 1);
  while ([0, 6].includes(nextWorkday.getUTCDay()));
  return {
    resultado_principal: "acceso_decisor",
    objetivo: "Confirmar si el proyecto sigue activo y con quién revisar el siguiente paso.",
    lectura_de_claude: `La oportunidad está en la etapa ${ficha.etapa ?? "sin etapa"}.${corrected ? "" : " Con un 15 % de descuento se cerraría."}`,
    antes_de_marcar: ["Valida primero al interlocutor."],
    canal_previo: ficha.canales.telefono ? null : "Buenos días. ¿Con quién puedo revisar el proyecto?",
    apertura_literal: "Gracias por atenderme. Quería saber en qué punto está el proyecto.",
    preguntas: [{ momento: "Interlocutor", pregunta: "¿Quién coordina ahora el proyecto?" }],
    objeciones_posibles: [],
    cierre_literal: "¿Fijamos un día para revisarlo?",
    siguiente_paso: { propuesta: "Revisión breve con el interlocutor.", fecha_propuesta: nextWorkday.toISOString().slice(0, 10) },
    alternativa_sin_avance: "¿Cuándo tendría sentido retomarlo?",
    registrar_despues: ["Interlocutor y función."],
    revisar_forecast: null,
    riesgos: [],
    evidencias: ["ficha"],
    limitaciones: [],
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

  if (body.tools?.[0]?.name === "entregar_borradores") {
    // Primero con una cifra que no está en los hechos (se rechaza); después, sin cifras.
    const first = body.messages[0].content;
    const data = JSON.parse(first.slice(first.indexOf("{")));
    const draft = (enfoque, opening, question) => ({ enfoque, texto_publicable: `${opening}\n\n${question}`, formato: "Texto", pregunta_final: question, hechos_utilizados: [] });
    const extra = results.length > 0 ? "" : " Así bajamos un 40 % las segundas visitas.";
    return reply(res, [{ type: "tool_use", name: "entregar_borradores", input: {
      autor: data.autor.nombre, publico: data.publico, objetivo: data.objetivo,
      borradores: [
        draft("pregunta_operativa", `Cuando entra un pedido de última hora, alguien tiene que juntar tres respuestas.${extra}`, "¿Qué dato os cuesta más conseguir?"),
        draft("criterio_practico", "Para revisar una propuesta, pregunto qué tiene que pasar en casa del cliente para que diga que sí.", "¿Qué os ayuda a distinguir una propuesta que avanza?"),
        draft("abrir_conversacion", "Una ruta puede entregar todos los pedidos y aun así dejar poco margen.", "¿Registráis el motivo de la segunda visita?"),
      ],
      indice_recomendado: 0, motivo: "Abre con una situación reconocible.", metrica_de_resultado: "Conversaciones comerciales iniciadas.",
    } }], "tool_use");
  }

  if (body.tools?.[0]?.name === "redactar_explicacion") {
    // Primero con una cifra escrita a mano (el servidor la rechaza); después, solo con marcadores.
    const first = body.messages[0].content;
    const pkg = JSON.parse(first.slice(first.indexOf("{")));
    const known = (id) => pkg.hechos.some((item) => item.id === id && item.valor !== null);
    const weekly = pkg.graficas.some((item) => item.id === "headroom_by_week");
    const evidence = pkg.evidencias[0]?.id;
    if (results.length === 0) {
      return reply(res, [{ type: "tool_use", name: "redactar_explicacion", input: {
        respuesta: { texto: "El colchón baja de la reserva: -130000 euros.", ids_hechos: ["base_min"] },
        hechos: [], hipotesis: [], acciones: [], limitaciones: [], grafica: null, pie_grafica: null, pregunta_siguiente: null,
      } }], "tool_use");
    }
    return reply(res, [{ type: "tool_use", name: "redactar_explicacion", input: {
      respuesta: { texto: known("base_min") ? "El colchón más bajo sobre la reserva sería {base_min}." : "Con estos datos no se puede saber cuándo falta dinero.", ids_hechos: known("base_min") ? ["base_min"] : [] },
      hechos: known("base_min") && evidence ? [{ texto: "El menor colchón sobre la reserva es {base_min}.", ids_hechos: ["base_min"], ids_evidencias: [evidence] }] : [],
      hipotesis: [],
      acciones: [{ texto: "Revisar el cobro más grande de las próximas semanas.", responsable: "Tesorería", plazo: "Esta semana", impacto_hecho: null, condicion: "Fecha de abono pendiente de confirmar." }],
      limitaciones: ["Sin líneas de crédito no se conoce la liquidez con financiación."],
      grafica: weekly ? "headroom_by_week" : null,
      pie_grafica: weekly ? "Mira dónde la línea cruza la reserva." : null,
      pregunta_siguiente: null,
    } }], "tool_use");
  }

  if (body.tools?.[0]?.name === "responder_pregunta") {
    // Contexto: el paquete, la pregunta y las declaraciones, todo como datos.
    const first = body.messages[0].content;
    const context = JSON.parse(first.slice(first.indexOf("{")));
    const question = context.pregunta;
    if (/cobro grande/i.test(question)) {
      return reply(res, [{ type: "tool_use", name: "responder_pregunta", input: {
        estado: "clarify",
        respuesta: { texto: "Depende de cuándo entre ese cobro: sin él no se sabe si la caja baja de la reserva.", ids_hechos: [] },
        limitaciones: [],
        aclaracion: {
          pregunta: "¿Qué importe tiene el cobro grande y en qué fecha entra?",
          por_que: "Según cuándo entre, la caja de esa semana cambia.",
          desbloquea: "Se podrá calcular la semana de la primera caída.",
          opciones: [{ etiqueta: "Importe del cobro", tipo: "importe" }, { etiqueta: "Fecha de abono", tipo: "fecha" }],
        },
      } }], "tool_use");
    }
    // Primero con una cifra escrita a mano (el servidor la rechaza); después, solo con marcadores.
    if (results.length === 0) {
      return reply(res, [{ type: "tool_use", name: "responder_pregunta", input: {
        estado: "partial",
        respuesta: { texto: "Sí, el colchón llega a -130000 euros.", ids_hechos: ["base_min"] },
        limitaciones: [], aclaracion: null,
      } }], "tool_use");
    }
    return reply(res, [{ type: "tool_use", name: "responder_pregunta", input: {
      estado: "partial",
      respuesta: { texto: "El colchón más bajo sobre la reserva sería {base_min}.", ids_hechos: ["base_min"] },
      limitaciones: ["Sin líneas de crédito no se conoce la liquidez con financiación."],
      aclaracion: null,
    } }], "tool_use");
  }

  if (body.tools?.[0]?.name === "revisar_explicacion") {
    // Revisión de cifras: todo pasa salvo la acción, que se marca como no sostenida por sus datos.
    const first = body.messages[0].content;
    const review = JSON.parse(first.slice(first.indexOf("{")));
    const revisiones = review.afirmaciones.map((item) => ({
      indice: item.indice,
      veredicto: item.seccion === "action" ? "revise" : "pass",
      motivo: item.seccion === "action" ? "Falta el importe neto y la fecha del cobro." : null,
    }));
    return reply(res, [{ type: "tool_use", name: "revisar_explicacion", input: { revisiones } }], "tool_use");
  }

  if (body.tools?.[0]?.name === "redactar_narrativa") {
    return reply(res, [{ type: "tool_use", name: "redactar_narrativa", input: narrative() }], "tool_use");
  }

  if (body.tools?.[0]?.name === "entregar_informe") {
    // Primero con una cifra calculada (el servidor la rechaza); después, sin cifras propias.
    const first = body.messages[0].content;
    const data = JSON.parse(first.slice(first.indexOf("{")));
    return reply(res, [{ type: "tool_use", name: "entregar_informe", input: reportComment(data, results.length > 0) }], "tool_use");
  }

  if (body.tools?.[0]?.name === "preparar_llamada") {
    // Primero con una cifra inventada (el servidor la rechaza); después, el guion correcto.
    const first = body.messages[0].content;
    const data = JSON.parse(first.slice(first.indexOf("{")));
    const guion = callScript(data, results.length > 0);
    return reply(res, [{ type: "tool_use", name: "preparar_llamada", input: guion }], "tool_use");
  }

  const question = [...body.messages].reverse().find((m) => typeof m.content === "string" && !m.content.startsWith("El servidor"))?.content ?? "";
  const periodo = { desde: "2026-01-01", hasta: "2026-12-31" };

  // La app ha rechazado una respuesta con cifras sin respaldo: se corrige.
  if (typeof last.content === "string" && last.content.startsWith("El servidor ha rechazado")) {
    return reply(res, [{ type: "text", text: "No dispongo de esa cifra con las métricas actuales." }], "end_turn");
  }
  // Simulador: lee el escenario que el usuario tiene movido y responde con cifras del motor.
  if (question.includes("ha cambiado")) {
    if (results.length === 0) {
      return reply(res, [{ type: "tool_use", name: "simulador", input: { tipo: "escenario_actual" } }], "tool_use");
    }
    let data = null;
    try {
      data = JSON.parse(String(results[0].content));
    } catch {
      data = null;
    }
    // En euros con dos decimales, como los escribe el asistente: así el verificador los compara exactos con los del motor.
    const euros = (value) => `${Number(value).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
    const before = data?.plan_simulado_sin_palancas?.indicadores?.resultado_total;
    const after = data?.escenario_simulado?.indicadores?.resultado_total;
    const text =
      before && after
        ? `Con tus palancas, el resultado pasa de ${euros(before)} a ${euros(after)}. Palancas aplicadas: precio ${data.palancas_aplicadas?.precio_pct ?? "ninguna"}.`
        : "No he podido leer el escenario del simulador.";
    return reply(res, [{ type: "text", text: `${text}\n\nPreguntas de seguimiento:\n- ¿Y la caja?\n- ¿Qué mes es el peor?` }], "end_turn");
  }
  // Pregunta de auditoría: lee la última revisión con la herramienta `auditoria`.
  if (question.includes("auditoría")) {
    if (results.length === 0) {
      return reply(res, [{ type: "tool_use", name: "auditoria", input: { tipo: "resumen" } }], "tool_use");
    }
    let summary = null;
    try {
      summary = JSON.parse(String(results[0].content));
    } catch {
      summary = null;
    }
    const text = summary?.ejecutada
      ? `Se han ejecutado ${summary.cobertura.ejecutados} de ${summary.cobertura.total} controles y ${summary.cobertura.sin_resultado} siguen sin resultado.`
      : "Todavía no se ha ejecutado ninguna revisión: ningún control está conforme.";
    return reply(res, [{ type: "text", text: `${text}\n\nPreguntas de seguimiento:\n- ¿Qué hallazgos hay pendientes?\n- ¿Qué dice el plan de mejora?` }], "end_turn");
  }
  // Tablero de gerencia: como consultor y auditor, lee las recomendaciones que calcula el motor.
  if (question.includes("mejorar primero")) {
    if (results.length === 0) {
      return reply(res, [{ type: "tool_use", name: "auditoria", input: { tipo: "recomendaciones" } }], "tool_use");
    }
    let data = null;
    try {
      data = JSON.parse(String(results[0].content));
    } catch {
      data = null;
    }
    const first = data?.recomendaciones?.[0];
    const onBoard = question.includes("Mejoras y recomendaciones (tablero de gerencia");
    const text = first ? `${onBoard ? "Como consultor, empezaría" : "Empezaría"} por esto: ${first.titulo}. ${first.por_que}` : "Hoy no aplica ninguna recomendación del catálogo.";
    return reply(res, [{ type: "text", text: `${text}\n\nPreguntas de seguimiento:\n- ¿Cómo sabré si ha funcionado?\n- ¿Qué no se ha podido evaluar?` }], "end_turn");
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
