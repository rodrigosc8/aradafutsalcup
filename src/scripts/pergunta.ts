// Pergunta com "Continuar"/"Cancelar" (mesa e receção): o <dialog data-pergunta> de cada página.
// Usada no aviso de jogador suspenso (não bloqueia: quem decide é a organização) e na anulação de um
// cartão branco num jogo terminado.

/** O que o servidor diz de cada suspenso neste jogo (fichas.ts, suspensoesDoJogo). */
export interface SuspensaoAviso {
  jogador: number;
  expulsoEm: string | null;
  total: 1 | 2;
}

/** "Suspenso neste jogo, expulso em G12 (vermelho direto: 2 jogos de suspensão, art. 8)." */
export function textoSuspenso(s: SuspensaoAviso | undefined): string {
  const onde = s?.expulsoEm ? `expulso em ${s.expulsoEm}` : 'expulso num jogo anterior';
  const regra = s ? (s.total === 1 ? '2.º amarelo: 1 jogo de suspensão' : 'vermelho direto: 2 jogos de suspensão') : '';
  return `Suspenso neste jogo, ${onde}${regra ? ` (${regra}, art. 8)` : ''}.`;
}

/** Na lista de jogadores: "Suspenso · expulso em G12". */
export const textoSuspensoCurto = (s: SuspensaoAviso | undefined) => `Suspenso · ${s?.expulsoEm ? `expulso em ${s.expulsoEm}` : 'expulso num jogo anterior'}`;

/** Abre a pergunta e resolve com true em "Continuar" (false em "Cancelar" ou Esc). */
export function perguntar(titulo: string, texto: string, nota = ''): Promise<boolean> {
  const dlg = document.querySelector<HTMLDialogElement>('[data-pergunta]')!;
  dlg.querySelector('[data-pergunta-titulo]')!.textContent = titulo;
  dlg.querySelector('[data-pergunta-texto]')!.textContent = texto;
  const n = dlg.querySelector<HTMLElement>('[data-pergunta-nota]')!;
  n.textContent = nota;
  n.hidden = !nota;
  const sim = dlg.querySelector<HTMLButtonElement>('[data-pergunta-continuar]')!;
  const nao = dlg.querySelector<HTMLButtonElement>('[data-pergunta-cancelar]')!;
  return new Promise((resolver) => {
    let resposta = false;
    const continuar = () => {
      resposta = true;
      dlg.close();
    };
    const cancelar = () => dlg.close();
    sim.addEventListener('click', continuar);
    nao.addEventListener('click', cancelar);
    dlg.addEventListener(
      'close',
      () => {
        sim.removeEventListener('click', continuar);
        nao.removeEventListener('click', cancelar);
        resolver(resposta);
      },
      { once: true },
    );
    dlg.showModal();
    nao.focus();
  });
}
