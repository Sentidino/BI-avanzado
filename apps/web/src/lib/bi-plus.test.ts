import { describe, expect, it } from "vitest";

import { labEnabled } from "@/lib/bi-plus-lab";
import { auditSettingsSchema, controlsSchema, findingDetailSchema, latestRunSchema, runSchema } from "@/lib/bi-plus-schema";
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
