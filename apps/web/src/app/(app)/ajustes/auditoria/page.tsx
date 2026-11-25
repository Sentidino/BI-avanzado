import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ACTION_GROUPS, actionLabel, describeDetail, groupOf, type ActionGroup } from "@/lib/audit-labels";
import { AUDIT_PAGE_SIZE, listAudit } from "@/lib/audit-log";
import { formatDateTime, formatInteger } from "@/lib/format";
import { requireRole } from "@/lib/session";
import { listUsers } from "@/lib/users";

export const metadata: Metadata = { title: "Registro de accesos" };

type Raw = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isGroup = (value: string): value is ActionGroup => value in ACTION_GROUPS;

const GROUP_STYLE: Record<ActionGroup, string> = {
  accesos: "bg-muted text-muted-foreground",
  consultas: "bg-primary/10 text-foreground",
  cambios: "bg-foreground/10 text-foreground",
};

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30";

async function Log({ searchParams }: { searchParams: Promise<Raw> }) {
  const admin = await requireRole("cliente_admin");
  const raw = await searchParams;
  // Cada filtro se valida antes de llegar a la consulta; lo que no encaja se ignora.
  const group = isGroup(first(raw.grupo)) ? (first(raw.grupo) as ActionGroup) : undefined;
  const userId = UUID.test(first(raw.usuario)) ? first(raw.usuario) : undefined;
  const from = DATE.test(first(raw.desde)) ? first(raw.desde) : undefined;
  const to = DATE.test(first(raw.hasta)) ? first(raw.hasta) : undefined;
  const page = Math.min(10_000, Math.max(1, Number.parseInt(first(raw.pagina), 10) || 1));

  const [users, log] = await Promise.all([listUsers(admin.tenantId), listAudit(admin.tenantId, { group, userId, from, to, page })]);
  const pages = Math.max(1, Math.ceil(log.total / AUDIT_PAGE_SIZE));
  const link = (target: number) => {
    const params = new URLSearchParams();
    if (group) params.set("grupo", group);
    if (userId) params.set("usuario", userId);
    if (from) params.set("desde", from);
    if (to) params.set("hasta", to);
    if (target > 1) params.set("pagina", String(target));
    const query = params.toString();
    return query ? `/ajustes/auditoria?${query}` : "/ajustes/auditoria";
  };
  const filtered = Boolean(group || userId || from || to);

  return (
    <>
      <form method="get" className="grid gap-4 rounded-xl border bg-card p-5 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_auto_auto] lg:items-end">
        <div className="grid gap-1.5">
          <Label htmlFor="auditoria-grupo">Qué</Label>
          <select id="auditoria-grupo" name="grupo" defaultValue={group ?? ""} className={selectClass}>
            <option value="">Todo</option>
            {(Object.keys(ACTION_GROUPS) as ActionGroup[]).map((key) => (
              <option key={key} value={key}>
                {ACTION_GROUPS[key].label}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="auditoria-usuario">Quién</Label>
          <select id="auditoria-usuario" name="usuario" defaultValue={userId ?? ""} className={selectClass}>
            <option value="">Cualquier usuario</option>
            {users.map((user) => (
              <option key={user.id} value={user.id}>
                {user.name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="auditoria-desde">Desde</Label>
          <Input id="auditoria-desde" name="desde" type="date" defaultValue={from} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="auditoria-hasta">Hasta</Label>
          <Input id="auditoria-hasta" name="hasta" type="date" defaultValue={to} />
        </div>
        <div className="flex gap-2">
          <Button type="submit">Filtrar</Button>
          {filtered ? (
            <Button variant="ghost" asChild>
              <Link href="/ajustes/auditoria">Quitar</Link>
            </Button>
          ) : null}
        </div>
      </form>

      {log.filas.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
          {filtered ? "Nada coincide con esos filtros." : "Todavía no hay nada registrado."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-[720px] text-sm">
            <caption className="sr-only">Registro de auditoría, del más reciente al más antiguo</caption>
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th scope="col" className="px-4 py-3 font-medium">Cuándo</th>
                <th scope="col" className="px-4 py-3 font-medium">Quién</th>
                <th scope="col" className="px-4 py-3 font-medium">Qué</th>
                <th scope="col" className="px-4 py-3 font-medium">Detalle</th>
                <th scope="col" className="px-4 py-3 font-medium">IP</th>
              </tr>
            </thead>
            <tbody>
              {log.filas.map((row) => {
                const detail = describeDetail(row.detalle);
                return (
                  <tr key={row.id} className="border-b align-top last:border-0">
                    <td className="tabular whitespace-nowrap px-4 py-2.5 text-muted-foreground">{formatDateTime(row.fecha)}</td>
                    <td className="px-4 py-2.5">{row.usuario ?? <span className="text-muted-foreground">Usuario borrado</span>}</td>
                    <td className="px-4 py-2.5">
                      <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-medium ${GROUP_STYLE[groupOf(row.accion)]}`}>
                        {actionLabel(row.accion)}
                      </span>
                    </td>
                    <td className="max-w-[44ch] px-4 py-2.5 break-words text-muted-foreground">
                      {row.entidad && !UUID.test(row.entidad) ? <span className="font-medium text-foreground">{row.entidad}</span> : null}
                      {row.entidad && !UUID.test(row.entidad) && detail ? " · " : null}
                      {detail}
                    </td>
                    <td className="tabular whitespace-nowrap px-4 py-2.5 text-muted-foreground">{row.ip ?? ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <nav aria-label="Páginas del registro" className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
        <p>
          {formatInteger(log.total)} {log.total === 1 ? "línea" : "líneas"} · página {formatInteger(Math.min(page, pages))} de {formatInteger(pages)}
        </p>
        <div className="flex gap-2">
          {page > 1 ? (
            <Button variant="outline" size="sm" asChild>
              <Link href={link(page - 1)}>Más recientes</Link>
            </Button>
          ) : null}
          {page < pages ? (
            <Button variant="outline" size="sm" asChild>
              <Link href={link(page + 1)}>Más antiguas</Link>
            </Button>
          ) : null}
        </div>
      </nav>
    </>
  );
}

export default function Page({ searchParams }: PageProps<"/ajustes/auditoria">) {
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Registro de accesos</h1>
        <p className="mt-2 max-w-[68ch] text-muted-foreground">
          Quién ha entrado, qué informes y detalles ha consultado o exportado, y qué se ha cambiado en la conexión, el plan de
          cuentas, los informes y los usuarios. Las líneas no se pueden editar ni borrar desde la app.
        </p>
      </header>
      <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-muted" />}>
        <Log searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
