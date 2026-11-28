import { describe, expect, it } from "vitest";

import { isActive, navFor } from "./nav";

const labels = (groups: ReturnType<typeof navFor>) => groups.map((g) => [g.label, g.items.map((i) => i.label)]);

describe("navFor", () => {
  it("un lector solo con CRM no ve Finanzas ni Ajustes", () => {
    expect(labels(navFor({ modules: ["crm"], role: "lector" }))).toEqual([
      ["CRM y ventas", ["Acción de hoy", "Preparar la llamada", "Previsión", "Previsión de cierre", "Ganadas y perdidas", "Origen", "Velocidad", "Actividad", "Contratación", "Informes comerciales", "LinkedIn"]],
      ["Herramientas", ["Preguntar"]],
    ]);
  });

  it("un administrador con los dos módulos ve todo, Ajustes incluido", () => {
    const groups = navFor({ modules: ["finanzas", "crm"], role: "cliente_admin" });
    expect(groups.map((g) => g.id)).toEqual(["finanzas", "crm", "herramientas"]);
    expect(groups.at(-1)!.items.map((i) => i.label)).toEqual(["Preguntar", "Ajustes"]);
  });

  it("Mi dashboard va en Finanzas, justo tras el Resumen, y no aparece sin ese módulo", () => {
    const finance = navFor({ modules: ["finanzas"], role: "lector" })[0]!;
    expect(finance.items.slice(0, 2).map((item) => item.label)).toEqual(["Resumen", "Mi dashboard"]);
    expect(labels(navFor({ modules: ["crm"], role: "lector" })).flatMap(([, items]) => items)).not.toContain("Mi dashboard");
  });

  it("sin módulos no hay nada que preguntar", () => {
    expect(navFor({ modules: [], role: "lector" })).toEqual([]);
  });

  it("Sentidiño BI+ es un grupo propio, solo con su módulo, y enseña solo lo que ya funciona", () => {
    expect(navFor({ modules: ["finanzas"], role: "cliente_admin" }).map((g) => g.id)).not.toContain("bi_plus");
    const groups = navFor({ modules: ["finanzas", "bi_plus"], role: "lector" });
    expect(labels(groups)).toContainEqual(["Sentidiño BI+", ["Situación de la empresa", "Mejoras y recomendaciones", "Centro de auditoría", "Hallazgos", "Diagnóstico de negocio", "Plan de mejora", "Escenarios", "Fiscalidad"]]);
    expect(groups.map((g) => g.id)).toEqual(["finanzas", "bi_plus", "herramientas"]);
    // Solo con BI+ no hay asistente: no tiene métricas que consultar.
    expect(labels(navFor({ modules: ["bi_plus"], role: "lector" }))).toEqual([["Sentidiño BI+", ["Situación de la empresa", "Mejoras y recomendaciones", "Centro de auditoría", "Hallazgos", "Diagnóstico de negocio", "Plan de mejora", "Escenarios", "Fiscalidad"]]]);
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

describe("informes del CRM con entrada propia", () => {
  const reports = { href: "/crm/informes", except: ["/crm/informes/ganadas", "/crm/informes/velocidad"] };

  it("«Informes comerciales» no se marca en los que tienen su entrada", () => {
    expect(isActive(reports, "/crm/informes")).toBe(true);
    expect(isActive(reports, "/crm/informes/salud")).toBe(true);
    expect(isActive(reports, "/crm/informes/ganadas")).toBe(false);
    expect(isActive(reports, "/crm/informes/ganadas/otra")).toBe(false);
    expect(isActive({ href: "/crm/informes/ganadas" }, "/crm/informes/ganadas")).toBe(true);
  });

  it("las cuatro entradas llevan a su informe y salen para quien tiene CRM", () => {
    const crm = navFor({ modules: ["crm"], role: "lector" })[0]!;
    const hrefs = Object.fromEntries(crm.items.map((item) => [item.label, item.href]));
    expect(hrefs["Previsión de cierre"]).toBe("/crm/informes/cierre");
    expect(hrefs["Ganadas y perdidas"]).toBe("/crm/informes/ganadas");
    expect(hrefs["Origen"]).toBe("/crm/informes/origen");
    expect(hrefs["Velocidad"]).toBe("/crm/informes/velocidad");
    // «Previsión» sigue siendo la previsión de contratación.
    expect(hrefs["Previsión"]).toBe("/crm");
  });
});

describe("buscador de clientes", () => {
  const finance = () => navFor({ modules: ["finanzas"], role: "lector" }).flatMap((g) => g.items);
  const item = (label: string) => finance().find((i) => i.label === label);

  it("está en Finanzas y «Clientes» no se marca a la vez en su ruta", () => {
    const clients = item("Clientes");
    const search = item("Buscar un cliente");
    expect(clients && search).toBeTruthy();
    expect(isActive(search!, "/clientes/buscar")).toBe(true);
    expect(isActive(clients!, "/clientes/buscar")).toBe(false);
    expect(isActive(clients!, "/clientes")).toBe(true);
  });

  it("el simulador tiene su grupo solo si la persona lo tiene activado", () => {
    const withIt = navFor({ modules: ["finanzas", "simulador"], role: "lector" });
    expect(withIt.find((group) => group.id === "simulador")?.items.map((item) => item.href)).toEqual(["/simulador"]);
    expect(navFor({ modules: ["finanzas"], role: "cliente_admin" }).some((group) => group.id === "simulador")).toBe(false);
  });
});
