import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/users", () => ({ findActiveUserById: vi.fn() }));

import { auth } from "@/auth";
import { findActiveUserById } from "@/lib/users";

import { requireModuleData, scopedFilters } from "./scope";

const FILTERS: Record<string, string[]> = {
  importe_pedidos: ["categoria", "cliente", "comercial", "empresa", "producto"],
  facturacion: ["cliente", "comercial", "contacto", "empresa"],
  ingresos: ["contacto", "cuenta", "diario", "empresa", "linea"],
};
const filterable = (metric: string) => FILTERS[metric];

describe("ámbito de datos por usuario", () => {
  it("sin comercial asignado no cambia nada", () => {
    const filters = { empresa: [1] };
    expect(scopedFilters({ comercial: null }, ["ingresos"], filters, filterable)).toBe(filters);
  });

  it("con comercial asignado, toda consulta se filtra por él", () => {
    expect(scopedFilters({ comercial: 7 }, ["importe_pedidos", "facturacion"], { empresa: [1] }, filterable)).toEqual({
      empresa: [1],
      comercial: [7],
    });
    expect(scopedFilters({ comercial: 7 }, ["facturacion"], undefined, filterable)).toEqual({ comercial: [7] });
  });

  it("no se puede pedir la cartera de otro comercial", () => {
    expect(scopedFilters({ comercial: 7 }, ["importe_pedidos"], { comercial: [9, 7] }, filterable)).toEqual({ comercial: [7] });
  });

  it("deniega lo que no se puede limitar a su cartera, aunque vaya junto a algo que sí", () => {
    expect(() => scopedFilters({ comercial: 7 }, ["ingresos"], {}, filterable)).toThrow(/cartera comercial/);
    expect(() => scopedFilters({ comercial: 7 }, ["importe_pedidos", "ingresos"], {}, filterable)).toThrow();
    expect(() => scopedFilters({ comercial: 7 }, ["metrica_desconocida"], {}, filterable)).toThrow();
  });

  it("BI+ es de toda la empresa: un usuario limitado a una cartera no entra aunque tenga el módulo", async () => {
    vi.mocked(auth).mockResolvedValue({ user: { id: "u", loginAt: 1 } } as never);
    const user = (comercial: number | null) => ({ modules: ["bi_plus", "finanzas"], scope: { comercial } }) as never;
    vi.mocked(findActiveUserById).mockResolvedValue(user(7));
    await expect(requireModuleData("bi_plus")).rejects.toThrow(/cartera comercial/);
    await expect(requireModuleData("finanzas")).resolves.toBeUndefined();
    vi.mocked(findActiveUserById).mockResolvedValue(user(null));
    await expect(requireModuleData("bi_plus")).resolves.toBeUndefined();
  });
});
