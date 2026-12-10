import { afterEach, describe, expect, it, vi } from "vitest";

// Orden en que la página toca la petición y registra el trabajo de después de responder.
const calls = vi.hoisted(() => ({ order: [] as string[], tasks: [] as (() => unknown)[] }));
vi.mock("next/headers", () => ({
  headers: async () => {
    calls.order.push("headers");
    return new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" });
  },
  cookies: async () => {
    calls.order.push("cookies");
    return { get: () => undefined };
  },
}));
vi.mock("next/server", () => ({
  after: (task: () => unknown) => {
    calls.order.push("after");
    calls.tasks.push(task);
  },
}));
// El ámbito del usuario sale de la sesión, que next-auth lee de las cabeceras de la petición.
vi.mock("@/lib/scope", () => ({
  currentScope: async () => {
    calls.order.push("sesion");
    return { comercial: null };
  },
}));
const query = vi.hoisted(() => vi.fn<(text: string, params: readonly unknown[]) => Promise<never[]>>(async () => []));
vi.mock("@/lib/db", () => ({ query }));

import { noteReportView } from "./audit-view";

const USER = { id: "22222222-2222-2222-2222-222222222222", tenantId: "11111111-1111-1111-1111-111111111111" };

afterEach(() => {
  calls.order.length = 0;
  calls.tasks.length = 0;
  query.mockClear();
});

describe("noteReportView", () => {
  it("lee la IP, la cookie de empresa y la sesión antes de registrar el after()", async () => {
    // Si la conexión se corta a medio pintar, Next cierra la petición en cuanto hay un after()
    // pendiente y cookies() y headers() fallan desde ahí: lo que la página lea de la petición va antes.
    await noteReportView(USER, "resumen", {});
    expect(calls.order.at(-1)).toBe("after");
    expect(calls.order.slice(0, -1).sort()).toEqual(["cookies", "headers", "sesion"]);
  });

  it("no escribe nada hasta después de responder, y entonces anota la consulta con su IP y sus filtros", async () => {
    await noteReportView(USER, "resultados", { periodo: "anio", empresa: undefined });
    expect(query).not.toHaveBeenCalled();
    expect(calls.tasks).toHaveLength(1);
    await calls.tasks[0]!();
    expect(query).toHaveBeenCalledTimes(1);
    const params = query.mock.calls[0]![1];
    expect(params.slice(0, 7)).toEqual([USER.tenantId, USER.id, "informe.consultado", "report", "resultados", JSON.stringify({ periodo: "anio" }), "203.0.113.7"]);
  });
});
