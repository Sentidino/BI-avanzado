import { describe, expect, it } from "vitest";

import { databaseRegion, functionRegion, validEmail } from "@/lib/privacy";

describe("región de los datos", () => {
  it("reconoce las regiones de Neon y dice si están en la UE", () => {
    expect(databaseRegion("postgresql://u:clave@ep-azul-123.eu-central-1.aws.neon.tech/neondb?sslmode=require")).toEqual({
      code: "eu-central-1",
      label: "Fráncfort (UE)",
      eu: true,
    });
    expect(databaseRegion("postgres://u:p@ep-x-pooler.c-2.eu-west-2.aws.neon.tech/db").eu).toBe(false);
    expect(databaseRegion("postgres://u:p@ep-x.us-east-1.aws.neon.tech/db")).toMatchObject({ eu: false, label: "Virginia (EE. UU.)" });
    expect(databaseRegion("postgres://u:p@ep-x.germanywestcentral.azure.neon.tech/db").eu).toBe(true);
  });

  it("no enseña nada de la conexión más que la región", () => {
    const region = databaseRegion("postgresql://usuario:contraseña-secreta@ep-x.eu-central-1.aws.neon.tech/db");
    expect(JSON.stringify(region)).not.toMatch(/usuario|secreta|ep-x/);
  });

  it("local, desconocida o ilegible no se dan por buenas", () => {
    expect(databaseRegion("postgresql://postgres@localhost:5433/x").eu).toBeNull();
    expect(databaseRegion("postgresql://u@db.otro.example/x").eu).toBeNull();
    expect(databaseRegion(undefined).eu).toBeNull();
  });

  it("región de las funciones", () => {
    expect(functionRegion("fra1")).toEqual({ code: "fra1", label: "Fráncfort (UE)", eu: true });
    expect(functionRegion("iad1").eu).toBe(false);
    expect(functionRegion(undefined).eu).toBeNull();
  });

  it("valida correos de contacto", () => {
    expect(validEmail("privacidad@cliente.es")).toBe(true);
    expect(validEmail("sin arroba")).toBe(false);
  });
});
