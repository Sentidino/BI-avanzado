import { describe, expect, it } from "vitest";

import { securityHeaders } from "../../next.config";

const header = (name: string) => securityHeaders.find((item) => item.key === name)?.value ?? "";

describe("cabeceras de seguridad", () => {
  it("la política de contenido solo admite el propio origen", () => {
    const csp = header("Content-Security-Policy");
    for (const directive of ["default-src 'self'", "connect-src 'self'", "frame-ancestors 'self'", "base-uri 'self'", "form-action 'self'", "object-src 'none'"]) {
      expect(csp).toContain(directive);
    }
    // Ningún dominio externo y, fuera de desarrollo, nada de eval.
    expect(csp).not.toMatch(/https?:/);
    expect(csp).not.toContain("*");
  });

  it("incluye HSTS, nosniff, marco restringido y política de referencia", () => {
    expect(header("Strict-Transport-Security")).toMatch(/max-age=\d{8}/);
    expect(header("X-Content-Type-Options")).toBe("nosniff");
    expect(header("X-Frame-Options")).toBe("SAMEORIGIN");
    expect(header("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(header("Permissions-Policy")).toContain("camera=()");
  });
});
