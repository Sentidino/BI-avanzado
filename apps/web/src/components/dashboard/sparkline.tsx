/**
 * Minigráfica de una tarjeta KPI: sin ejes ni interacción, solo la forma. El SVG se estira para
 * llenar la tarjeta; el punto final va aparte, en HTML, para que siga siendo redondo.
 */
export function Sparkline({ values, className }: { values: (string | null)[]; className?: string }) {
  const points = values.map((value) => (value === null ? null : Number(value)));
  const known = points.filter((p): p is number => p !== null);
  if (known.length < 2) return <div className={className} aria-hidden />;
  const min = Math.min(...known, 0);
  const max = Math.max(...known, 0);
  const span = max - min || 1;
  const W = 120;
  const H = 36;
  const x = (index: number) => (index / (points.length - 1)) * W;
  const y = (value: number) => H - 2 - ((value - min) / span) * (H - 4);
  const coords = points.flatMap((p, index) => (p === null ? [] : [[x(index), y(p)] as const]));
  const line = coords.map(([cx, cy]) => `${cx.toFixed(1)},${cy.toFixed(1)}`).join(" L");
  const base = y(Math.max(min, 0) === 0 ? 0 : min);
  const area = `M${coords[0]![0].toFixed(1)},${base.toFixed(1)} L${line} L${coords.at(-1)![0].toFixed(1)},${base.toFixed(1)} Z`;
  const [lastX, lastY] = coords.at(-1)!;
  return (
    <div className={`relative ${className ?? ""}`} aria-hidden>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
        {min < 0 && max > 0 ? (
          <line x1="0" x2={W} y1={y(0)} y2={y(0)} stroke="var(--border)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        ) : null}
        <path d={area} fill="var(--chart-1)" fillOpacity="0.05" />
        <path d={`M${line}`} fill="none" stroke="var(--chart-1)" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span
        className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--chart-1)] ring-2 ring-card"
        style={{ left: `${(lastX / W) * 100}%`, top: `${(lastY / H) * 100}%` }}
      />
    </div>
  );
}
