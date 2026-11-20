import { afterEach, describe, expect, it, vi } from "vitest";

import { getOdooConnection, saveOdooConnection, testOdooConnection } from "./odoo";

const TENANT = "11111111-1111-1111-1111-111111111111";
const INPUT = {
  url: "https://empresa.odoo.example",
  database: "empresa",
  login: "bi@example.com",
  apiKey: "clave-secreta",
};

const summary = {
  api: "json2",
  version: "19.0",
  user_id: 7,
  user_name: "Usuario BI",
  user_login: "bi@example.com",
  companies: [{ id: 1, name: "Empresa Demo", currency: "EUR" }],
  currency: "EUR",
  modules: { account: true, sale: false },
  missing_permissions: [],
  warnings: [],
};

function stub(body: unknown) {
  vi.stubEnv("ENGINE_URL", "https://motor.example.com");
  vi.stubEnv("ENGINE_SHARED_SECRET", "secreto");
  const fetchMock = vi.fn(async () => Response.json(body));
  vi.stubGlobal("fetch", fetchMock);
  return () => fetchMock.mock.calls[0] as unknown as [string, RequestInit];
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("cliente de la conexión a Odoo", () => {
  it("consulta la conexión con el tenant de la sesión", async () => {
    const call = stub({
      configured: false,
      url: null,
      database: null,
      login: null,
      has_api_key: false,
      api_key_last4: null,
      api: null,
      odoo_version: null,
      last_test_at: null,
      last_test_ok: null,
      summary: null,
      error: null,
    });
    await expect(getOdooConnection(TENANT)).resolves.toMatchObject({ configured: false });
    const [url, init] = call();
    expect(url).toBe("https://motor.example.com/odoo/connection");
    expect(new Headers(init.headers).get("X-Tenant-Id")).toBe(TENANT);
  });

  it("prueba sin guardar con POST y guarda con PUT", async () => {
    const result = { ok: true, saved: false, summary, error: null, connection: null };
    let call = stub(result);
    await testOdooConnection(TENANT, INPUT);
    expect(call()[0]).toBe("https://motor.example.com/odoo/connection/test");
    expect(call()[1].method).toBe("POST");
    expect(JSON.parse(String(call()[1].body))).toEqual({
      url: INPUT.url,
      database: INPUT.database,
      login: INPUT.login,
      api_key: INPUT.apiKey,
    });

    call = stub({ ...result, saved: true });
    await saveOdooConnection(TENANT, INPUT);
    expect(call()[1].method).toBe("PUT");
  });

  it("devuelve el error de Odoo tal como lo explica el motor", async () => {
    stub({
      ok: false,
      saved: false,
      summary: null,
      connection: null,
      error: { code: "credenciales", message: "Odoo ha rechazado la clave.", hint: "Genera otra." },
    });
    const result = await testOdooConnection(TENANT, INPUT);
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("credenciales");
  });

  it("rechaza una respuesta con formato inesperado", async () => {
    stub({ ok: "sí" });
    await expect(testOdooConnection(TENANT, INPUT)).rejects.toMatchObject({ kind: "invalid" });
  });
});
