// Teste no navegador (o vitest corre no runtime dos Workers, sem DOM): em /grupos e /grupos/<letra>,
// cada equipa desclassificada aparece na última linha da tabela do seu grupo ("Desclassificada", "–" em
// todas as colunas, sem posição) e os lugares das outras são os da classificação do /api/torneio.
//
// Uso (com o Worker local a servir o dist/, por exemplo `npx wrangler dev --port 8790` com uma D1 que tenha
// uma equipa desclassificada): node test/navegador/grupos-desclassificada.mjs http://localhost:8790
// Precisa do google-chrome. Sai com código 1 se alguma verificação falhar.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = process.argv[2] ?? 'http://localhost:8790';
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
const perfil = mkdtempSync(join(tmpdir(), 'grupos-desc-'));
const chrome = spawn('google-chrome', ['--headless=new', '--remote-debugging-port=9336', `--user-data-dir=${perfil}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
let alvos;
for (let i = 0; i < 40; i++) {
  try {
    alvos = await (await fetch('http://127.0.0.1:9336/json')).json();
    if (alvos.some((t) => t.type === 'page')) break;
  } catch {}
  await dorme(300);
}
const ws = new WebSocket(alvos.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let n = 0;
const espera = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id) espera.get(m.id)?.(m);
});
const cmd = (method, params = {}) => new Promise((r) => { const i = ++n; espera.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const avaliar = async (x) => (await cmd('Runtime.evaluate', { expression: x, returnByValue: true })).result.result.value;

const falhas = [];
const verificar = (ok, texto) => { console.log(`${ok ? 'ok  ' : 'FALHA'} ${texto}`); if (!ok) falhas.push(texto); };

try {
  const d = await (await fetch(`${base}/api/torneio`)).json();
  const nome = new Map(d.equipas.map((e) => [e.id, e.nome]));
  const comDesc = d.grupos.filter((g) => g.desclassificadas?.length);
  verificar(comDesc.length > 0, 'há pelo menos um grupo com uma equipa desclassificada nos dados');
  await cmd('Runtime.enable');
  for (const [pagina, seletor] of [['/grupos', (g) => `#grupo-${g.toLowerCase()} tbody tr`], ['/grupos/LETRA', () => '[data-tabela] tbody tr']]) {
    for (const g of comDesc) {
      const url = base + pagina.replace('LETRA', g.grupo.toLowerCase());
      await cmd('Page.navigate', { url });
      await dorme(3000);
      const linhas = await avaliar(
        `[...document.querySelectorAll(${JSON.stringify(seletor(g.grupo))})].map((tr) => ({ desc: tr.classList.contains('desclassificada'), celulas: [...tr.querySelectorAll('td')].map((td) => td.textContent.trim()), nome: tr.querySelector('.equipa')?.textContent.trim() ?? '' }))`,
      );
      const esperadas = (g.provisoria ?? g.linhas).map((l) => nome.get(l.equipa));
      const normais = linhas.filter((l) => !l.desc);
      verificar(normais.length === esperadas.length && normais.every((l, i) => l.celulas[0] === String(i + 1) && l.nome.startsWith(esperadas[i])), `${url}: lugares 1–${esperadas.length} iguais à classificação (${esperadas.join(', ')})`);
      const fim = linhas.slice(normais.length);
      verificar(linhas.slice(0, normais.length).every((l) => !l.desc), `${url}: as desclassificadas estão depois de todas as outras`);
      verificar(
        fim.length === g.desclassificadas.length &&
          fim.every((l, i) => l.nome.startsWith(nome.get(g.desclassificadas[i])) && l.nome.includes('Desclassificada') && l.celulas.every((c, k) => k === 1 || c === '–')),
        `${url}: ${g.desclassificadas.map((id) => nome.get(id)).join(', ')} na última linha, com "Desclassificada" e "–" em todas as colunas`,
      );
    }
  }
} finally {
  ws.close();
  chrome.kill();
  await dorme(300);
  rmSync(perfil, { recursive: true, force: true });
}
if (falhas.length) {
  console.log(`\n${falhas.length} verificação(ões) falharam.`);
  process.exit(1);
}
console.log('\nTudo certo.');
