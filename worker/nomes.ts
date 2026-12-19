// Nomes curtos dos jogadores: primeiro nome + último apelido (ex.: "César Magina"). O nome completo
// só aparece no admin. Regras (decididas pela organização):
// - as partículas (da, de, do, das, dos, e) nunca são o apelido escolhido;
// - capitalização corrigida ("valente" -> "Valente"; partículas em minúsculas);
// - dois jogadores da mesma equipa com o mesmo nome curto: cada um tenta primeiro nome + outro
//   apelido (do último para o primeiro) até ficarem diferentes; se mesmo assim coincidirem,
//   primeiro nome + dois apelidos (os dois últimos).
// O resultado fica na D1 (jogadores.nome_curto) e pode ser editado no admin.

const PARTICULAS = new Set(['da', 'de', 'do', 'das', 'dos', 'e']);

/** "valente" -> "Valente", "JOÃO" -> "João", "da" -> "da", "ana-rita" -> "Ana-Rita", "d'ávila" -> "D'Ávila". */
export function capitalizar(palavra: string, primeira = false): string {
  const p = palavra.toLocaleLowerCase('pt');
  if (!primeira && PARTICULAS.has(p)) return p;
  return p.replace(/(^|[-'’])(\p{L})/gu, (_, sep: string, l: string) => sep + l.toLocaleUpperCase('pt'));
}

/** Nome completo com a capitalização corrigida (para comparar e para o relatório). */
export const nomeCapitalizado = (nome: string) =>
  nome.trim().split(/\s+/).map((p, i) => capitalizar(p, i === 0)).join(' ');

/** Primeiro nome e apelidos possíveis (sem partículas), já capitalizados. */
function partes(nome: string): { primeiro: string; apelidos: string[] } {
  const palavras = nomeCapitalizado(nome).split(' ').filter(Boolean);
  const [primeiro = '', ...resto] = palavras;
  return { primeiro, apelidos: resto.filter((p) => !PARTICULAS.has(p.toLocaleLowerCase('pt'))) };
}

export interface NomeCurto {
  curto: string;
  /** O que aconteceu (para o relatório): capitalização corrigida e/ou colisão resolvida. */
  corrigido: boolean;
  colisao: 'nenhuma' | 'outro-apelido' | 'dois-apelidos' | 'por-resolver';
}

/** Nomes curtos de uma equipa (a colisão só conta dentro da mesma equipa). Mesma ordem da entrada. */
export function nomesCurtosEquipa(nomes: string[]): NomeCurto[] {
  const ps = nomes.map(partes);
  const base = (i: number, k: number) => {
    const { primeiro, apelidos } = ps[i];
    return apelidos.length ? `${primeiro} ${apelidos[k]}` : primeiro;
  };
  // Índice do apelido usado (começa no último).
  const idx = ps.map((p) => Math.max(0, p.apelidos.length - 1));
  const curto = ps.map((_, i) => base(i, idx[i]));
  const colisao: NomeCurto['colisao'][] = ps.map(() => 'nenhuma');
  const repetidos = () => {
    const conta = new Map<string, number>();
    for (const c of curto) conta.set(c.toLocaleLowerCase('pt'), (conta.get(c.toLocaleLowerCase('pt')) ?? 0) + 1);
    return curto.map((c) => (conta.get(c.toLocaleLowerCase('pt')) ?? 0) > 1);
  };
  // Cada jogador em colisão passa ao apelido anterior, até não haver colisões ou acabarem os apelidos.
  for (let volta = 0; volta < 10; volta++) {
    const rep = repetidos();
    if (!rep.some(Boolean)) break;
    let mudou = false;
    rep.forEach((r, i) => {
      if (r && idx[i] > 0) {
        idx[i]--;
        curto[i] = base(i, idx[i]);
        colisao[i] = 'outro-apelido';
        mudou = true;
      }
    });
    if (!mudou) break;
  }
  // Ainda iguais: primeiro nome + dois apelidos (os dois últimos).
  repetidos().forEach((r, i) => {
    if (!r) return;
    const { primeiro, apelidos } = ps[i];
    if (apelidos.length >= 2) {
      curto[i] = `${primeiro} ${apelidos.slice(-2).join(' ')}`;
      colisao[i] = 'dois-apelidos';
    }
  });
  repetidos().forEach((r, i) => {
    if (r) colisao[i] = 'por-resolver';
  });
  return curto.map((c, i) => {
    const original = nomes[i].trim().split(/\s+/);
    const corrigido = original.some((p, j) => {
      const cap = capitalizar(p, j === 0);
      return cap !== p && c.split(' ').includes(cap);
    });
    return { curto: c, corrigido, colisao: colisao[i] };
  });
}

/**
 * Para o público e a mesa: troca o nome completo pelo nome curto (o guardado na D1 ou, se não houver,
 * o calculado com as colisões da equipa). O nome completo não sai daqui.
 */
export function comNomesCurtos<T extends { equipa: number; nome: string; nome_curto: string | null }>(
  linhas: T[],
): (Omit<T, 'nome_curto'> & { nome: string })[] {
  const porEquipa = new Map<number, T[]>();
  for (const l of linhas) porEquipa.set(l.equipa, [...(porEquipa.get(l.equipa) ?? []), l]);
  const calculado = new Map<T, string>();
  for (const lista of porEquipa.values()) {
    const curtos = nomesCurtosEquipa(lista.map((l) => l.nome));
    lista.forEach((l, i) => calculado.set(l, curtos[i].curto));
  }
  return linhas.map((l) => {
    const { nome_curto, ...resto } = l;
    return { ...resto, nome: nome_curto?.trim() || calculado.get(l)! };
  });
}
