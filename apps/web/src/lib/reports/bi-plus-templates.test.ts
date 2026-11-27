import { describe, expect, it } from "vitest";

import { BI_PLUS_TEMPLATES, biPlusTemplate, instantiateTemplate } from "./bi-plus-templates";
import { DEFAULT_SLUGS } from "./defaults";
import { BI_PLUS_BLOCKS, reportSchema } from "./schema";

const IDS = [
  "auditoria-integral",
  "cierre-mensual",
  "auditoria-resultados",
  "bancos-y-caja",
  "clientes-y-proveedores",
  "fiscal-preventivo",
  "diagnostico-de-direccion",
  "plan-a-90-dias",
  "seguimiento-correctivo",
];

describe("plantillas de informe de BI+", () => {
  it("están las nueve de la fase 07b, sin las de escenarios", () => {
    expect(BI_PLUS_TEMPLATES.map((template) => template.id)).toEqual(IDS);
  });

  it.each(IDS)("%s cumple el esquema y vuelve igual tras exportar e importar", (id) => {
    const config = instantiateTemplate(id);
    expect(reportSchema.parse(JSON.parse(JSON.stringify(config)))).toEqual(config);
    expect(config.plantilla).toBe(id);
    expect(config.slug).toBe(id);
  });

  it("todas abren con el contexto y cierran con las limitaciones", () => {
    for (const template of BI_PLUS_TEMPLATES) {
      const elements = [...instantiateTemplate(template.id).elementos].sort((a, b) => a.pos.y - b.pos.y);
      const blocks = elements.map((element) => (element.tipo === "bi_plus" ? element.bloque : element.tipo));
      expect(blocks[0], template.id).toBe("contexto");
      expect(blocks.at(-1), template.id).toBe("limitaciones");
    }
  });

  it("usan los siete bloques nuevos entre todas", () => {
    const used = new Set(BI_PLUS_TEMPLATES.flatMap((template) => instantiateTemplate(template.id).elementos.flatMap((element) => (element.tipo === "bi_plus" ? [element.bloque] : []))));
    expect([...used].sort()).toEqual([...BI_PLUS_BLOCKS].sort());
  });

  it("ninguna pisa una página de partida y los elementos de cada una no se repiten ni se solapan", () => {
    for (const template of BI_PLUS_TEMPLATES) {
      expect(DEFAULT_SLUGS).not.toContain(template.id);
      const config = instantiateTemplate(template.id);
      expect(new Set(config.elementos.map((element) => element.id)).size).toBe(config.elementos.length);
      const rows = config.elementos.map((element) => element.pos.y);
      expect(new Set(rows).size, `${template.id}: dos elementos en la misma fila`).toBe(rows.length);
    }
  });

  it("las plantillas por familia limitan los controles a su familia", () => {
    const families = (id: string) => instantiateTemplate(id).elementos.flatMap((element) => (element.tipo === "bi_plus" && element.bloque === "hallazgos" ? element.familias : []));
    expect(families("auditoria-resultados")).toEqual(["pyg"]);
    expect(families("bancos-y-caja")).toEqual(["bancos", "caja", "tesoreria"]);
    expect(families("fiscal-preventivo")).toEqual(["fiscal"]);
  });

  it("un identificador de plantilla inexistente se rechaza", () => {
    expect(biPlusTemplate("no-existe")).toBeUndefined();
    expect(() => instantiateTemplate("no-existe")).toThrow(/no existe/);
  });
});

describe("bloques de BI+ en el esquema", () => {
  const base = { esquema: 1, slug: "prueba", titulo: "Prueba" };
  const block = (extra: Record<string, unknown>) => ({ id: "b", tipo: "bi_plus", pos: { x: 0, y: 0, w: 12, h: 1 }, ...extra });

  it("un bloque con un identificador que no está en la lista se rechaza", () => {
    expect(reportSchema.safeParse({ ...base, elementos: [block({ bloque: "inventado" })] }).success).toBe(false);
    expect(reportSchema.safeParse({ ...base, elementos: [block({ bloque: "cobertura" })] }).success).toBe(true);
  });

  it("una familia con formato inválido o un campo desconocido se rechazan", () => {
    expect(reportSchema.safeParse({ ...base, elementos: [block({ bloque: "hallazgos", familias: ["PYG"] })] }).success).toBe(false);
    expect(reportSchema.safeParse({ ...base, elementos: [block({ bloque: "hallazgos", sql: "select 1" })] }).success).toBe(false);
  });

  it("los valores por defecto: todas las familias, 25 filas y solo los abiertos", () => {
    const parsed = reportSchema.parse({ ...base, elementos: [block({ bloque: "hallazgos" })] });
    expect(parsed.elementos[0]).toMatchObject({ familias: [], limite: 25, solo_abiertos: true });
  });
});
