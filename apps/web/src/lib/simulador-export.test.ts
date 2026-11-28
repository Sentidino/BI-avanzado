import { describe, expect, it } from "vitest";

import { compareSheets, fileSlug, labSheets, LIMITS_NOTE, SIM_LABEL } from "./simulador-export";
import { labSchema, type Lab } from "./simulador-lab";
import type { Compare } from "./simulador-scenarios";
import { buildSimWorkbook, sheetName } from "./simulador-xlsx";

const indicators = (result: string, cash: string, deficit: string[] = []) => ({
  ventas_total: "120000.00",
  ebitda_total: "40500.00",
  resultado_total: result,
  caja_inicial: "50500.00",
  caja_final: cash,
  caja_minima: { importe: cash, mes: "2027-01" },
  meses_en_deficit: deficit,
  punto_de_equilibrio: { evaluable: false, motivo: "x" },
});
const run = (result: string, cash: string, deficit: string[] = []) => ({
  meses: ["2026-12", "2027-01"],
  pyg: { ventas: ["10000.00", "10000.00"], resultado: ["1.00", "2.00"] },
  caja: { caja_final: ["30000.00", cash] },
  indicadores: indicators(result, cash, deficit),
  alertas: deficit.length ? [{ codigo: "deficit", texto: "La caja queda en negativo." }] : [],
});
const lab: Lab = labSchema.parse({
  etiqueta: SIM_LABEL,
  empresa: { id: 1, nombre: "Empresa Demo" },
  corte: "2026-11-30",
  avisos: ["Faltan datos de personal."],
  fiable: true,
  fuera_del_plan: {},
  plan: { anio: 2026, mes_inicio: 12, horizonte: 2, ventas: [{ id: "v", nombre: "Equipos", proveedor: null }], puestos: [], dias_cobro: "30", dias_pago: "30" },
  origen: {},
  proveedores_principales: [],
  base: run("40500.00", "20000.00"),
  escenario: run("54300.00", "-3000.00", ["2027-01"]),
  diferencias: { ventas: "5000.00", resultado: "13800.00", resultado_pct: "34.07", caja_minima: "-23000.00", caja_final: "-1.50" },
  descomposicion: { efectos: [{ palanca: "precio_pct", etiqueta: "Precio de venta", efecto_resultado: "13800.00", efecto_caja_final: "13000.00" }], total: { resultado: "13800.00", caja_final: "13000.00" } },
  sensibilidad: { aviso: "No se suman.", filas: [] },
});

describe("hojas del laboratorio", () => {
  const sheets = labSheets({ lab, levers: ["Precio +10,0 %"], scenarioName: "Subida de precios" });

  it("saca las cinco hojas, con las cifras tal como las dio el motor", () => {
    expect(sheets.map((s) => s.name)).toEqual(["Resumen", "Mes a mes", "Qué explica la diferencia", "Palancas", "Notas"]);
    const [summary] = sheets;
    expect(summary?.columns.map((c) => c.label)).toEqual(["Concepto", "Plan", "Escenario «Subida de precios»", "Diferencia"]);
    expect(summary?.rows[0]).toEqual(["Ventas del periodo (€)", "120000.00", "120000.00", "5000.00"]);
    expect(summary?.rows[1]).toEqual(["Resultado del periodo (€)", "40500.00", "54300.00", "13800.00"]);
    expect(summary?.rows[2]).toEqual(["Variación del resultado (%)", null, null, "34.07"]);
    expect(summary?.rows[5]).toEqual(["Meses sin caja (nº)", "0", "1", null]);
  });

  it("no inventa ni calcula nada: la diferencia es la del motor aunque no cuadre con la resta", () => {
    // El motor dice -1.50 de caja al final; restar las cifras daría otra cosa y no se corrige aquí.
    const row = sheets[0]?.rows[4];
    expect(row).toEqual(["Caja al final (€)", "20000.00", "-3000.00", "-1.50"]);
  });

  it("el mes a mes trae una fila por mes con plan y escenario lado a lado", () => {
    const monthly = sheets[1];
    expect(monthly?.rows).toHaveLength(2);
    expect(monthly?.rows[1]).toEqual(["ene 27", "10000.00", "10000.00", "2.00", "2.00", "20000.00", "-3000.00"]);
  });

  it("las palancas, el efecto de cada una y las notas salen en sus hojas", () => {
    expect(sheets[2]?.rows).toEqual([["Precio de venta", "13800.00", "13000.00"], ["Total", "13800.00", "13000.00"]]);
    expect(sheets[3]?.rows).toEqual([["Precio +10,0 %"]]);
    expect(sheets[4]?.rows.map((r) => r[0])).toEqual([LIMITS_NOTE, "Faltan datos de personal.", "La caja queda en negativo."]);
  });

  it("sin palancas ni nombre lo dice y llama al escenario «Escenario»", () => {
    const plain = labSheets({ lab, levers: [] });
    expect(plain[3]?.rows).toEqual([["Nada: el escenario es igual que el plan"]]);
    expect(plain[0]?.columns[2]?.label).toBe("Escenario");
  });
});

describe("hojas de la comparación", () => {
  const compare: Compare = {
    plan_id: 1,
    etiqueta: SIM_LABEL,
    columnas: [
      { id: 1, nombre: "Base", palancas: {}, vigente: true, indicadores: indicators("26100.00", "9000.00"), diferencias: null },
      {
        id: 2,
        nombre: "Prudente",
        palancas: {},
        vigente: false,
        indicadores: indicators("20700.00", "4000.00", ["2027-01"]),
        diferencias: { ventas: "-10000.00", resultado: "-5400.00", resultado_pct: "-20.69", caja_minima: "-5000.00", caja_final: "-5000.00" },
      },
    ],
  };
  const sheets = compareSheets(compare, ["Sin tocar nada: es el plan tal cual", "Volumen −10,0 %"]);

  it("una columna por escenario y la referencia marcada", () => {
    expect(sheets.map((s) => s.name)).toEqual(["Comparación", "Escenarios", "Notas"]);
    expect(sheets[0]?.columns.map((c) => c.label)).toEqual(["Concepto", "Base (referencia)", "Prudente"]);
    expect(sheets[0]?.rows[1]).toEqual(["Resultado del periodo (€)", "26100.00", "20700.00"]);
    // La referencia no tiene diferencia consigo misma; la otra, la del motor.
    expect(sheets[0]?.rows[5]).toEqual(["Diferencia de resultado frente a la referencia (€)", null, "-5400.00"]);
    expect(sheets[0]?.rows[6]).toEqual(["Diferencia de resultado frente a la referencia (%)", null, "-20.69"]);
  });

  it("dice qué se movió, los meses sin caja y si el plan cambió después de guardar", () => {
    expect(sheets[1]?.rows[0]).toEqual(["Base", "Sin tocar nada: es el plan tal cual", "Ninguno", "Sí"]);
    expect(sheets[1]?.rows[1]).toEqual(["Prudente", "Volumen −10,0 %", expect.stringMatching(/^1 mes, desde/), "No: el plan cambió después de guardarlo"]);
    expect(sheets[2]?.rows[1]?.[0]).toMatch(/recalculados con el plan actual.*«Base»/);
  });
});

describe("libro de Excel", () => {
  it("lleva la etiqueta de simulación en lo más alto de cada hoja y en las propiedades", async () => {
    const sheets = labSheets({ lab, levers: ["Precio +10,0 %"] });
    const blob = await buildSimWorkbook({ title: "Plan 2027", subtitle: "Plan 2027 · 2 meses", sheets });
    const { Workbook } = await import("exceljs");
    const workbook = new Workbook();
    await workbook.xlsx.load(await blob.arrayBuffer());
    expect(workbook.worksheets.map((s) => s.name)).toEqual(sheets.map((s) => sheetName(s.name)));
    for (const sheet of workbook.worksheets) {
      expect(sheet.getCell("A1").value).toBe(SIM_LABEL);
      expect(sheet.getCell("A2").value).toBe("Plan 2027 · 2 meses");
    }
    expect(workbook.title).toContain(SIM_LABEL);
    // Las cifras son números de verdad (se pueden sumar en Excel), no texto.
    const summary = workbook.getWorksheet("Resumen");
    expect(summary?.getCell("A4").value).toBe("Concepto");
    expect(summary?.getCell("B5").value).toBe(120000);
    expect(summary?.getCell("D6").value).toBe(13800);
    expect(summary?.getCell("D7").value).toBe(34.07);
    expect(summary?.getCell("D9").value).toBe(-1.5);
    // Un nombre que parece una fórmula se queda como texto.
    const odd = await buildSimWorkbook({ title: "x", subtitle: "y", sheets: [{ name: "Notas", columns: [{ label: "Texto" }], rows: [["=1+1"]] }] });
    const reread = new Workbook();
    await reread.xlsx.load(await odd.arrayBuffer());
    expect(reread.getWorksheet("Notas")?.getCell("A5").value).toBe("=1+1");
  });

  it("los nombres de hoja respetan los límites de Excel", () => {
    expect(sheetName("Qué explica la diferencia")).toBe("Qué explica la diferencia");
    expect(sheetName("a/b?c*d[e]f:g")).toBe("a b c d e f g");
    expect(sheetName("x".repeat(40))).toHaveLength(31);
    expect(sheetName("   ")).toBe("Hoja");
  });
});

describe("nombre de archivo", () => {
  it("sin tildes, en minúsculas y con guiones", () => {
    expect(fileSlug("Presupuesto 2027 — Sentidiño, S.L.")).toBe("presupuesto-2027-sentidino-s-l");
    expect(fileSlug("¿¿??")).toBe("plan");
    expect(fileSlug("a".repeat(80))).toHaveLength(50);
  });
});
