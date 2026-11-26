import { describe, expect, it } from "vitest";

import { hasRole, isRole, ROLE_LABELS, ROLES } from "./roles";

describe("roles", () => {
  it("hay exactamente cuatro roles, todos con etiqueta", () => {
    expect(ROLES).toEqual(["sentidino_admin", "cliente_admin", "asesoria", "lector"]);
    for (const role of ROLES) expect(ROLE_LABELS[role]).toBeTruthy();
  });

  it("reconoce solo los roles válidos", () => {
    expect(isRole("lector")).toBe(true);
    expect(isRole("superusuario")).toBe(false);
    expect(isRole(undefined)).toBe(false);
  });

  it("cada rol incluye a los inferiores y no a los superiores", () => {
    expect(hasRole("sentidino_admin", "cliente_admin")).toBe(true);
    expect(hasRole("cliente_admin", "lector")).toBe(true);
    expect(hasRole("lector", "lector")).toBe(true);
    expect(hasRole("lector", "cliente_admin")).toBe(false);
    expect(hasRole("cliente_admin", "sentidino_admin")).toBe(false);
  });

  it("la asesoría consulta como un lector y no administra", () => {
    expect(hasRole("asesoria", "lector")).toBe(true);
    expect(hasRole("asesoria", "cliente_admin")).toBe(false);
    expect(hasRole("asesoria", "sentidino_admin")).toBe(false);
  });
});
