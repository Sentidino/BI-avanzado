import { describe, expect, it } from "vitest";

import { labEnabled } from "@/lib/bi-plus-lab";
import { fiscalSummarySchema, taxDebtSchema, boxMapsSchema, corporateBridgeSchema, declarationsSchema, taxParametersSchema, recommendationsSchema, situationSchema, actionSchema, auditSettingsSchema, fiscalSchema, taxProfileSchema, taxProfilesSchema, controlsSchema, diagnosticSchema, planSchema, findingDetailSchema, latestRunSchema, runSchema } from "@/lib/bi-plus-schema";
import { toFinding } from "@/lib/bi-plus-view";
import { CONTROL_STATE_LABELS, CONTROL_STATES, DATA_NEED_LABELS, DATA_NEEDS } from "@/lib/bi-plus-labels";

describe("laboratorio de Sentidiño BI+", () => {
  it("nunca existe en producción, aunque se active por error", () => {
    expect(labEnabled({ BI_PLUS_LAB: "1", VERCEL_ENV: "production" })).toBe(false);
  });

  it("fuera de producción solo con el interruptor explícito", () => {
    expect(labEnabled({})).toBe(false);
    expect(labEnabled({ VERCEL_ENV: "preview" })).toBe(false);
    expect(labEnabled({ BI_PLUS_LAB: "true", VERCEL_ENV: "preview" })).toBe(false);
    expect(labEnabled({ BI_PLUS_LAB: "1", VERCEL_ENV: "preview" })).toBe(true);
    expect(labEnabled({ BI_PLUS_LAB: "1" })).toBe(true);
  });
});

describe("vocabulario de Sentidiño BI+", () => {
  it("cada estado y cada necesidad de datos tiene su texto", () => {
    for (const state of CONTROL_STATES) expect(CONTROL_STATE_LABELS[state]).toBeTruthy();
    for (const need of DATA_NEEDS) expect(DATA_NEED_LABELS[need]).toBeTruthy();
  });

  it("un control sin ejecutar no se confunde con uno conforme", () => {
    expect(CONTROL_STATE_LABELS.no_disponible).not.toBe(CONTROL_STATE_LABELS.conforme);
    expect(CONTROL_STATE_LABELS.no_disponible).toBe("No disponible todavía");
  });
});

describe("catálogo de controles que llega del motor", () => {
  const body = {
    version: 1,
    // Una familia sin controles de algún tipo de datos: el recuento no trae esa clave.
    familias: [{ id: "caja", nombre: "Caja y TPV", datos: { disponibles: 1, externos: 2 } }],
    controles: [{ id: "C01", familia: "caja", nombre: "Caja negativa", datos: "disponibles", fuentes: ["account.move.line"], nota: null, estado: "no_implementado" }],
    resumen: { total: 1, implementados: 0, datos: { disponibles: 1 } },
    corte: { sincronizacion_id: 7, fin: "2026-11-25T03:20:00+00:00", cuadre_correcto: true },
  };

  it("acepta recuentos sin todas las claves", () => {
    expect(controlsSchema.safeParse(body).success).toBe(true);
  });

  it("rechaza un estado de control que no existe", () => {
    expect(controlsSchema.safeParse({ ...body, controles: [{ ...body.controles[0], estado: "conforme" }] }).success).toBe(false);
  });
});

describe("hallazgos que llegan del motor", () => {
  const detail = {
    id: 3,
    regla: "G01",
    regla_nombre: "Integridad de asientos",
    titulo: "1 asiento publicado descuadrado",
    empresa: null,
    naturaleza: "tecnica",
    severidad: "critica",
    confianza: "alta",
    estado: "abierto",
    importe_observado: "0.01",
    impacto_confirmado: null,
    responsable: null,
    responsable_id: null,
    vence: null,
    hechos: ["La suma no es cero."],
    hipotesis: [],
    falta_evidencia: [],
    impacto: [{ dimension: "Balance", importe: "0.01", nota: "Diferencia sin cuadrar." }],
    propuesta: "Comprobar en Odoo.",
    prueba_cierre: "G01 sin descuadres.",
    revision: 0,
    no_reaparece: false,
    evidencia: [{ modelo: "account.move", registro_id: 9000, referencia: null, fecha: null, importe: "0.01" }],
    cronologia: [
      { fecha: "2026-11-25T10:00:00+00:00", quien: "Motor de controles", tipo: "detectado", estado_anterior: null, estado_nuevo: "abierto", motivo: null },
      { fecha: "2026-11-26T10:00:00+00:00", quien: "Ana", tipo: "estado", estado_anterior: "abierto", estado_nuevo: "en_revision", motivo: "Lo reviso hoy." },
    ],
    transiciones: ["en_revision"],
  };

  it("acepta una ficha con evidencia sin referencia ni fecha", () => {
    expect(findingDetailSchema.safeParse(detail).success).toBe(true);
  });

  it("rechaza un importe que no sea decimal exacto", () => {
    expect(findingDetailSchema.safeParse({ ...detail, importe_observado: "1e3" }).success).toBe(false);
  });

  it("rechaza un estado que no existe", () => {
    expect(findingDetailSchema.safeParse({ ...detail, estado: "resuelto" }).success).toBe(false);
  });

  it("cuenta la cronología con frases y sin perder los importes como cadena", () => {
    const finding = toFinding(findingDetailSchema.parse(detail));
    expect(finding.importeObservado).toBe("0.01");
    expect(finding.empresa).toBe("Sin empresa");
    expect(finding.cronologia.map((event) => event.que)).toEqual(["Detectado por los controles.", "Pasa de «Abierto» a «En revisión»: Lo reviso hoy."]);
  });
});

describe("ejecución de los controles", () => {
  it("acepta el resultado con la cobertura", () => {
    const run = {
      id: 1,
      estado: "completa",
      corte: "2026-11-25",
      sincronizacion_id: 7,
      version_catalogo: 1,
      version_reglas: "2026-11-25.1",
      iniciado: "2026-11-25T10:00:00+00:00",
      finalizado: null,
      resultados: [{ regla: "G01", nombre: "Integridad de asientos", estado: "conforme", poblacion: 10, evaluados: 10, excepciones: 0, motivo: null }],
      cobertura: { total: 116, ejecutados: 1, conformes: 1, incidencias: 0, revision: 0, sin_resultado: 115 },
    };
    expect(runSchema.safeParse(run).success).toBe(true);
    // Tras borrar la copia de Odoo, la revisión puede quedarse sin su sincronización.
    expect(runSchema.safeParse({ ...run, sincronizacion_id: null }).success).toBe(true);
    expect(runSchema.safeParse({ ...run, resultados: [{ ...run.resultados[0], estado: "no_disponible" }] }).success).toBe(false);
  });
});

describe("ajustes de auditoría", () => {
  it("acepta materialidad como cadena decimal y un marco conocido", () => {
    expect(auditSettingsSchema.safeParse({ materialidad: "1500.50", marco: "pgc_pymes", actualizado: null }).success).toBe(true);
  });

  it("rechaza un número, un importe con notación científica y un marco desconocido", () => {
    expect(auditSettingsSchema.safeParse({ materialidad: 1500.5, marco: "pgc", actualizado: null }).success).toBe(false);
    expect(auditSettingsSchema.safeParse({ materialidad: "1e3", marco: "pgc", actualizado: null }).success).toBe(false);
    expect(auditSettingsSchema.safeParse({ materialidad: "10", marco: "otro", actualizado: null }).success).toBe(false);
  });
});

describe("resumen de hallazgos de la última revisión", () => {
  it("acepta los tres recuentos y rechaza uno que falte", () => {
    const corte = { sincronizacion_id: 1, fin: null, cuadre_correcto: true };
    expect(latestRunSchema.safeParse({ ejecucion: null, corte, hallazgos: { pendientes: 3, vencidos: 1, sin_responsable: 2 } }).success).toBe(true);
    expect(latestRunSchema.safeParse({ ejecucion: null, corte, hallazgos: { pendientes: 3, vencidos: 1 } }).success).toBe(false);
  });
});

describe("diagnóstico de negocio que llega del motor", () => {
  const line = { dias: 10, base: "4800000.00", liberacion: "131506.85" };
  const company = {
    empresa_id: 1,
    empresa: "Empresa Demo",
    moneda: "EUR",
    ventas_anterior: "2340.00",
    ventas_actual: "2520.00",
    variacion: "180.00",
    residuo: "0.00",
    puente: [
      { id: "inicio", nombre: "Ventas del periodo anterior", tipo: "inicio", valor: "2340.00" },
      { id: "precio", nombre: "Precio", tipo: "paso", valor: "180.00" },
      { id: "fin", nombre: "Ventas del periodo actual", tipo: "total", valor: "2520.00" },
    ],
    productos_comparables: 1,
    productos_total: 1,
    productos: [
      { producto_id: 1, producto: "A", ventas_anterior: "1000.00", ventas_actual: "1180.00", cantidad_anterior: "100", cantidad_actual: "100", efecto_volumen: "0.00", efecto_mezcla: "0.00", efecto_precio: "180.00" },
    ],
    rentabilidad: {
      productos: [{ id: 1, nombre: "A", ventas: "1000.00", coste: "600.00", margen: "400.00", margen_pct: "0.4000", con_coste: true }],
      clientes: [{ id: 9, nombre: "Cliente sin coste", ventas: "800.00", coste: null, margen: null, margen_pct: null, con_coste: false }],
      cobertura: { ventas_empresa: "1800.00", ventas_con_coste: "1000.00", porcentaje: "0.5556" },
      notas: ["Sin coste vinculado el margen es No evaluable."],
    },
    circulante: { base_dias: 365, cobro: line, inventario: line, pago: line, notas: ["No es beneficio."] },
    equilibrio: { punto_equilibrio: null, motivo: "La tasa de contribución no es positiva." },
  };
  const body = {
    periodo_actual: { desde: "2025-11-27", hasta: "2026-11-25" },
    periodo_anterior: { desde: "2024-11-27", hasta: "2025-11-26" },
    aviso: "Cada empresa por separado.",
    corte: { sincronizacion_id: 1, fin: null, cuadre_correcto: true },
    empresas: [company],
  };

  it("acepta el puente, el circulante y un equilibrio no evaluable", () => {
    expect(diagnosticSchema.safeParse(body).success).toBe(true);
  });

  it("rechaza un importe que no sea una cadena decimal exacta", () => {
    expect(diagnosticSchema.safeParse({ ...body, empresas: [{ ...company, ventas_actual: 2520 }] }).success).toBe(false);
    expect(diagnosticSchema.safeParse({ ...body, empresas: [{ ...company, residuo: "NaN" }] }).success).toBe(false);
  });

  it("acepta un cliente sin coste con margen nulo y rechaza un margen en cadena no decimal", () => {
    expect(diagnosticSchema.safeParse(body).success).toBe(true);
    const bad = { ...company, rentabilidad: { ...company.rentabilidad, productos: [{ ...company.rentabilidad.productos[0], margen: "mucho" }] } };
    expect(diagnosticSchema.safeParse({ ...body, empresas: [bad] }).success).toBe(false);
  });

  it("rechaza un paso del puente de un tipo desconocido", () => {
    const puente = [{ id: "x", nombre: "X", tipo: "otro", valor: "1.00" }];
    expect(diagnosticSchema.safeParse({ ...body, empresas: [{ ...company, puente }] }).success).toBe(false);
  });
});

describe("plan de mejora que llega del motor", () => {
  const action = {
    id: 1,
    titulo: "Renegociar el proveedor principal",
    problema: "El coste unitario sube.",
    hipotesis_causal: null,
    acciones: "Pedir oferta.",
    hallazgo_id: null,
    responsable_id: null,
    responsable: null,
    vence: null,
    prioridad: "media",
    esfuerzo: "medio",
    confianza: "media",
    beneficio_bruto_anual: "60000.00",
    coste_inicial: "15000.00",
    coste_recurrente_anual: "0.00",
    mes_inicio_efecto: 7,
    grupo_solape: null,
    metrica_validacion: null,
    limitaciones: null,
    estado: "propuesta",
    resultado_verificado: null,
    fecha_verificacion: null,
    revision: 0,
    actualizado: "2026-11-26T10:00:00+00:00",
    cuantificacion: { meses_efecto_primer_anio: "6", bruto_primer_anio: "30000.00", coste_primer_anio: "15000.00", neto_primer_anio: "15000.00", neto_anualizado: "60000.00" },
    transiciones: ["aprobada", "descartada"],
  };

  it("acepta una acción con su cuantificación", () => {
    expect(actionSchema.safeParse(action).success).toBe(true);
  });

  it("rechaza importes que no sean cadenas decimales y estados desconocidos", () => {
    expect(actionSchema.safeParse({ ...action, beneficio_bruto_anual: 60000 }).success).toBe(false);
    expect(actionSchema.safeParse({ ...action, estado: "hecha" }).success).toBe(false);
    expect(actionSchema.safeParse({ ...action, mes_inicio_efecto: 13 }).success).toBe(false);
  });

  it("acepta la cartera con lo previsto y lo realizado por separado", () => {
    const cartera = {
      previsto: { acciones: 1, sumadas: 1, no_sumadas_por_solape: [], bruto_primer_anio: "30000.00", neto_primer_anio: "15000.00", neto_anualizado: "60000.00", coste_inicial: "15000.00" },
      realizado: { acciones: 0, sumadas: 0, no_sumadas_por_solape: [{ id: 2, titulo: "B", grupo: "x" }], resultado_verificado: "0.00" },
      politica: "No se mezclan.",
    };
    expect(planSchema.safeParse({ acciones: [action], cartera }).success).toBe(true);
    expect(planSchema.safeParse({ acciones: [action], cartera: { ...cartera, realizado: undefined } }).success).toBe(false);
  });
});

describe("marco fiscal que llega del motor", () => {
  const obligation = {
    id: "iva_303",
    nombre: "IVA: autoliquidación (modelo 303)",
    impuesto: "iva",
    estado: "sin_regla_verificada",
    motivo: "No hay ninguna regla verificada y vigente.",
    reglas: [],
    declaracion: "no_cargada",
    declaraciones: 0,
    cumplimiento: null,
    fecha_limite: null,
    fecha_limite_nota: "Sin fuente verificada: no se muestra ninguna fecha.",
  };
  const rule = {
    id: 1,
    regla: "iva-cuota",
    version: 1,
    jurisdiccion: "peninsula_baleares",
    impuesto: "iva",
    base_legal: "Ley 37/1992",
    url_oficial: "https://www.boe.es/",
    articulo: "Artículo 88",
    fecha_publicacion: null,
    vigente_desde: "2020-01-01",
    vigente_hasta: null,
    condiciones_entidad: null,
    excepciones: null,
    transitorias: null,
    evidencia_requerida: null,
    revisor: null,
    aprobada: null,
    aprobada_por: null,
    estado: "draft",
    actualizado: "2026-11-26T10:00:00+00:00",
  };
  const profile = { vigente_desde: null, territorio: null, criterio_caja: null, sii: null, prorrata: null, actualizado: null };
  const body = { empresas: [{ id: 1, nombre: "Empresa Demo" }], empresa: { id: 1, nombre: "Empresa Demo" }, perfil: profile, obligaciones: [obligation], reglas: [rule], reglas_comunes: [] };

  it("acepta ajustes sin indicar, una obligación sin cumplimiento y una regla en borrador", () => {
    expect(fiscalSchema.safeParse(body).success).toBe(true);
    expect(taxProfileSchema.safeParse(profile).success).toBe(true);
    // Sin empresas sincronizadas no hay empresa elegida.
    expect(fiscalSchema.safeParse({ ...body, empresas: [], empresa: null }).success).toBe(true);
  });

  it("cada empresa tiene su perfil vigente y su historial", () => {
    const saved = { ...profile, vigente_desde: "2024-01-01", territorio: "navarra", criterio_caja: false, actualizado: "2026-11-26T10:00:00+00:00" };
    expect(taxProfilesSchema.safeParse({ empresas: [{ id: 1, nombre: "Uno", vigente: saved, historial: [saved] }, { id: 2, nombre: "Dos", vigente: null, historial: [] }] }).success).toBe(true);
    expect(taxProfilesSchema.safeParse({ empresas: [{ id: 1, nombre: "Uno", vigente: null }] }).success).toBe(false);
  });

  it("rechaza marcar cumplimiento o dar una fecha límite sin fuente", () => {
    expect(fiscalSchema.safeParse({ ...body, obligaciones: [{ ...obligation, cumplimiento: true }] }).success).toBe(false);
    expect(fiscalSchema.safeParse({ ...body, obligaciones: [{ ...obligation, fecha_limite: "2026-12-31" }] }).success).toBe(false);
    expect(fiscalSchema.safeParse({ ...body, obligaciones: [{ ...obligation, declaracion: "presentada" }] }).success).toBe(false);
  });

  it("rechaza un territorio o un estado de regla desconocidos", () => {
    expect(taxProfileSchema.safeParse({ ...profile, territorio: "marte" }).success).toBe(false);
    expect(fiscalSchema.safeParse({ ...body, reglas: [{ ...rule, estado: "aprobada" }] }).success).toBe(false);
  });
});

describe("situación de la empresa que llega del motor", () => {
  const indicator = { id: "ingresos", nombre: "Ingresos", descripcion: "Ventas del periodo.", formula: "Movimiento de: - Ingresos", unidad: "moneda", sentido: "sube_bueno", foto_actual: false, valor: "3400", anterior: "1000", variacion: "2400", variacion_pct: "240", lectura: "mejora" };
  const body = {
    empresas: [{ id: 1, nombre: "Empresa Demo", moneda: "EUR" }],
    empresa: { id: 1, nombre: "Empresa Demo", moneda: "EUR" },
    motivo: null,
    indicadores: { periodo: { desde: "2025-04-01", hasta: "2026-03-31" }, periodo_comparacion: { desde: "2024-04-01", hasta: "2025-03-31" }, comparacion_completa: true, primer_apunte: "2020-01-02", bloques: [{ id: "resultados", titulo: "Resultados", indicadores: [indicator] }] },
    fiabilidad: { ultima_sincronizacion: "2026-11-26T08:59:50+00:00", cuadre_correcto: true, revision: null },
    atencion: { resumen: { pendientes: 0, vencidos: 0, sin_responsable: 0 }, total: 0, principales: [] },
    fiscal: { territorio: null, obligaciones: 3, por_estado: { pendiente: 3 }, declaraciones_cargadas: 0, ejercicio: 2026, conciliaciones: [{ regla: "F04", nombre: null, estado: "sin_ejecutar", motivo: null, hallazgos_abiertos: 0, importe_abierto: "0.00" }], conciliaciones_resumen: { conformes: 0, con_hallazgos: 0, sin_concluir: 1 }, deuda: { ejercicios: [2025, 2026], periodos: 0, con_saldo: 0, saldo_pendiente: "0.00", sin_declarado: 0 }, documentacion_pendiente: [{ id: "territorio", texto: "Falta indicar el territorio fiscal.", enlace: "/ajustes/fiscalidad" }] },
  };

  it("acepta la respuesta del motor, con datos y sin ellos", () => {
    expect(situationSchema.safeParse(body).success).toBe(true);
    expect(situationSchema.safeParse({ ...body, empresas: [], empresa: null, indicadores: null, motivo: "Todavía no hay datos." }).success).toBe(true);
  });

  it("un indicador sin dato llega como null, no como cero, y los importes como cadenas", () => {
    const block = (value: unknown) => ({ ...body, indicadores: { ...body.indicadores, bloques: [{ id: "r", titulo: "R", indicadores: [value] }] } });
    expect(situationSchema.safeParse(block({ ...indicator, valor: null, variacion: null, variacion_pct: null, lectura: "no_evaluable" })).success).toBe(true);
    expect(situationSchema.safeParse(block({ ...indicator, valor: 3400 })).success).toBe(false);
    expect(situationSchema.safeParse(block({ ...indicator, lectura: "bien" })).success).toBe(false);
  });
});

describe("recomendaciones que llegan del motor", () => {
  const item = {
    id: "REC-LIQ-01",
    rol: "consultor",
    area: "liquidez",
    prioridad: "alta",
    titulo: "Corregir el fondo de maniobra negativo",
    por_que: "Las deudas a corto plazo superan al activo corriente.",
    acciones: ["Revisar la previsión de tesorería."],
    como_medir: "Fondo de maniobra al cierre de cada mes.",
    limitaciones: "Puede ser estructural.",
    enlace: "/tesoreria",
    evidencias: [{ hecho: "fondo_maniobra", nombre: "Fondo de maniobra", unidad: "moneda", valor: "-1200.50", lectura: "empeora", motivo: null }],
    accion_id: null,
  };
  const body = { empresas: [{ id: 1, nombre: "Empresa Demo", moneda: "EUR" }], empresa: { id: 1, nombre: "Empresa Demo", moneda: "EUR" }, motivo: null, periodo: { desde: "2026-01-01", hasta: "2026-12-31" }, evaluadas: 15, recomendaciones: [item], no_evaluables: [{ id: "REC-AUD-01", titulo: "Resolver hallazgos", motivo: "Todavía no hay ninguna revisión." }] };

  it("acepta la respuesta del motor, con evidencias numéricas y de sí o no", () => {
    expect(recommendationsSchema.safeParse(body).success).toBe(true);
    const flag = { ...item, evidencias: [{ hecho: "cuadre_correcto", nombre: "Cuadre con Odoo correcto", unidad: "booleano", valor: false, lectura: null, motivo: null }] };
    expect(recommendationsSchema.safeParse({ ...body, recomendaciones: [flag] }).success).toBe(true);
    expect(recommendationsSchema.safeParse({ ...body, empresas: [], empresa: null, periodo: undefined, recomendaciones: [], no_evaluables: [], evaluadas: 0, motivo: "Sin datos." }).success).toBe(true);
  });

  it("rechaza importes como número y enlaces que salgan de la aplicación", () => {
    expect(recommendationsSchema.safeParse({ ...body, recomendaciones: [{ ...item, evidencias: [{ ...item.evidencias[0], valor: -1200.5 }] }] }).success).toBe(false);
    expect(recommendationsSchema.safeParse({ ...body, recomendaciones: [{ ...item, enlace: "https://example.com" }] }).success).toBe(false);
    expect(recommendationsSchema.safeParse({ ...body, recomendaciones: [{ ...item, rol: "vidente" }] }).success).toBe(false);
  });
});

describe("parámetros fiscales que llegan del motor", () => {
  const catalog = { valor: "5.2", estado: "draft", base_legal: "Ley 37/1992", articulo: "Artículo 161.1.º", url_oficial: "https://www.boe.es/buscar/act.php?id=BOE-A-1992-28740", vigente_desde: "2012-09-01", vigente_hasta: null, notas: null, revisor: null, verificado: null, utilizable: false };
  const row = { id: "iva.recargo_equivalencia_general", impuesto: "iva", nombre: "Recargo de equivalencia, general", unidad: "porcentaje", catalogo: catalog, ajuste: null, valor_aplicado: null, origen: null };
  const body = { empresas: [{ id: 1, nombre: "Empresa Demo" }], empresa: { id: 1, nombre: "Empresa Demo" }, version_catalogo: 1, territorio: "peninsula_baleares", parametros: [row], ajustes: [] };

  it("acepta un borrador que no se aplica y un ajuste manual que sí", () => {
    expect(taxParametersSchema.safeParse(body).success).toBe(true);
    const override = { id: 3, parametro: row.id, empresa_id: 1, nombre: null, unidad: null, valor: "5.2", vigente_desde: "2026-01-01", vigente_hasta: null, motivo: "Confirmado por la asesoría.", autor: "Ana", creado: "2026-11-26T10:00:00+00:00" };
    expect(taxParametersSchema.safeParse({ ...body, parametros: [{ ...row, ajuste: override, valor_aplicado: "5.2", origen: "cliente" }], ajustes: [override] }).success).toBe(true);
  });

  it("rechaza valores numéricos y fuentes que no sean oficiales", () => {
    expect(taxParametersSchema.safeParse({ ...body, parametros: [{ ...row, catalogo: { ...catalog, valor: 5.2 } }] }).success).toBe(false);
    expect(taxParametersSchema.safeParse({ ...body, parametros: [{ ...row, catalogo: { ...catalog, url_oficial: "https://blog.ejemplo.es/iva" } }] }).success).toBe(false);
    expect(taxParametersSchema.safeParse({ ...body, parametros: [{ ...row, catalogo: { ...catalog, url_oficial: "javascript:alert(1)" } }] }).success).toBe(false);
  });
});

describe("declaraciones que llegan del motor", () => {
  const declaration = { id: 1, empresa_id: 1, modelo: "303", ejercicio: 2026, periodo: "1T", tipo: "original", alcance: "completa", fecha_presentacion: "2026-04-20", justificante: null, version_formulario: null, origen: "manual", notas: null, cargada_por: "Ana", creado: "2026-11-26T10:00:00+00:00", anulada: false, motivo_anulacion: null, casillas: [{ casilla: "07", importe: "1000.00" }] };
  const current = { declaracion_id: 1, tipo: "original", fecha_presentacion: "2026-04-20", justificante: null, version_formulario: null, composicion: [1], casillas: [{ casilla: "07", importe: "1000.00" }] };
  const body = { empresas: [{ id: 1, nombre: "Empresa Demo" }], empresa: { id: 1, nombre: "Empresa Demo" }, ejercicio: 2026, modelos: ["303"], periodos: [{ modelo: "303", periodo: "1T", vigente: current, historial: [declaration] }] };

  it("acepta un periodo con versión vigente y otro con todas anuladas", () => {
    expect(declarationsSchema.safeParse(body).success).toBe(true);
    const cancelled = { ...declaration, anulada: true, motivo_anulacion: "Cargada con el periodo equivocado." };
    expect(declarationsSchema.safeParse({ ...body, periodos: [{ modelo: "303", periodo: "1T", vigente: null, historial: [cancelled] }] }).success).toBe(true);
    expect(declarationsSchema.safeParse({ ...body, empresas: [], empresa: null, periodos: [] }).success).toBe(true);
  });

  it("rechaza importes numéricos y tipos desconocidos", () => {
    expect(declarationsSchema.safeParse({ ...body, periodos: [{ ...body.periodos[0], vigente: { ...current, casillas: [{ casilla: "07", importe: 1000 }] } }] }).success).toBe(false);
    expect(declarationsSchema.safeParse({ ...body, periodos: [{ ...body.periodos[0], historial: [{ ...declaration, tipo: "rectificativa" }] }] }).success).toBe(false);
  });
});

describe("correspondencia de casillas que llega del motor", () => {
  const map = { modelo: "303", concepto: "cuota_devengada", descripcion: "Cuota de IVA devengada.", etiqueta: "cuota devengada", necesita_cuentas: false, historial: [{ vigente_desde: "2026-01-01", casillas: ["27"], cuentas: null, actualizado: "2026-11-27T10:00:00+00:00" }] };

  it("acepta una correspondencia con historial y otra todavía sin indicar", () => {
    expect(boxMapsSchema.safeParse({ mapas: [map] }).success).toBe(true);
    expect(boxMapsSchema.safeParse({ mapas: [{ ...map, historial: [] }] }).success).toBe(true);
  });

  it("acepta las cuentas del libro en retenciones y rechaza cuentas que no son una lista", () => {
    const withheld = { ...map, modelo: "111", concepto: "retenciones", necesita_cuentas: true, historial: [{ ...map.historial[0], cuentas: ["4751"] }] };
    expect(boxMapsSchema.safeParse({ mapas: [map, withheld] }).success).toBe(true);
    expect(boxMapsSchema.safeParse({ mapas: [{ ...withheld, historial: [{ ...withheld.historial[0], cuentas: "4751" }] }] }).success).toBe(false);
  });

  it("rechaza casillas que no son una lista de textos", () => {
    expect(boxMapsSchema.safeParse({ mapas: [{ ...map, historial: [{ ...map.historial[0], casillas: "27" }] }] }).success).toBe(false);
  });
});

describe("puente del impuesto sobre sociedades que llega del motor", () => {
  const adjustment = { id: 1, empresa_id: 1, ejercicio: 2025, tipo: "ajuste_base", concepto: "Sanción", importe: "2000.00", soporte: "Resolución del expediente 2025/17.", creado_por: "Ana", creado: "2026-11-27T10:00:00+00:00", anulado: false, motivo_anulacion: null };
  const bridge = { periodo: { desde: "2025-01-01", hasta: "2025-12-31" }, resultado_contable: "80000.00", impuesto_contabilizado: "0.00", ajustes: [adjustment], total_ajustes: "2000.00", base_imponible: "82000.00", tipo: { valor: "25", origen: "cliente", motivo: null }, cuota: "20500.00", pagos_a_cuenta: [{ ...adjustment, id: 2, tipo: "pago_a_cuenta", importe: "6000.00" }], total_pagos: "6000.00", a_ingresar: "14500.00", notas: ["Simulación estatal."] };
  const body = { empresas: [{ id: 1, nombre: "Empresa Demo" }], empresa: { id: 1, nombre: "Empresa Demo" }, ejercicio: 2025, motivo: null, puente: bridge, historial: [adjustment] };

  it("acepta un puente completo, uno sin tipo verificado y uno que no existe", () => {
    expect(corporateBridgeSchema.safeParse(body).success).toBe(true);
    const noRate = { ...bridge, tipo: { valor: null, origen: null, motivo: "El parámetro del catálogo está en borrador." }, cuota: null, a_ingresar: null };
    expect(corporateBridgeSchema.safeParse({ ...body, puente: noRate }).success).toBe(true);
    expect(corporateBridgeSchema.safeParse({ ...body, puente: null, motivo: "Régimen foral." }).success).toBe(true);
  });

  it("rechaza importes numéricos y tipos de ajuste desconocidos", () => {
    expect(corporateBridgeSchema.safeParse({ ...body, puente: { ...bridge, cuota: 20500 } }).success).toBe(false);
    expect(corporateBridgeSchema.safeParse({ ...body, historial: [{ ...adjustment, tipo: "otro" }] }).success).toBe(false);
  });
});

describe("deuda tributaria que llega del motor", () => {
  const event = { id: 1, empresa_id: 1, modelo: "111", ejercicio: 2025, periodo: "2T", tipo: "pago", fecha: "2026-01-15", importe: "2000.00", referencia: "TRF-0001", evidencia: "Justificante del cargo en el banco.", estado: "acreditado", vence_nuevo: null, apunte_banco_id: null, registrado_por: "Ana", creado: "2026-11-27T10:00:00+00:00", anulado: false, motivo_anulacion: null };
  const debt = { modelo: "111", periodo: "2T", declarado: "3200.00", motivo: null, pagado: "2000.00", compensado: "0.00", pendiente_de_acreditar: "1200.00", ajustes: "0.00", aplazamiento: null, saldo: "1200.00", estado: "pendiente", eventos: [event, { ...event, id: 2, importe: "1200.00", estado: "pendiente" }] };
  const body = { empresas: [{ id: 1, nombre: "Empresa Demo" }], empresa: { id: 1, nombre: "Empresa Demo" }, ejercicio: 2025, deudas: [debt] };

  it("acepta el caso D: 2.000 acreditados y 1.200 pendientes de acreditar", () => {
    expect(taxDebtSchema.safeParse(body).success).toBe(true);
  });

  it("acepta una deuda cuyo declarado se desconoce, sin inventar un cero", () => {
    const unknown = { ...debt, declarado: null, saldo: null, estado: "sin_declarado", motivo: "Falta indicar qué casilla del modelo es el importe a ingresar.", eventos: [] };
    expect(taxDebtSchema.safeParse({ ...body, deudas: [unknown] }).success).toBe(true);
    expect(taxDebtSchema.safeParse({ ...body, deudas: [{ ...unknown, estado: "vencida" }] }).success).toBe(false);
  });

  it("rechaza importes numéricos, estados y tipos de evento desconocidos", () => {
    expect(taxDebtSchema.safeParse({ ...body, deudas: [{ ...debt, saldo: 1200 }] }).success).toBe(false);
    expect(taxDebtSchema.safeParse({ ...body, deudas: [{ ...debt, eventos: [{ ...event, tipo: "condonacion" }] }] }).success).toBe(false);
    expect(taxDebtSchema.safeParse({ ...body, deudas: [{ ...debt, eventos: [{ ...event, estado: "cobrado" }] }] }).success).toBe(false);
  });
});

describe("situación fiscal que llega del motor", () => {
  const body = {
    empresas: [{ id: 1, nombre: "Empresa Demo" }],
    empresa: { id: 1, nombre: "Empresa Demo" },
    ejercicio: 2025,
    perfil: { vigente_desde: null, territorio: null, criterio_caja: null, sii: null, prorrata: null, actualizado: null },
    periodos: [{ modelo: "303", periodo: "3T", declaracion: { tipo: "original", fecha_presentacion: "2025-10-20", justificante: null, versiones: 1 }, deuda: null }],
    controles: [{ regla: "F04", nombre: "Libro de IVA contra la declaración del 303", estado: "no_probado", motivo: "Falta indicar las casillas.", hallazgos_abiertos: 0, importe_abierto: "0.00" }],
    revision: { id: 1, fecha: "2026-11-27T10:00:00+00:00" },
    faltan: [{ id: "territorio", texto: "Indica el territorio fiscal de la empresa.", enlace: "/ajustes/fiscalidad" }],
    nota: "Un control «no probado» no es un control aprobado.",
  };

  it("acepta una situación con controles sin probar, una deuda desconocida y lo que falta", () => {
    expect(fiscalSummarySchema.safeParse(body).success).toBe(true);
    expect(fiscalSummarySchema.safeParse({ ...body, empresas: [], empresa: null, perfil: null, periodos: [], controles: [], faltan: [] }).success).toBe(true);
  });

  it("rechaza enlaces que salgan de la aplicación y estados de control inventados", () => {
    expect(fiscalSummarySchema.safeParse({ ...body, faltan: [{ id: "x", texto: "x", enlace: "https://example.com" }] }).success).toBe(false);
    expect(fiscalSummarySchema.safeParse({ ...body, controles: [{ ...body.controles[0], estado: "aprobado" }] }).success).toBe(false);
    expect(fiscalSummarySchema.safeParse({ ...body, controles: [{ ...body.controles[0], importe_abierto: 210 }] }).success).toBe(false);
  });
});
