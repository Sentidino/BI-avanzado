import { describe, expect, it } from "vitest";

import { effectiveModules, moduleDenied, moduleOfCategory, parseAddonModules, parseModules, ROLE_MODULES } from "@/lib/modules";

describe("módulos por rol y usuario", () => {
  it("sin configurar, cada rol ve lo que veía antes: Finanzas", () => {
    expect(effectiveModules("lector", null, null)).toEqual(["finanzas"]);
    expect(effectiveModules("cliente_admin", null, undefined)).toEqual(["finanzas"]);
  });

  it("el rol manda salvo que el usuario tenga los suyos", () => {
    expect(effectiveModules("lector", null, ["crm"])).toEqual(["crm"]);
    expect(effectiveModules("lector", ["finanzas", "crm"], ["crm"])).toEqual(["finanzas", "crm"]);
    // Una lista vacía es «nada», no «lo del rol».
    expect(effectiveModules("lector", [], ["finanzas"])).toEqual([]);
  });

  it("Sentidiño lo ve todo, configure lo que configure el cliente", () => {
    expect(effectiveModules("sentidino_admin", [], [])).toEqual(["finanzas", "crm", "bi_plus", "simulador"]);
  });

  it("ignora módulos desconocidos y no repite", () => {
    expect(parseModules(["crm", "inventado", "crm", "finanzas"])).toEqual(["finanzas", "crm"]);
    expect(parseModules("finanzas")).toBeNull();
    expect(parseModules(["bi_plus", "finanzas"])).toEqual(["finanzas", "bi_plus"]);
  });

  it("las métricas comerciales son del CRM y el resto de Finanzas", () => {
    expect(moduleOfCategory("comercial")).toBe("crm");
    expect(moduleOfCategory("tesoreria")).toBe("finanzas");
    expect(moduleOfCategory(undefined)).toBe("finanzas");
    expect(moduleDenied("crm")).toContain("acceso a CRM.");
  });

  describe("simulador: solo usuario a usuario (decisión S8)", () => {
    it("nunca llega por el rol ni por la lista propia, aunque esté guardado ahí", () => {
      expect(ROLE_MODULES).not.toContain("simulador");
      expect(parseModules(["finanzas", "simulador"])).toEqual(["finanzas"]);
      expect(effectiveModules("cliente_admin", null, ["finanzas", "simulador"])).toEqual(["finanzas"]);
      expect(effectiveModules("asesoria", ["simulador"], null)).toEqual([]);
    });

    it("se suma a lo que ya ve la persona sin romper la herencia del rol", () => {
      expect(effectiveModules("cliente_admin", null, null, ["simulador"])).toEqual(["finanzas", "simulador"]);
      expect(effectiveModules("lector", null, ["crm"], ["simulador"])).toEqual(["crm", "simulador"]);
    });

    it("quien solo ve la cartera de un comercial no lo tiene aunque se le active", () => {
      expect(effectiveModules("lector", null, null, ["simulador"], 7)).toEqual(["finanzas"]);
      expect(effectiveModules("lector", null, null, ["simulador"], null)).toEqual(["finanzas", "simulador"]);
    });

    it("de los adicionales guardados solo cuenta lo que se activa por usuario", () => {
      expect(parseAddonModules(["simulador", "crm", "inventado"])).toEqual(["simulador"]);
      expect(parseAddonModules(null)).toEqual([]);
    });
  });
});
