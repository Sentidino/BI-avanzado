/** Minigráfica de una tarjeta KPI. SVG fijo: sin ejes ni interacción, solo la forma. */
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
  const path = points
    .map((p, index) => (p === null ? null : `${x(index).toFixed(1)},${y(p).toFixed(1)}`))
    .filter(Boolean)
    .join(" L");
  const last = points.findLast((p) => p !== null) ?? 0;
  const lastIndex = points.findLastIndex((p) => p !== null);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={className} aria-hidden>
      {min < 0 && max > 0 ? (
        <line x1="0" x2={W} y1={y(0)} y2={y(0)} stroke="var(--border)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      ) : null}
      <path d={`M${path}`} fill="none" stroke="var(--chart-1)" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      <circle cx={x(lastIndex)} cy={y(last)} r="2.5" fill="var(--chart-1)" />
    </svg>
  );
}
