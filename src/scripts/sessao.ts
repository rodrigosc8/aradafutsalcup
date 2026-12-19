// Sessão do Cloudflare Access na mesa e no bar. Quando a sessão expira, o Access responde com um
// redirecionamento para o login (ou o Worker com 401/403). Os pedidos vão com redirect: 'manual':
// sem isso, o navegador seguia o redirecionamento para outro domínio, o CORS falhava e parecia "sem
// rede". Com a sessão perdida, a fila fica guardada ("por enviar"), aparece um aviso fixo com um
// botão para entrar outra vez e, depois do login, a fila sai sozinha (Idempotency-Key e chave fixas:
// não duplica).

/** fetch para a API do admin: mesma origem, sem seguir redirecionamentos (o do Access deteta-se). */
export const pedidoAdmin = (caminho: string, init: RequestInit = {}) =>
  fetch(caminho, { ...init, credentials: "same-origin", redirect: "manual" });

/** A resposta diz que a sessão do Access acabou (ou já não dá acesso)? */
export const semSessao = (r: Response) =>
  r.type === "opaqueredirect" ||
  r.redirected ||
  r.status === 0 ||
  r.status === 401 ||
  r.status === 403;

/** Mostra ou esconde o aviso fixo "Sessão expirada". O botão abre esta mesma página (o Access pede o login e volta). */
export function avisoSessao(visivel: boolean) {
  const aviso = document.querySelector<HTMLElement>("[data-sessao]");
  if (!aviso) return;
  aviso.hidden = !visivel;
  const entrar = aviso.querySelector<HTMLAnchorElement>("[data-sessao-entrar]");
  if (entrar) entrar.href = `${location.pathname}${location.search}`;
}

/** Sessão de volta (ex.: entrou noutro separador)? Pergunta ao servidor, sem efeitos. */
export async function sessaoValida(): Promise<boolean> {
  try {
    const r = await pedidoAdmin("/api/admin/eu", {
      headers: { Accept: "application/json" },
    });
    return r.ok && !semSessao(r);
  } catch {
    return false;
  }
}
