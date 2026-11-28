import { describe, expect, it } from "vitest";

import { newPlanInput, periodLabel, settingsInput } from "./simulador-schema";

const base = { nombre: "Plan 2027", origen: "odoo", empresa: "1", anio: "2027", mes_inicio: "1", horizonte: "12", compartido: false };

describe("simulador: textos y validación de formularios", () => {
  it("dice el periodo en palabras, también cuando cruza de año", () => {
    expect(periodLabel(2027, 1, 12)).toBe("De enero de 2027 a diciembre de 2027 (12 meses)");
    expect(periodLabel(2026, 7, 18)).toBe("De julio de 2026 a diciembre de 2027 (18 meses)");
    expect(periodLabel(2027, 3, 1)).toBe("De marzo de 2027 a marzo de 2027 (1 mes)");
  });

  it("acepta un plan válido y limpia el nombre", () => {
    const parsed = newPlanInput.parse({ ...base, nombre: "  Plan   2027 " });
    expect(parsed).toMatchObject({ nombre: "Plan 2027", empresa: 1, anio: 2027, horizonte: 12 });
  });

  it("explica cada error junto a su campo", () => {
    const errors = newPlanInput.safeParse({ ...base, nombre: "ab", horizonte: "40", mes_inicio: "0" });
    expect(errors.success).toBe(false);
    const byField = Object.fromEntries((errors.error?.issues ?? []).map((issue) => [String(issue.path[0]), issue.message]));
    expect(byField).toMatchObject({ nombre: "Pon un nombre de al menos tres letras.", horizonte: "El plan puede durar de 1 a 36 meses.", mes_inicio: "Elige el mes en que empieza el plan." });
  });

  it("para partir de Odoo pide la empresa; desde cero no", () => {
    const missing = newPlanInput.safeParse({ ...base, empresa: "" });
    expect(missing.success).toBe(false);
    expect(missing.error?.issues[0]).toMatchObject({ path: ["empresa"], message: "Para partir de los datos de Odoo, elige la empresa." });
    expect(newPlanInput.safeParse({ ...base, origen: "cero", empresa: "" }).success).toBe(true);
  });

  it("valida los ajustes: mes vacío es enero del año siguiente y el sector debe ser conocido", () => {
    const ok = settingsInput.parse({ horizonte: "12", mes_inicio: "", sector: "", compartir_por_defecto: false, ayuda_claude: true, max_escenarios: "20" });
    expect(ok).toMatchObject({ mes_inicio: null, sector: null, horizonte: 12 });
    expect(settingsInput.safeParse({ horizonte: "12", mes_inicio: "", sector: "minería", compartir_por_defecto: false, ayuda_claude: true, max_escenarios: "20" }).success).toBe(false);
  });
});
