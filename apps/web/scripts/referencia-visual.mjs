import { chromium } from '@playwright/test';
// Referencia visual de Sentidiño BI: Resumen, Resultados y Tesorería en claro y oscuro, a 1440 y 390 px.
// Uso: BASE_URL=http://localhost:3100 EMAIL=... PASSWORD=... node scripts/referencia-visual.mjs <carpeta>
// Imprime en JSON el tiempo de carga (mediana y máximo de tres), el desbordamiento horizontal y los errores.
const out = process.argv[2];
const BASE = process.env.BASE_URL ?? 'http://localhost:3100';
const PAGES = ['/resumen?periodo=anio', '/resultados?periodo=anio', '/tesoreria'];
(async () => {
  const b = await chromium.launch(); const rows = [];
  for (const theme of ['claro', 'oscuro']) for (const [vp, viewport] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]]) {
    const ctx = await b.newContext({ viewport, deviceScaleFactor: 1 });
    await ctx.addInitScript(t => { try { localStorage.setItem('sentidino-tema', t); } catch {} }, theme);
    const p = await ctx.newPage(); const errors = [];
    p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
    await p.goto(BASE + '/login'); await p.fill('#email', process.env.EMAIL); await p.fill('#password', process.env.PASSWORD); await p.click('button[type=submit]'); await p.waitForURL('**/resumen**');
    for (const path of PAGES) {
      const times = [];
      for (let i = 0; i < 3; i++) { errors.length = 0; const t0 = Date.now(); await p.goto(BASE + path, { waitUntil: 'networkidle' }); times.push(Date.now() - t0); }
      times.sort((a, c) => a - c);
      await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 400) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 120)); } window.scrollTo(0, 0); }); await p.waitForTimeout(600);
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await p.screenshot({ path: `${out}/${theme}-${vp}${path.split('?')[0].replace(/\//g, '_')}.png`, fullPage: true });
      rows.push({ tema: theme, ancho: vp, ruta: path, mediana_ms: times[1], max_ms: times[2], desbordeX: overflow, errores: errors.length });
    }
    await ctx.close();
  }
  console.log(JSON.stringify(rows)); await b.close();
})();
