// Taça da Cerveja: linhas da classificação (o servidor já ordena por pontos e nome). Empates partilham
// a posição (1.º, 1.º, 3.º). Só totais por equipa: nunca a hora nem cada venda.
import { porId, type Dados, type Equipa } from './dados';

export interface LinhaTaca {
  equipa: Equipa;
  pos: number;
  pontos: number;
  empatado: boolean;
}

export function linhasTaca(d: Dados): LinhaTaca[] {
  const equipas = porId(d.equipas);
  const lista = (d.taca ?? []).filter((l) => equipas.has(l.equipa));
  return lista.map((l, i) => {
    const pos = lista.findIndex((x) => x.pontos === l.pontos) + 1;
    const empatado = lista.some((x, j) => j !== i && x.pontos === l.pontos);
    return { equipa: equipas.get(l.equipa)!, pos, pontos: l.pontos, empatado };
  });
}
