import { chromium } from '@playwright/test';
// Mide el tiempo hasta que cada pantalla termina de pintarse, con la app apuntando a la base de volumen.
//   VOLUME_BASE_URL=http://localhost:3100 VOLUME_EMAIL=… VOLUME_PASSWORD=… node e2e/volumen.mjs 3
const base = process.env.VOLUME_BASE_URL ?? 'http://localhost:3100';
const PAGES = [
  ['Resumen', '/resumen?periodo=anio'], ['Resultados', '/resultados?periodo=anio'], ['Tesorería', '/tesoreria?periodo=anio'],
  ['Clientes', '/clientes?periodo=anio'], ['Ventas', '/ventas?periodo=anio'], ['Compras', '/compras?periodo=anio'],
  ['Resultados, 12 meses', '/resultados?periodo=12m'], ['Clientes, un cliente', '/clientes?periodo=anio&cliente=1500'],
  ['Flujo de caja libre', '/informes/flujo-de-caja-libre'], ['Facturas pendientes', '/informes/facturas-pendientes'],
  ['Previsiones', '/previsiones'], ['Auditoría', '/ajustes/auditoria'],
];
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1360, height: 1000 } });
  await ctx.addInitScript(() => { window.IntersectionObserver = class { constructor(cb) { this.cb = cb; } observe(el) { this.cb([{ isIntersecting: true, target: el }]); } disconnect() {} unobserve() {} }; });
  const p = await ctx.newPage();
  await p.goto(base + '/login'); await p.fill('#email', process.env.VOLUME_EMAIL); await p.fill('#password', process.env.VOLUME_PASSWORD); await p.click('button[type=submit]'); await p.waitForURL('**/resumen**');
  const rounds = Number(process.argv[2] || 3); const rows = [];
  for (const [name, path] of PAGES) {
    const times = [];
    for (let i = 0; i < rounds; i++) {
      const t0 = Date.now();
      await p.goto(base + path, { waitUntil: 'commit' });
      await p.waitForFunction(() => { const m = document.querySelector('main:not([hidden])') ?? document.querySelector('main'); return m && !m.querySelector('.animate-pulse') && (m.querySelector('footer, table, [role=alert], canvas')); }, null, { timeout: 120000, polling: 50 });
      times.push(Date.now() - t0);
    }
    const alerts = await p.locator('main [data-variant=destructive]').count();
    rows.push([name, times[0], Math.min(...times.slice(1)), alerts]);
    console.log(`${name.padEnd(24)} primera ${String(times[0]).padStart(6)} ms   después ${String(Math.min(...times.slice(1))).padStart(6)} ms ${alerts ? ' ERROR EN PÁGINA' : ''}`);
  }
  await b.close();
})();
