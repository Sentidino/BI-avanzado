"use client";

import { useMemo, useState, useTransition } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AccountMapping } from "@/lib/metrics";

import { assignAccount } from "./actions";

type Account = AccountMapping["cuentas"][number];

const GROUP_LABELS: Record<string, string> = {
  resultado: "Cuenta de resultados",
  activo: "Activo",
  patrimonio: "Patrimonio neto",
  pasivo: "Pasivo",
};

function Row({ account, lines }: { account: Account; lines: AccountMapping["lineas"] }) {
  const [line, setLine] = useState(account.linea ?? "");
  const [manual, setManual] = useState(account.origen === "manual");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function change(value: string) {
    const previous = { line, manual };
    const reset = value === "__defecto__";
    setLine(reset ? (account.linea_por_defecto ?? "") : value);
    setManual(!reset);
    setError(null);
    startTransition(async () => {
      const result = await assignAccount(account.id, value);
      if (!result.ok) {
        setLine(previous.line);
        setManual(previous.manual);
        setError(result.error);
      }
    });
  }

  const groups = Object.keys(GROUP_LABELS);
  return (
    <tr className="border-b last:border-0">
      <td className="tabular py-2 pr-3 whitespace-nowrap">{account.codigo ?? "—"}</td>
      <td className="py-2 pr-3">{account.nombre ?? "—"}</td>
      <td className="tabular py-2 pr-3 text-right text-muted-foreground">
        {account.apuntes || "—"}
      </td>
      <td className="py-2">
        <select
          aria-label={`Línea de informe de la cuenta ${account.codigo ?? account.id}`}
          value={line}
          disabled={pending}
          onChange={(event) => change(event.target.value)}
          className={`h-8 w-full max-w-64 rounded-md border bg-transparent px-2 text-sm ${
            line === "" ? "border-destructive text-destructive" : "border-input"
          }`}
        >
          <option value="">Sin asignar</option>
          {groups.map((group) => (
            <optgroup key={group} label={GROUP_LABELS[group]}>
              {lines
                .filter((item) => item.grupo === group)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.nombre}
                  </option>
                ))}
            </optgroup>
          ))}
          {manual ? <option value="__defecto__">↺ Volver a la asignación por defecto</option> : null}
        </select>
        {manual ? (
          <span className="ml-2 text-xs text-muted-foreground">Cambiada a mano</span>
        ) : null}
        {error ? <span className="block text-xs text-destructive">{error}</span> : null}
      </td>
    </tr>
  );
}

export function AccountsTable({ mapping }: { mapping: AccountMapping }) {
  const [search, setSearch] = useState("");
  const [onlyUsed, setOnlyUsed] = useState(true);
  const [onlyUnassigned, setOnlyUnassigned] = useState(false);

  const visible = useMemo(() => {
    const text = search.trim().toLowerCase();
    return mapping.cuentas.filter(
      (account) =>
        (!onlyUsed || account.apuntes > 0) &&
        (!onlyUnassigned || account.linea === null) &&
        (text === "" ||
          `${account.codigo ?? ""} ${account.nombre ?? ""}`.toLowerCase().includes(text)),
    );
  }, [mapping.cuentas, search, onlyUsed, onlyUnassigned]);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor="buscar-cuenta">Buscar</Label>
          <Input
            id="buscar-cuenta"
            type="search"
            placeholder="Código o nombre"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="w-56"
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={onlyUsed}
            onChange={(event) => setOnlyUsed(event.target.checked)}
          />
          Solo cuentas con movimientos
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={onlyUnassigned}
            onChange={(event) => setOnlyUnassigned(event.target.checked)}
          />
          Solo sin asignar
        </label>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {visible.length} de {mapping.cuentas.length} cuentas
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr className="border-b">
              <th className="py-2 pr-3 font-medium">Código</th>
              <th className="py-2 pr-3 font-medium">Cuenta</th>
              <th className="py-2 pr-3 text-right font-medium">Apuntes</th>
              <th className="py-2 font-medium">Línea de informe</th>
            </tr>
          </thead>
          <tbody>
            {visible.slice(0, 300).map((account) => (
              <Row key={account.id} account={account} lines={mapping.lineas} />
            ))}
          </tbody>
        </table>
      </div>
      {visible.length > 300 ? (
        <p className="text-sm text-muted-foreground">
          Se muestran las 300 primeras. Usa el buscador para ver el resto.
        </p>
      ) : null}
      {visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">Ninguna cuenta coincide con el filtro.</p>
      ) : null}
    </div>
  );
}
