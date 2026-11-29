// Revelações discretas, uma só vez, quando um elemento entra no ecrã.
// Sem IntersectionObserver ou com movimento reduzido, nada se prepara: fica tudo no estado final.

export const menosMovimento = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Chama `preparar` já (ex.: pôr o estado inicial) e `revelar` quando o elemento entra no ecrã.
 * Devolve false (e não chama nada) se a revelação não deve acontecer.
 */
export function aoEntrar(el: Element, revelar: () => void, preparar?: () => void, limiar = 0.35): boolean {
  if (menosMovimento() || !('IntersectionObserver' in window)) return false;
  preparar?.();
  const io = new IntersectionObserver(
    (entradas) => {
      if (entradas.some((e) => e.isIntersecting)) {
        io.disconnect();
        revelar();
      }
    },
    { threshold: limiar },
  );
  io.observe(el);
  return true;
}
