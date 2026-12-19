// Nomes curtos dos jogadores reais: lê a D1 de produção (só leitura) e escreve, em privado/ (fora do
// git, tem dados pessoais):
// - privado/nomes-curtos-relatorio.md: todos os jogadores por equipa, com as colisões e as correções
//   de capitalização assinaladas, para rever;
// - privado/nomes-curtos.sql: os UPDATE a aplicar depois de revistos (só preenche quem ainda não tem
//   nome curto, e só se o nome completo for o mesmo que foi lido: nunca apaga uma edição do admin).
// Uso: node --experimental-strip-types scripts/nomes-curtos.ts
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { nomeCapitalizado, nomesCurtosEquipa } from '../worker/nomes.ts';

interface Linha {
  id: number;
  equipa: string;
  nome: string;
  numero: number | null;
}
const sql = `SELECT j.id, e.nome AS equipa, j.nome, j.numero FROM jogadores j JOIN equipas e ON e.id = j.equipa_id
  WHERE j.teste = 0 ORDER BY e.grupo, e.posicao_grupo, j.numero IS NULL, j.numero, j.nome`;
const saida = execFileSync('npx', ['wrangler', 'd1', 'execute', 'torneio', '--remote', '--json', '--command', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const linhas = (JSON.parse(saida) as { results: Linha[] }[])[0].results;

const porEquipa = new Map<string, Linha[]>();
for (const l of linhas) porEquipa.set(l.equipa, [...(porEquipa.get(l.equipa) ?? []), l]);

const q = (t: string) => `'${t.replaceAll("'", "''")}'`;
const md: string[] = ['# Nomes curtos dos jogadores (para rever)', '', 'Gerado por scripts/nomes-curtos.ts. Dados pessoais: não entra no git.', ''];
const updates: string[] = ['-- Gerado por scripts/nomes-curtos.ts. Dados pessoais: não entra no git.'];
const avisos: string[] = [];
let colisoes = 0;
let correcoes = 0;
for (const [equipa, lista] of porEquipa) {
  const curtos = nomesCurtosEquipa(lista.map((l) => l.nome));
  md.push(`## ${equipa}`, '', '| N.º | Nome completo | Nome curto | Nota |', '|---|---|---|---|');
  lista.forEach((l, i) => {
    const c = curtos[i];
    const notas: string[] = [];
    if (c.colisao === 'outro-apelido') notas.push('colisão: outro apelido');
    if (c.colisao === 'dois-apelidos') notas.push('colisão: dois apelidos');
    if (c.colisao === 'por-resolver') notas.push('**colisão por resolver: editar no admin**');
    if (c.corrigido) notas.push('capitalização corrigida');
    if (nomeCapitalizado(l.nome) !== l.nome.trim().replace(/\s+/g, ' ')) notas.push(`nome completo com outra capitalização: ${nomeCapitalizado(l.nome)}`);
    if (c.colisao !== 'nenhuma') colisoes++;
    if (c.corrigido) correcoes++;
    if (notas.length) avisos.push(`- ${equipa}: ${l.nome} → **${c.curto}** (${notas.join('; ')})`);
    md.push(`| ${l.numero ?? '—'} | ${l.nome} | ${c.curto} | ${notas.join('; ')} |`);
    updates.push(`UPDATE jogadores SET nome_curto = ${q(c.curto)} WHERE id = ${l.id} AND nome = ${q(l.nome)} AND nome_curto IS NULL AND teste = 0;`);
  });
  md.push('');
}
md.splice(4, 0, `**${linhas.length} jogadores, ${porEquipa.size} equipas: ${colisoes} com colisão, ${correcoes} com capitalização corrigida.**`, '', '### Casos a rever', '', ...(avisos.length ? avisos : ['- Nenhum.']), '');
mkdirSync('privado', { recursive: true });
writeFileSync('privado/nomes-curtos-relatorio.md', md.join('\n') + '\n');
writeFileSync('privado/nomes-curtos.sql', updates.join('\n') + '\n');
console.log(`${linhas.length} jogadores · ${colisoes} colisões · ${correcoes} correções de capitalização`);
console.log('Escrito: privado/nomes-curtos-relatorio.md e privado/nomes-curtos.sql');
