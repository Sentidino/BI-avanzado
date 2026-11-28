"use client";

import { Plus, Table2, Trash2, TextCursorInput } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { formatEuros } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  EMPTY_COST,
  EMPTY_POSITION,
  EMPTY_SALES_LINE,
  newId,
  originOf,
  type Capex,
  type FixedCost,
  type Loan,
  type Origin,
  type PlanContent,
  type PlanSummary,
  type Position,
  type Reference,
  type SalesLine,
  type StepId,
} from "@/lib/simulador-wizard";

import { MonthGrid } from "./month-grid";
import { AmountField, CountField, monthOptions, OriginBadge, PercentField, SelectField, TextField } from "./wizard-fields";

export type StepProps = {
  plan: PlanContent;
  months: string[];
  origins: Record<string, Origin>;
  /** Cambia el plan y, si se da una clave, marca ese valor como «tuyo». */
  edit: (producer: (plan: PlanContent) => PlanContent, key?: string) => void;
  reference: Reference | null;
  summary: PlanSummary | undefined;
  /** Marca varios valores como «tuyos» de una vez (lo usa la tabla mes a mes). */
  touch: (keys: string[]) => void;
  canEdit: boolean;
};

const Card = ({ children, label }: { children: React.ReactNode; label: string }) => (
  <li aria-label={label} className="grid gap-4 rounded-xl border bg-card p-4 sm:p-5">
    {children}
  </li>
);

function Remove({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="sm" onClick={onClick} aria-label={label} className="w-fit text-muted-foreground">
      <Trash2 aria-hidden />
      Quitar
    </Button>
  );
}

function Add({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button type="button" variant="outline" size="sm" onClick={onClick} className="w-fit">
      <Plus aria-hidden />
      {label}
    </Button>
  );
}

/** Lo que dice Odoo de un elemento, con el mismo id, para compararlo sin salir del campo. */
const real = (value: string | undefined) => (value === undefined ? null : formatEuros(value));

// ------------------------------------------------------------------------------ 2. ventas

export function SalesStep({ plan, months, origins, edit, reference, summary }: StepProps) {
  void months;
  const setLine = (id: string, patch: Partial<SalesLine>) =>
    edit((p) => ({ ...p, ventas: p.ventas.map((line) => (line.id === id ? { ...line, ...patch } : line)) }), `ventas.${id}`);
  const addLine = () => {
    const id = newId("v", plan.ventas.map((l) => l.id));
    edit((p) => ({ ...p, ventas: [...p.ventas, EMPTY_SALES_LINE(id)] }), `ventas.${id}`);
  };
  const removeLine = (id: string) => edit((p) => ({ ...p, ventas: p.ventas.filter((line) => line.id !== id) }));
  return (
    <div className="grid gap-4">
      <ul className="grid gap-4">
        {plan.ventas.map((line) => {
          const origin = originOf(origins, `ventas.${line.id}`);
          const past = reference?.resumen.ventas[line.id];
          return (
            <Card key={line.id} label={`Línea de ventas ${line.nombre || "nueva"}`}>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="¿Cómo se llama?" value={line.nombre} onChange={(nombre) => setLine(line.id, { nombre })} placeholder="Servicios, Producto A…" origin={origin} />
                <SelectField
                  label="¿Cómo quieres decirlo?"
                  value={line.metodo}
                  onChange={(metodo) => {
                    if (metodo === "importe") setLine(line.id, { metodo, importe_mensual: line.importe_mensual ?? "0.00", serie: undefined, unidades_mes: undefined, precio: undefined, coste_unitario: undefined });
                    else if (metodo === "unidades_precio") setLine(line.id, { metodo, unidades_mes: line.unidades_mes ?? "0.00", precio: line.precio ?? "0.00", serie: undefined, importe_mensual: undefined });
                  }}
                  options={[
                    { value: "importe", label: "Un importe al mes" },
                    { value: "unidades_precio", label: "Unidades por precio" },
                    ...(line.metodo === "serie" ? [{ value: "serie" as const, label: "Como el año pasado, mes a mes" }] : []),
                  ]}
                  hint={line.metodo === "serie" ? "Vienen de Odoo, mes a mes. Para cambiarlo, elige otra forma de decirlo o prueba vender más o menos en el laboratorio." : undefined}
                />
              </div>
              {line.metodo === "importe" ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <AmountField label="Importe al mes" value={line.importe_mensual} onChange={(importe_mensual) => setLine(line.id, { importe_mensual })} hint="Sin IVA. El primer mes es este importe." />
                  <PercentField label="Crece cada mes" value={line.crecimiento_mensual_pct} onChange={(v) => setLine(line.id, { crecimiento_mensual_pct: v ?? "0" })} hint="0 = igual todos los meses. 1 = un 1 % más cada mes." />
                </div>
              ) : null}
              {line.metodo === "unidades_precio" ? (
                <div className="grid gap-4 sm:grid-cols-3">
                  <AmountField label="Unidades al mes" unit="uds" value={line.unidades_mes} onChange={(unidades_mes) => setLine(line.id, { unidades_mes })} />
                  <AmountField label="Precio por unidad" value={line.precio} onChange={(precio) => setLine(line.id, { precio })} hint="Sin IVA." />
                  <PercentField label="Crece cada mes" value={line.crecimiento_mensual_pct} onChange={(v) => setLine(line.id, { crecimiento_mensual_pct: v ?? "0" })} />
                </div>
              ) : null}
              {line.metodo === "serie" ? <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm">Como el año pasado, mes a mes. Total del plan (12 primeros meses): <strong className="tabular-nums">{real(summary?.ventas[line.id]) ?? "—"}</strong>.</p> : null}
              {line.metodo !== "serie" && summary?.ventas[line.id] ? <p className="text-[13px] text-muted-foreground">Con esto vendes <strong className="text-foreground tabular-nums">{formatEuros(summary.ventas[line.id] as string)}</strong> en los 12 primeros meses.</p> : null}
              {past ? <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground"><OriginBadge origin="odoo" />Lo que vendiste los últimos 12 meses: <strong className="text-foreground tabular-nums">{formatEuros(past)}</strong></p> : null}
              <Remove label={`Quitar la línea de ventas ${line.nombre || "nueva"}`} onClick={() => removeLine(line.id)} />
            </Card>
          );
        })}
      </ul>
      <Add label="Añadir una línea de ventas" onClick={addLine} />
    </div>
  );
}

// -------------------------------------------------------------------------------- 3. costes

export function CostsStep({ plan, edit, reference, origins }: StepProps) {
  const setLine = (id: string, patch: Partial<SalesLine>) =>
    edit((p) => ({ ...p, ventas: p.ventas.map((line) => (line.id === id ? { ...line, ...patch } : line)) }), `ventas.${id}`);
  if (plan.ventas.length === 0) return <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">Primero dinos qué vendes (paso 2): aquí indicarás cuánto cuesta cada línea.</p>;
  return (
    <div className="grid gap-4">
      <datalist id="proveedores-principales">{reference?.proveedores_principales.map((p) => <option key={p.nombre} value={p.nombre} />)}</datalist>
      <ul className="grid gap-4">
        {plan.ventas.map((line) => {
          const unitCost = line.metodo === "unidades_precio" && line.coste_unitario !== undefined;
          return (
            <Card key={line.id} label={`Coste de ${line.nombre || "una línea"}`}>
              <h3 className="text-sm font-semibold">{line.nombre || "Línea sin nombre"}</h3>
              <div className="grid gap-4 sm:grid-cols-2">
                {line.metodo === "unidades_precio" ? (
                  <SelectField label="¿Cómo cuentas su coste?" value={unitCost ? "unidad" : "porcentaje"} onChange={(mode) => (mode === "unidad" ? setLine(line.id, { coste_unitario: "0.00", coste_pct: undefined }) : setLine(line.id, { coste_pct: "0", coste_unitario: undefined }))} options={[{ value: "porcentaje", label: "Un % de lo que vendo" }, { value: "unidad", label: "Un importe por unidad" }]} />
                ) : null}
                {unitCost ? (
                  <AmountField label="Coste por unidad" value={line.coste_unitario} onChange={(coste_unitario) => setLine(line.id, { coste_unitario })} term="coste-ventas" />
                ) : (
                  <PercentField label="Coste (% de la venta)" value={line.coste_pct} optional onChange={(coste_pct) => setLine(line.id, { coste_pct })} origin={originOf(origins, `ventas.${line.id}`)} hint="Si por cada 100 € que vendes gastas 60 €, escribe 60." term="coste-ventas" />
                )}
                <TextField label="Proveedor principal (opcional)" value={line.proveedor ?? ""} maxLength={60} list="proveedores-principales" onChange={(value) => setLine(line.id, { proveedor: value || undefined })} hint="Sirve para probar «¿y si este proveedor sube precios?» en el laboratorio." />
              </div>
            </Card>
          );
        })}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------------- 4. equipo

export function TeamStep({ plan, months, origins, edit, summary }: StepProps) {
  const set = (id: string, patch: Partial<Position>) => edit((p) => ({ ...p, puestos: p.puestos.map((x) => (x.id === id ? { ...x, ...patch } : x)) }), `puestos.${id}`);
  const add = () => {
    const id = newId("p", plan.puestos.map((x) => x.id));
    edit((p) => ({ ...p, puestos: [...p.puestos, EMPTY_POSITION(id)] }), `puestos.${id}`);
  };
  const monthChoices = monthOptions(months);
  return (
    <div className="grid gap-4">
      <ul className="grid gap-4">
        {plan.puestos.map((position) => (
          <Card key={position.id} label={`Puesto ${position.nombre || "nuevo"}`}>
            <div className="grid gap-4 sm:grid-cols-3">
              <TextField label="Puesto" value={position.nombre} onChange={(nombre) => set(position.id, { nombre })} placeholder="Comercial, Operario…" origin={originOf(origins, `puestos.${position.id}`, "personal")} className="sm:col-span-2" />
              <CountField label="Personas" value={position.personas} onChange={(personas) => set(position.id, { personas: personas ?? 1 })} />
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <AmountField label="Sueldo bruto anual (de cada persona)" value={position.sueldo_bruto_anual} onChange={(v) => set(position.id, { sueldo_bruto_anual: v ?? "0.00" })} />
              <SelectField label="Pagas al año" value={position.pagas} onChange={(pagas) => set(position.id, { pagas })} options={[{ value: 12, label: "12 pagas" }, { value: 14, label: "14 pagas" }, { value: 15, label: "15 pagas" }]} term="pagas" />
              <PercentField label="Coste de empresa" value={position.coste_empresa_pct} onChange={(v) => set(position.id, { coste_empresa_pct: v ?? "0" })} hint="Lo que pagas además del sueldo (Seguridad Social). Si no lo sabes, pregunta a tu gestoría." term="coste-empresa" />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField label="Trabaja desde" value={position.desde_mes} onChange={(desde_mes) => set(position.id, { desde_mes })} options={monthChoices} />
              <SelectField label="Hasta" value={position.hasta_mes ?? 0} onChange={(hasta_mes) => set(position.id, { hasta_mes: hasta_mes === 0 ? undefined : hasta_mes })} options={[{ value: 0, label: "Sigue todo el plan" }, ...monthChoices.filter((m) => m.value >= position.desde_mes)]} hint="«Contrato a un comercial en septiembre» es un puesto que trabaja desde septiembre." />
            </div>
            {summary?.puestos[position.id] ? <p className="text-[13px] text-muted-foreground">Este puesto te cuesta <strong className="text-foreground tabular-nums">{formatEuros(summary.puestos[position.id] as string)}</strong> al año, con la Seguridad Social.</p> : null}
            <Remove label={`Quitar el puesto ${position.nombre || "nuevo"}`} onClick={() => edit((p) => ({ ...p, puestos: p.puestos.filter((x) => x.id !== position.id) }))} />
          </Card>
        ))}
      </ul>
      <Add label="Añadir un puesto" onClick={add} />
    </div>
  );
}

// ---------------------------------------------------------------------------- 5. gastos fijos

const SUGGESTED_COSTS = ["Alquiler", "Suministros", "Seguros", "Asesoría", "Marketing", "Transporte", "Software", "Mantenimiento"];

export function ExpensesStep({ plan, months, origins, edit, summary }: StepProps) {
  const set = (id: string, patch: Partial<FixedCost>) => edit((p) => ({ ...p, gastos_fijos: p.gastos_fijos.map((x) => (x.id === id ? { ...x, ...patch } : x)) }), `gastos_fijos.${id}`);
  const add = (nombre = "") => {
    const id = newId("g", plan.gastos_fijos.map((x) => x.id));
    edit((p) => ({ ...p, gastos_fijos: [...p.gastos_fijos, { ...EMPTY_COST(id), nombre }] }), `gastos_fijos.${id}`);
  };
  const monthChoices = monthOptions(months);
  const taken = plan.gastos_fijos.map((c) => c.nombre.toLowerCase());
  const missing = SUGGESTED_COSTS.filter((name) => !taken.some((t) => t.includes(name.toLowerCase().slice(0, 6))));
  return (
    <div className="grid gap-4">
      <ul className="grid gap-4">
        {plan.gastos_fijos.map((cost) => (
          <Card key={cost.id} label={`Gasto ${cost.nombre || "nuevo"}`}>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Gasto" value={cost.nombre} onChange={(nombre) => set(cost.id, { nombre })} placeholder="Alquiler del local…" origin={originOf(origins, `gastos_fijos.${cost.id}`, "gastos_fijos")} />
              {cost.serie ? (
                <p className="self-end rounded-lg bg-muted/50 px-3 py-2 text-sm">Como el año pasado, mes a mes. Total (12 primeros meses): <strong className="tabular-nums">{summary?.gastos_fijos[cost.id] ? formatEuros(summary.gastos_fijos[cost.id] as string) : "—"}</strong>.</p>
              ) : (
                <AmountField label="Importe al mes" value={cost.importe_mensual} onChange={(v) => set(cost.id, { importe_mensual: v ?? "0.00" })} hint={summary?.gastos_fijos[cost.id] ? `Son ${formatEuros(summary.gastos_fijos[cost.id] as string)} al año.` : undefined} />
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <PercentField label="Sube cada año" value={cost.subida_anual_pct} onChange={(v) => set(cost.id, { subida_anual_pct: v ?? "0" })} hint="El IPC u otro porcentaje. Se aplica desde el mes 13." />
              <SelectField label="Lo pagas desde" value={cost.desde_mes} onChange={(desde_mes) => set(cost.id, { desde_mes })} options={monthChoices} />
            </div>
            <Remove label={`Quitar el gasto ${cost.nombre || "nuevo"}`} onClick={() => edit((p) => ({ ...p, gastos_fijos: p.gastos_fijos.filter((x) => x.id !== cost.id) }))} />
          </Card>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <Add label="Añadir un gasto" onClick={() => add()} />
        {missing.length > 0 ? <span className="text-[13px] text-muted-foreground">Típicos:</span> : null}
        {missing.slice(0, 5).map((name) => (
          <Button key={name} type="button" variant="ghost" size="sm" onClick={() => add(name)}>
            + {name}
          </Button>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------ 6. inversiones y préstamos

const emptyCapex = (): Capex => ({ nombre: "", importe: "0.00", mes: 1, vida_util_meses: 60 });
const emptyLoan = (): Loan => ({ nombre: "", importe: "0.00", mes_disposicion: 1, tipo_interes_pct: "0", plazo_meses: 60 });

export function InvestmentsStep({ plan, months, edit }: StepProps) {
  const monthChoices = monthOptions(months);
  const setCapex = (index: number, patch: Partial<Capex>) => edit((p) => ({ ...p, capex: p.capex.map((item, i) => (i === index ? { ...item, ...patch } : item)) }));
  const setLoan = (index: number, patch: Partial<Loan>) => edit((p) => ({ ...p, prestamos: p.prestamos.map((item, i) => (i === index ? { ...item, ...patch } : item)) }));
  return (
    <div className="grid gap-8">
      <section aria-label="Inversiones" className="grid gap-4">
        <h3 className="text-sm font-semibold">Compras importantes</h3>
        <ul className="grid gap-4">
          {plan.capex.map((item, index) => (
            <Card key={index} label={`Inversión ${item.nombre || "nueva"}`}>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="¿Qué compras?" value={item.nombre} maxLength={60} onChange={(nombre) => setCapex(index, { nombre })} placeholder="Furgoneta, maquinaria, reforma…" />
                <AmountField label="Lo que cuesta" value={item.importe} onChange={(v) => setCapex(index, { importe: v ?? "0.00" })} />
                <SelectField label="La pagas en" value={item.mes} onChange={(mes) => setCapex(index, { mes })} options={monthChoices} />
                <CountField label="Cuánto te dura (vida útil)" unit="meses" value={item.vida_util_meses} onChange={(v) => setCapex(index, { vida_util_meses: v ?? 60 })} term="inversion" />
              </div>
              <Remove label={`Quitar la inversión ${item.nombre || "nueva"}`} onClick={() => edit((p) => ({ ...p, capex: p.capex.filter((_, i) => i !== index) }))} />
            </Card>
          ))}
        </ul>
        <Add label="Añadir una compra importante" onClick={() => edit((p) => ({ ...p, capex: [...p.capex, emptyCapex()] }))} />
      </section>
      <section aria-label="Préstamos" className="grid gap-4">
        <h3 className="text-sm font-semibold">Préstamos nuevos</h3>
        <ul className="grid gap-4">
          {plan.prestamos.map((item, index) => (
            <Card key={index} label={`Préstamo ${item.nombre || "nuevo"}`}>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="¿Cómo lo llamas?" value={item.nombre} maxLength={60} onChange={(nombre) => setLoan(index, { nombre })} placeholder="Préstamo del banco" />
                <AmountField label="Importe del préstamo" value={item.importe} onChange={(v) => setLoan(index, { importe: v ?? "0.00" })} />
                <SelectField label="Lo recibes en" value={item.mes_disposicion} onChange={(mes_disposicion) => setLoan(index, { mes_disposicion })} options={monthChoices} />
                <PercentField label="Interés anual" value={item.tipo_interes_pct} onChange={(v) => setLoan(index, { tipo_interes_pct: v ?? "0" })} term="prestamo" />
                <CountField label="Se devuelve en" unit="meses" value={item.plazo_meses} onChange={(v) => setLoan(index, { plazo_meses: v ?? 60 })} />
                <CountField label="Meses de carencia" unit="meses" min={0} optional value={item.carencia_meses} onChange={(carencia_meses) => setLoan(index, { carencia_meses })} hint="Meses al principio en los que solo pagas intereses." term="carencia" />
              </div>
              <Remove label={`Quitar el préstamo ${item.nombre || "nuevo"}`} onClick={() => edit((p) => ({ ...p, prestamos: p.prestamos.filter((_, i) => i !== index) }))} />
            </Card>
          ))}
        </ul>
        <Add label="Añadir un préstamo" onClick={() => edit((p) => ({ ...p, prestamos: [...p.prestamos, emptyLoan()] }))} />
      </section>
    </div>
  );
}

// --------------------------------------------------------------------------- 7. cobros y pagos

export function CashStep({ plan, origins, edit, reference }: StepProps) {
  const set = <K extends keyof PlanContent>(key: K, value: PlanContent[K]) => edit((p) => ({ ...p, [key]: value }), key);
  const hint = (value: string | undefined, unit: "€" | "días" | "%") => (reference && value !== undefined ? `Odoo dice: ${unit === "€" ? formatEuros(value) : `${value.replace(".", ",")} ${unit}`}.` : undefined);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <PercentField label="Días de cobro" unit="días" value={plan.dias_cobro} onChange={(v) => set("dias_cobro", v ?? "0")} origin={originOf(origins, "dias_cobro")} term="dias-cobro" hint={hint(reference?.plan.dias_cobro, "días") ?? "Cuántos días tardan tus clientes en pagarte. 0 = te pagan al momento."} />
      <PercentField label="Días de pago" unit="días" value={plan.dias_pago} onChange={(v) => set("dias_pago", v ?? "0")} origin={originOf(origins, "dias_pago")} term="dias-pago" hint={hint(reference?.plan.dias_pago, "días") ?? "Cuántos días tardas tú en pagar a tus proveedores."} />
      <AmountField label="Dinero en el banco hoy" value={plan.caja_inicial} onChange={(v) => set("caja_inicial", v ?? "0.00")} origin={originOf(origins, "caja_inicial")} term="caja" hint={hint(reference?.plan.caja_inicial, "€") ?? "La suma de tus cuentas bancarias al empezar el plan."} />
      <PercentField label="Impuesto sobre el beneficio" value={plan.tipo_impuesto_pct} onChange={(v) => set("tipo_impuesto_pct", v ?? "0")} origin={originOf(origins, "tipo_impuesto_pct")} hint="Un supuesto tuyo, no un cálculo fiscal. Pregúntalo a tu asesoría; 0 = sin impuesto." />
      <AmountField label="Lo que te deben tus clientes hoy" value={plan.clientes_inicial} onChange={(v) => set("clientes_inicial", v ?? "0.00")} origin={originOf(origins, "clientes_inicial")} hint={hint(reference?.plan.clientes_inicial, "€") ?? "Facturas emitidas que aún no has cobrado."} />
      <AmountField label="Lo que debes tú a tus proveedores hoy" value={plan.proveedores_inicial} onChange={(v) => set("proveedores_inicial", v ?? "0.00")} origin={originOf(origins, "proveedores_inicial")} hint={hint(reference?.plan.proveedores_inicial, "€") ?? "Facturas recibidas que aún no has pagado."} />
    </div>
  );
}

function ModeToggle({ mode, onChange }: { mode: "form" | "grid"; onChange: (mode: "form" | "grid") => void }) {
  const options = [
    ["form", "Formulario", TextCursorInput],
    ["grid", "Tabla mes a mes", Table2],
  ] as const;
  return (
    <div role="group" aria-label="Cómo quieres rellenarlo" className="flex w-fit rounded-lg border p-0.5">
      {options.map(([key, label, Icon]) => (
        <button
          key={key}
          type="button"
          aria-pressed={mode === key}
          onClick={() => onChange(key)}
          className={cn("inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50", mode === key && "bg-secondary text-foreground")}
        >
          <Icon aria-hidden className="size-3.5" />
          {label}
        </button>
      ))}
    </div>
  );
}

export function StepBody(props: StepProps & { step: StepId }) {
  const [mode, setMode] = useState<"form" | "grid">("form");
  const gridKind = props.step === 2 ? "ventas" : props.step === 5 ? "gastos" : null;
  const form = (() => {
    switch (props.step) {
      case 2:
        return <SalesStep {...props} />;
      case 3:
        return <CostsStep {...props} />;
      case 4:
        return <TeamStep {...props} />;
      case 5:
        return <ExpensesStep {...props} />;
      case 6:
        return <InvestmentsStep {...props} />;
      case 7:
        return <CashStep {...props} />;
      default:
        return null;
    }
  })();
  if (!gridKind) return form;
  return (
    <div className="grid gap-4">
      <ModeToggle mode={mode} onChange={setMode} />
      {mode === "grid" ? <MonthGrid kind={gridKind} plan={props.plan} months={props.months} edit={props.edit} touch={props.touch} reference={props.reference} canEdit={props.canEdit} /> : form}
    </div>
  );
}
