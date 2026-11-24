import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

import { isPublicPath } from "@/auth.config";
import {
  DUMMY_HASH,
  hashPassword,
  MIN_PASSWORD_LENGTH,
  passwordProblem,
  verifyPassword,
} from "@/lib/password";
import { safeInternalPath } from "@/lib/request";

describe("rutas públicas", () => {
  it("solo /login, /setup, /privacidad y la tarea programada son públicas", () => {
    expect(isPublicPath("/api/cron/sync")).toBe(true);
    expect(isPublicPath("/api/cronica")).toBe(false);
    expect(isPublicPath("/login")).toBe(true);
    expect(isPublicPath("/setup")).toBe(true);
    expect(isPublicPath("/privacidad")).toBe(true);
    expect(isPublicPath("/privacidad-falsa")).toBe(false);
    expect(isPublicPath("/")).toBe(false);
    expect(isPublicPath("/estado")).toBe(false);
    expect(isPublicPath("/api/estado")).toBe(false);
    expect(isPublicPath("/login-falso")).toBe(false);
  });
});

describe("safeInternalPath", () => {
  it("acepta rutas internas", () => {
    expect(safeInternalPath("/estado?x=1")).toBe("/estado?x=1");
  });

  it.each(["https://malo.example", "//malo.example", "/\\malo.example", "estado", "", null, 3])(
    "rechaza %s",
    (value) => {
      expect(safeInternalPath(value)).toBe("/");
    },
  );
});

describe("contraseñas", () => {
  it("exige longitud mínima y rechaza lo que bcrypt truncaría", () => {
    expect(passwordProblem("a".repeat(MIN_PASSWORD_LENGTH - 1))).toMatch(/al menos/);
    expect(passwordProblem("a".repeat(MIN_PASSWORD_LENGTH))).toBeNull();
    expect(passwordProblem("ñ".repeat(40))).toMatch(/larga/);
  });

  it("el hash verifica la contraseña correcta y solo esa", async () => {
    const hash = await hashPassword("una contraseña larga");
    expect(hash).not.toContain("una contraseña larga");
    await expect(verifyPassword("una contraseña larga", hash)).resolves.toBe(true);
    await expect(verifyPassword("otra contraseña", hash)).resolves.toBe(false);
  }, 20_000);

  it("el hash de relleno es un bcrypt válido que no coincide con nada razonable", async () => {
    expect(DUMMY_HASH).toMatch(/^\$2[aby]\$12\$/);
    await expect(verifyPassword("", DUMMY_HASH)).resolves.toBe(false);
  }, 20_000);
});
