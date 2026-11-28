import { describe, expect, it } from "vitest";

import { can, CAPABILITIES, type Capability } from "./capabilities";
import { effectiveModules } from "./modules";
import { ROLES } from "./roles";

describe("permisos por capacidad", () => {
  it("la asesoría configura la fiscalidad y carga declaraciones, pero no verifica reglas", () => {
    expect(can("asesoria", "fiscal.configurar")).toBe(true);
    expect(can("asesoria", "fiscal.cargar_declaracion")).toBe(true);
    expect(can("asesoria", "fiscal.ajustar_parametro")).toBe(true);
    expect(can("asesoria", "fiscal.registrar_ajuste")).toBe(true);
    expect(can("asesoria", "fiscal.registrar_pago")).toBe(true);
    expect(can("asesoria", "fiscal.verificar_regla")).toBe(false);
  });

  it("crear escenarios lo pueden hacer el administrador, la asesoría y Sentidiño, no un lector", () => {
    expect(ROLES.filter((role) => can(role, "escenarios.crear")).sort()).toEqual(["asesoria", "cliente_admin", "sentidino_admin"]);
    expect(can("lector", "escenarios.crear")).toBe(false);
  });

  it("un lector no tiene ninguna capacidad fiscal", () => {
    for (const capability of Object.keys(CAPABILITIES) as Capability[]) expect(can("lector", capability), capability).toBe(false);
  });

  it("verificar una regla normativa es solo de Sentidiño", () => {
    expect(ROLES.filter((role) => can(role, "fiscal.verificar_regla"))).toEqual(["sentidino_admin"]);
    expect(can("cliente_admin", "fiscal.configurar")).toBe(true);
  });

  it("Sentidiño tiene todas las capacidades, para poder dar soporte", () => {
    for (const capability of Object.keys(CAPABILITIES) as Capability[]) expect(can("sentidino_admin", capability), capability).toBe(true);
  });

  it("la asesoría ve por defecto Finanzas y Sentidiño BI+, y el cliente puede cambiarlo", () => {
    expect(effectiveModules("asesoria", null, null)).toEqual(["finanzas", "bi_plus"]);
    expect(effectiveModules("asesoria", null, ["finanzas"])).toEqual(["finanzas"]);
  });

  it("crear y editar planes del simulador: administrador, asesoría y Sentidiño, no un lector", () => {
    expect(ROLES.filter((role) => can(role, "simulador.editar")).sort()).toEqual(["asesoria", "cliente_admin", "sentidino_admin"]);
  });
});
