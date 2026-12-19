// Admin (fase 1). Sem dependências de outros scripts do site, para não mexer na divisão dos ficheiros
// JS das páginas públicas. Todas as escritas levam Idempotency-Key (o mesmo em cada nova tentativa
// do mesmo clique) e o cabeçalho X-Requested-With do admin.

type Fase = 'pre-sorteio' | 'torneio' | 'terminado';
interface LinhaRegisto {
  id: number;
  quando: string;
  email: string;
  acao: string;
  antes: string | null;
  depois: string | null;
}
interface Painel {
  eu: { email: string; perfil: 'admin' | 'mesa' | 'bar' };
  fase: Fase;
  previsualizacao: Fase | null;
  previsualizacaoDisponivel: boolean;
  teste: { equipas: number; jogadores: number; jogos: number; eventos: number; total: number };
  auditoria: LinhaRegisto[];
}

const NOMES: Record<string, string> = {
  'pre-sorteio': 'Antes do sorteio',
  torneio: 'Torneio',
  terminado: 'Terminado',
};
const PERFIS: Record<string, string> = { admin: 'Administrador', mesa: 'Mesa', bar: 'Bar' };
const ACOES: Record<string, string> = {
  fase: 'Mudou a fase',
  previsualizacao: 'Pré-visualização',
  'teste/carregar': 'Carregou os dados de teste',
  'teste/carregar/exemplo': 'Carregou os dados de teste (exemplo completo)',
  'teste/carregar/jogo': 'Carregou o jogo a fingir',
  evento: 'Registou um acontecimento',
  'evento/anular': 'Anulou um acontecimento',
  cerveja: 'Registou cervejas',
  'cerveja/anular': 'Anulou cervejas',
  'teste/apagar': 'Apagou os dados de teste',
};

const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const $$ = <T extends Element = HTMLElement>(s: string) => [...document.querySelectorAll<T>(s)];

const aviso = $('[data-aviso]');
function avisar(texto: string, ok = false) {
  aviso.textContent = texto;
  aviso.classList.toggle('ok', ok);
  aviso.hidden = false;
}

const novaChave = () => crypto.randomUUID().replaceAll('-', '');

async function pedir<T>(caminho: string, corpo?: unknown, chave?: string): Promise<{ estado: number; dados: T }> {
  const init: RequestInit = { credentials: 'same-origin', headers: { Accept: 'application/json' } };
  if (corpo !== undefined) {
    init.method = 'POST';
    init.headers = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Requested-With': 'aradafutsalcup-admin',
      ...(chave ? { 'Idempotency-Key': chave } : {}),
    };
    init.body = JSON.stringify(corpo);
  }
  // Até 3 tentativas se a rede falhar (com a mesma Idempotency-Key: não duplica).
  for (let tentativa = 0; ; tentativa++) {
    try {
      const r = await fetch(caminho, init);
      // Sessão do Access expirada: o Access redireciona para o login (ou responde 401).
      if (r.status === 401 || r.redirected || r.type === 'opaqueredirect') {
        avisar('A sessão expirou. Recarrega a página para entrar outra vez.');
        throw new Error('sessão');
      }
      const dados = (await r.json().catch(() => ({}))) as T;
      return { estado: r.status, dados };
    } catch (e) {
      if ((e as Error).message === 'sessão' || tentativa >= 2) throw e;
      await new Promise((ok) => setTimeout(ok, 800 * (tentativa + 1)));
    }
  }
}

const hora = new Intl.DateTimeFormat('pt-PT', {
  timeZone: 'Europe/Lisbon',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function descrever(l: LinhaRegisto): string {
  const ler = (s: string | null) => {
    try {
      return s ? (JSON.parse(s) as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  const antes = ler(l.antes);
  const depois = ler(l.depois);
  if (l.acao === 'fase') return `${ACOES.fase}: ${NOMES[String(antes?.fase)] ?? '?'} → ${NOMES[String(depois?.fase)] ?? '?'}`;
  if (l.acao === 'previsualizacao') {
    return depois?.fase ? `${ACOES.previsualizacao}: ver como ${NOMES[String(depois.fase)]}` : 'Parou a pré-visualização';
  }
  if (l.acao.startsWith('relogio/')) {
    const RELOGIO: Record<string, string> = {
      comecar: 'começou', pausar: 'pausou', retomar: 'retomou', intervalo: 'intervalo', segunda: '2.ª parte',
      prolongamento: 'prolongamento', penaltis: 'penáltis', terminar: 'terminou', reabrir: 'reabriu',
    };
    return `Relógio do jogo ${String(antes?.jogo_id ?? '?')}: ${RELOGIO[l.acao.slice(8)] ?? l.acao.slice(8)}`;
  }
  return ACOES[l.acao] ?? l.acao;
}

let ultimoId: number | null = null;
function mostrarRegisto(linhas: LinhaRegisto[], juntar: boolean) {
  const lista = $('[data-registo]');
  if (!juntar) lista.replaceChildren();
  for (const l of linhas) {
    const li = document.createElement('li');
    const quando = document.createElement('span');
    quando.className = 'quando';
    quando.textContent = `${hora.format(new Date(l.quando))} · ${l.email}`;
    li.append(quando, descrever(l));
    lista.append(li);
  }
  if (!juntar && !linhas.length) {
    const li = document.createElement('li');
    li.textContent = 'Ainda não há alterações.';
    lista.append(li);
  }
  ultimoId = linhas.at(-1)?.id ?? ultimoId;
  $('[data-registo-mais]').hidden = linhas.length < 30;
}

let painel: Painel | null = null;
let faseEscolhida: Fase | null = null;

function mostrar(p: Painel) {
  painel = p;
  $('[data-fase-atual]').textContent = NOMES[p.fase];
  $('[data-ver-atual]').textContent = p.previsualizacao ? NOMES[p.previsualizacao] : 'ninguém (o site normal)';
  $$<HTMLButtonElement>('[data-ver]').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.ver === p.previsualizacao));
    b.disabled = !p.previsualizacaoDisponivel;
  });
  $<HTMLButtonElement>('[data-ver-parar]').disabled = !p.previsualizacao;

  const comTeste = p.teste.total > 0;
  $$<HTMLInputElement>('input[name="fase"]').forEach((r) => {
    r.checked = r.value === (faseEscolhida ?? p.fase);
    r.disabled = r.value === p.fase || (comTeste && p.fase === 'pre-sorteio');
  });
  $('[data-nota-teste]').hidden = !(comTeste && p.fase === 'pre-sorteio');
  $<HTMLButtonElement>('[data-mudar-fase]').disabled = !faseEscolhida || faseEscolhida === p.fase;

  const t = p.teste;
  $('[data-teste-contagem]').textContent = comTeste
    ? `Carregados: ${t.equipas} equipas, ${t.jogadores} jogadores, ${t.jogos} jogos, ${t.eventos} golos.`
    : 'Não há dados de teste carregados.';
  const podeTeste = p.fase === 'pre-sorteio';
  $<HTMLButtonElement>('[data-teste-carregar]').disabled = !podeTeste || comTeste;
  $<HTMLButtonElement>('[data-teste-jogo]').disabled = !podeTeste || comTeste;
  $<HTMLButtonElement>('[data-teste-apagar]').disabled = !podeTeste || !comTeste;
  mostrarRegisto(p.auditoria, false);
}

async function atualizar() {
  const { estado, dados } = await pedir<Painel & { erro?: string }>('/api/admin/painel');
  if (estado !== 200) throw new Error(dados.erro ?? `HTTP ${estado}`);
  mostrar(dados);
}

/** Corre uma escrita; desativa os botões enquanto corre e mostra o resultado. */
async function acao(caminho: string, corpo: unknown, sucesso: string, idempotente = true) {
  const botoes = $$<HTMLButtonElement>('[data-so-admin] button');
  botoes.forEach((b) => (b.disabled = true));
  try {
    const { estado, dados } = await pedir<{ erro?: string }>(caminho, corpo, idempotente ? novaChave() : undefined);
    if (estado >= 400) avisar(dados.erro ?? `Não foi possível (HTTP ${estado}).`);
    else avisar(sucesso, true);
  } catch {
    if (aviso.hidden) avisar('Sem ligação ao servidor. Tenta outra vez.');
  }
  faseEscolhida = null;
  $('[data-confirmar-fase]').hidden = true;
  $('[data-confirmar-apagar]').hidden = true;
  botoes.forEach((b) => (b.disabled = false));
  await atualizar().catch(() => undefined);
}

async function iniciar() {
  let eu: Painel['eu'];
  try {
    const r = await pedir<Painel['eu'] & { erro?: string }>('/api/admin/eu');
    if (r.estado !== 200) throw new Error(r.dados.erro ?? `HTTP ${r.estado}`);
    eu = r.dados;
  } catch (e) {
    $('[data-quem]').textContent = 'Sem acesso.';
    if (aviso.hidden) avisar(`Não foi possível entrar: ${(e as Error).message}`);
    return;
  }
  const quem = $('[data-quem]');
  const email = document.createElement('strong');
  email.textContent = eu.email;
  const perfil = document.createElement('span');
  perfil.className = 'perfil';
  perfil.textContent = PERFIS[eu.perfil] ?? eu.perfil;
  quem.replaceChildren('Entraste como ', email, perfil);

  $('[data-mesa]').hidden = eu.perfil !== 'admin' && eu.perfil !== 'mesa';
  if (eu.perfil !== 'admin') {
    $('[data-perfil-bar]').hidden = eu.perfil !== 'bar';
    return;
  }
  $$('[data-so-admin]').forEach((s) => (s.hidden = false));
  await atualizar().catch((e) => avisar(`Não foi possível ler o estado: ${(e as Error).message}`));

  $$<HTMLInputElement>('input[name="fase"]').forEach((r) =>
    r.addEventListener('change', () => {
      faseEscolhida = r.value as Fase;
      $('[data-confirmar-fase]').hidden = true;
      if (painel) $<HTMLButtonElement>('[data-mudar-fase]').disabled = faseEscolhida === painel.fase;
    }),
  );
  $('[data-mudar-fase]').addEventListener('click', () => {
    if (!painel || !faseEscolhida) return;
    $('[data-texto-confirmar]').textContent =
      `Mudar o site de "${NOMES[painel.fase]}" para "${NOMES[faseEscolhida]}"? O público vê a mudança em segundos.`;
    $('[data-confirmar-fase]').hidden = false;
    $<HTMLButtonElement>('[data-sim-fase]').focus();
  });
  $('[data-nao-fase]').addEventListener('click', () => {
    $('[data-confirmar-fase]').hidden = true;
  });
  $('[data-sim-fase]').addEventListener('click', () => {
    if (!faseEscolhida) return;
    const f = faseEscolhida;
    void acao('/api/admin/fase', { fase: f, confirmar: f }, `Fase mudada para "${NOMES[f]}".`);
  });

  $$<HTMLButtonElement>('[data-ver]').forEach((b) =>
    b.addEventListener('click', () =>
      acao(
        '/api/admin/previsualizacao',
        { fase: b.dataset.ver },
        `Pré-visualização: ${NOMES[b.dataset.ver!]}. Abre o site para ver.`,
        false,
      ),
    ),
  );
  $('[data-ver-parar]').addEventListener('click', () =>
    acao('/api/admin/previsualizacao', { fase: null }, 'Pré-visualização parada.', false),
  );

  $('[data-teste-carregar]').addEventListener('click', () =>
    acao('/api/admin/teste/carregar', { conjunto: 'exemplo' }, 'Dados de teste carregados.'),
  );
  $('[data-teste-jogo]').addEventListener('click', () =>
    acao('/api/admin/teste/carregar', { conjunto: 'jogo' }, 'Jogo a fingir carregado. Abre a mesa do jogo e a pré-visualização "Torneio".'),
  );
  $('[data-teste-apagar]').addEventListener('click', () => {
    $('[data-confirmar-apagar]').hidden = false;
    $<HTMLButtonElement>('[data-sim-apagar]').focus();
  });
  $('[data-nao-apagar]').addEventListener('click', () => {
    $('[data-confirmar-apagar]').hidden = true;
  });
  $('[data-sim-apagar]').addEventListener('click', () =>
    acao('/api/admin/teste/apagar', {}, 'Dados de teste apagados.'),
  );

  $('[data-registo-mais]').addEventListener('click', async () => {
    const { dados } = await pedir<{ auditoria: LinhaRegisto[] }>(`/api/admin/auditoria?antes=${ultimoId ?? ''}`);
    mostrarRegisto(dados.auditoria ?? [], true);
  });
}

void iniciar();
