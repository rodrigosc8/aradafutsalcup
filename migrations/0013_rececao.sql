-- Receção (check-in) e boletim de jogo (20/12).
-- 1. Perfil novo 'rececao' em permissoes. O SQLite não muda um CHECK: a tabela é recriada com as
--    mesmas linhas (email e perfil) e o mesmo nome. Nada mais depende dela (sem chaves estrangeiras,
--    índices ou gatilhos).
-- 2. Ficha de jogo: capitão (C) e guarda-redes (GR) de cada jogador nesse jogo (por omissão, não).
-- 3. Tabela rececao: por jogo e equipa, a hora do check-in, treinador e delegado (opcionais, até
--    80 caracteres) e as pessoas extra que entram com a equipa (0 a 20). Só no admin e no boletim:
--    nunca no site público. Os nomes nunca vão para a auditoria.
-- 4. Acontecimentos: a parte do jogo em que foram registados (para o resultado ao intervalo e o do
--    prolongamento no boletim). Os que já existem ficam a NULL (o boletim usa então o minuto).
-- Os dados que já existem não mudam.

CREATE TABLE permissoes_nova (
  email TEXT PRIMARY KEY CHECK (email = lower(email) AND email LIKE '%_@_%'),
  perfil TEXT NOT NULL CHECK (perfil IN ('admin', 'mesa', 'bar', 'rececao'))
);
INSERT INTO permissoes_nova (email, perfil) SELECT email, perfil FROM permissoes;
DROP TABLE permissoes;
ALTER TABLE permissoes_nova RENAME TO permissoes;

ALTER TABLE fichas ADD COLUMN capitao INTEGER NOT NULL DEFAULT 0 CHECK (capitao IN (0, 1));
ALTER TABLE fichas ADD COLUMN guarda_redes INTEGER NOT NULL DEFAULT 0 CHECK (guarda_redes IN (0, 1));

CREATE TABLE rececao (
  jogo_id INTEGER NOT NULL REFERENCES jogos (id),
  equipa_id INTEGER NOT NULL REFERENCES equipas (id),
  -- ISO 8601 (UTC); NULL = check-in por fazer.
  checkin_em TEXT,
  treinador TEXT CHECK (treinador IS NULL OR length(treinador) BETWEEN 1 AND 80),
  delegado TEXT CHECK (delegado IS NULL OR length(delegado) BETWEEN 1 AND 80),
  extras INTEGER NOT NULL DEFAULT 0 CHECK (extras BETWEEN 0 AND 20),
  atualizado_em TEXT NOT NULL,
  atualizado_por TEXT NOT NULL,
  teste INTEGER NOT NULL DEFAULT 0 CHECK (teste IN (0, 1)),
  PRIMARY KEY (jogo_id, equipa_id)
);

-- Linhas de teste só referem jogos de teste (e as reais só referem reais), como na ficha.
CREATE TRIGGER rececao_teste_coerente BEFORE INSERT ON rececao
WHEN (SELECT teste FROM jogos WHERE id = NEW.jogo_id) IS NOT NEW.teste
BEGIN SELECT RAISE(ABORT, 'rececao: jogo de teste/real não coincide'); END;

ALTER TABLE eventos ADD COLUMN periodo TEXT
  CHECK (periodo IS NULL OR periodo IN ('primeira', 'intervalo', 'segunda', 'prolongamento', 'penaltis', 'fim'));
