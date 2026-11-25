import { describe, expect, it } from "vitest";

import { effectiveModules, moduleDenied, moduleOfCategory, parseModules } from "@/lib/modules";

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
    expect(effectiveModules("sentidino_admin", [], [])).toEqual(["finanzas", "crm", "bi_plus"]);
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
});
