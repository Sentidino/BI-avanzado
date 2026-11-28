/**
 * Guarda estática de las acciones de servidor (08a): una acción exportada de un archivo "use server"
 * es un endpoint público que cualquiera puede invocar con un POST. Por eso cada una debe comprobar la
 * sesión (y el rol o la capacidad) en su propio cuerpo, o estar en `PUBLIC`/`DELEGATES` con el motivo.
 * Una acción nueva sin comprobación hace fallar esta prueba.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");
const GUARDS = new Set([
  "requireRole",
  "requireCapability",
  "getCurrentUser",
  "requireModuleData",
]);

/** Acciones que no exigen sesión, con el motivo. */
const PUBLIC: Record<string, string> = {
  "app/(app)/actions.ts:logout":
    "cerrar la propia sesión: sin sesión no hace nada y no toca datos",
  "app/login/actions.ts":
    "inicio de sesión: aún no hay sesión; protegido por el límite de intentos",
  "app/setup/actions.ts":
    "alta del primer administrador: se bloquea si ya hay usuarios",
};
/** Acciones que delegan la comprobación en otra función, con el motivo. Se revisan una a una. */
const DELEGATES: Record<string, string> = {};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) && !name.endsWith(".test.ts") ? [path] : [];
  });
}

const isUseServer = (source: ts.SourceFile): boolean =>
  source.statements.some(
    (s) =>
      ts.isExpressionStatement(s) &&
      ts.isStringLiteral(s.expression) &&
      s.expression.text === "use server",
  );

/** Ayudantes del mismo archivo (no exportados) cuyo cuerpo comprueba la sesión: `crmUser()`, etc. */
function guardedHelpers(source: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of source.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name &&
      callsGuard(statement, new Set())
    )
      names.add(statement.name.text);
  }
  return names;
}

function callsGuard(node: ts.Node, helpers: Set<string>): boolean {
  let found = false;
  const visit = (child: ts.Node) => {
    if (
      ts.isCallExpression(child) &&
      ts.isIdentifier(child.expression) &&
      (GUARDS.has(child.expression.text) || helpers.has(child.expression.text))
    )
      found = true;
    if (!found) ts.forEachChild(child, visit);
  };
  visit(node);
  return found;
}

type Action = { file: string; name: string; guarded: boolean };

function actions(): Action[] {
  const found: Action[] = [];
  for (const path of files(SRC)) {
    const text = readFileSync(path, "utf8");
    if (!text.includes("use server")) continue;
    const source = ts.createSourceFile(
      path,
      text,
      ts.ScriptTarget.Latest,
      true,
    );
    if (!isUseServer(source)) continue;
    const helpers = guardedHelpers(source);
    const file = relative(SRC, path).replaceAll("\\", "/");
    for (const statement of source.statements) {
      const exported =
        ts.canHaveModifiers(statement) &&
        ts
          .getModifiers(statement)
          ?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      if (!exported) continue;
      if (ts.isFunctionDeclaration(statement) && statement.name)
        found.push({
          file,
          name: statement.name.text,
          guarded: callsGuard(statement, helpers),
        });
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          if (
            declaration.initializer &&
            (ts.isArrowFunction(declaration.initializer) ||
              ts.isFunctionExpression(declaration.initializer))
          ) {
            found.push({
              file,
              name: declaration.name.getText(source),
              guarded: callsGuard(declaration.initializer, helpers),
            });
          }
        }
      }
    }
  }
  return found;
}

describe("acciones de servidor", () => {
  const all = actions();

  it("se encuentran las acciones reales (si no, la guarda no vigilaría nada)", () => {
    expect(all.length).toBeGreaterThan(60);
    expect(new Set(all.map((a) => a.file)).size).toBeGreaterThan(30);
  });

  it("toda acción comprueba sesión, rol o capacidad en su cuerpo", () => {
    const unguarded = all
      .filter(
        (a) =>
          !a.guarded &&
          !(a.file in PUBLIC) &&
          !(`${a.file}:${a.name}` in PUBLIC) &&
          !(a.file in DELEGATES),
      )
      .map((a) => `${a.file}: ${a.name}`);
    expect(unguarded).toEqual([]);
  });

  it("las excepciones documentadas siguen existiendo y no quedan sin motivo", () => {
    const present = new Set(
      all.flatMap((a) => [a.file, `${a.file}:${a.name}`]),
    );
    for (const [file, reason] of [
      ...Object.entries(PUBLIC),
      ...Object.entries(DELEGATES),
    ]) {
      expect(
        present.has(file),
        `${file} ya no existe: quítalo de la lista`,
      ).toBe(true);
      expect(reason.length).toBeGreaterThan(10);
    }
  });
});
