import { describe, expect, it } from "vitest";

import { isActive, navFor } from "./nav";

const labels = (groups: ReturnType<typeof navFor>) => groups.map((g) => [g.label, g.items.map((i) => i.label)]);

describe("navFor", () => {
  it("un lector solo con CRM no ve Finanzas ni Ajustes", () => {
    expect(labels(navFor({ modules: ["crm"], role: "lector" }))).toEqual([
      ["CRM y ventas", ["Acción de hoy", "Preparar la llamada", "Previsión", "Actividad", "Contratación", "Informes comerciales", "LinkedIn"]],
      ["Herramientas", ["Preguntar"]],
    ]);
  });

  it("un administrador con los dos módulos ve todo, Ajustes incluido", () => {
    const groups = navFor({ modules: ["finanzas", "crm"], role: "cliente_admin" });
    expect(groups.map((g) => g.id)).toEqual(["finanzas", "crm", "herramientas"]);
    expect(groups.at(-1)!.items.map((i) => i.label)).toEqual(["Preguntar", "Ajustes"]);
  });

  it("sin módulos no hay nada que preguntar", () => {
    expect(navFor({ modules: [], role: "lector" })).toEqual([]);
  });
});

describe("isActive", () => {
  it("marca subrutas salvo en los enlaces exactos", () => {
    expect(isActive({ href: "/informes" }, "/informes/flujo-de-caja-libre")).toBe(true);
    expect(isActive({ href: "/crm", exact: true }, "/crm/hoy")).toBe(false);
    expect(isActive({ href: "/crm", exact: true }, "/crm")).toBe(true);
    expect(isActive({ href: "/ventas" }, "/ventas-2")).toBe(false);
  });
});
