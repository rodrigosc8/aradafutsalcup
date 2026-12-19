-- 20/12: expulsão por 2.º amarelo. O 2.º amarelo do mesmo jogador no mesmo jogo fica registado como
-- 'vermelho' com segundo_amarelo = 1: conta como vermelho (expulsão, fair-play e suspensão) e a
-- cronologia pública mostra "2.º amarelo · expulsão".
ALTER TABLE eventos ADD COLUMN segundo_amarelo INTEGER NOT NULL DEFAULT 0
  CHECK (segundo_amarelo = 0 OR (segundo_amarelo = 1 AND tipo = 'vermelho'));
