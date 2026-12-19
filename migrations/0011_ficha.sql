-- Ficha de jogo (21/12): quem vai a jogo em cada equipa, com o número da camisola só para esse jogo.
-- - Sem linhas de uma equipa num jogo = sem ficha: a mesa usa o plantel inteiro (como antes).
-- - "Guardar ficha" substitui as linhas da equipa nesse jogo; "Outro jogador do plantel" junta uma.
-- - suspenso_confirmado = 1: o jogador estava suspenso e a mesa marcou-o mesmo assim (fica também
--   na auditoria, como todas as alterações da ficha).
-- Só acrescenta uma tabela, um índice e um gatilho: nada muda nos dados que já existem.
CREATE TABLE fichas (
  jogo_id INTEGER NOT NULL REFERENCES jogos (id),
  equipa_id INTEGER NOT NULL REFERENCES equipas (id),
  jogador_id INTEGER NOT NULL REFERENCES jogadores (id),
  -- Número da camisola neste jogo (por omissão, o do plantel); NULL = sem número.
  numero INTEGER CHECK (numero IS NULL OR numero BETWEEN 0 AND 99),
  suspenso_confirmado INTEGER NOT NULL DEFAULT 0 CHECK (suspenso_confirmado IN (0, 1)),
  criado_em TEXT NOT NULL,
  criado_por TEXT NOT NULL,
  teste INTEGER NOT NULL DEFAULT 0 CHECK (teste IN (0, 1)),
  PRIMARY KEY (jogo_id, jogador_id)
);
CREATE INDEX fichas_jogo_equipa ON fichas (jogo_id, equipa_id);

-- Linhas de teste só referem jogos de teste (e as reais só referem reais), como nas outras tabelas.
CREATE TRIGGER fichas_teste_coerente BEFORE INSERT ON fichas
WHEN (SELECT teste FROM jogos WHERE id = NEW.jogo_id) IS NOT NEW.teste
BEGIN SELECT RAISE(ABORT, 'fichas: jogo de teste/real não coincide'); END;
