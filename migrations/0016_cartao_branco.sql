-- 26/12: cartão branco (fair-play). Só acrescenta 'branco' ao CHECK do tipo dos acontecimentos.
-- O SQLite não altera um CHECK: a tabela é recriada com o mesmo esquema (colunas, índices e gatilhos
-- iguais aos de produção a 26/12) e todas as linhas são copiadas com os mesmos ids (as anulações
-- continuam a apontar para o mesmo acontecimento). Nada mais muda.
PRAGMA defer_foreign_keys = true;

CREATE TABLE eventos_nova (
  id INTEGER PRIMARY KEY,
  jogo_id INTEGER NOT NULL REFERENCES jogos (id),
  tipo TEXT NOT NULL CHECK (tipo IN (
    'golo', 'autogolo', 'golo-sem-marcador', 'amarelo', 'vermelho',
    'penalti-marcado', 'penalti-falhado', 'anulacao', 'branco'
  )),
  equipa_id INTEGER REFERENCES equipas (id),
  jogador_id INTEGER REFERENCES jogadores (id),
  minuto INTEGER CHECK (minuto BETWEEN 0 AND 120),
  criado_em TEXT NOT NULL,
  criado_por TEXT NOT NULL,
  -- Aponta para a própria tabela nova (com o nome antigo, o DROP deixava as anulações sem pai e a
  -- transação falhava); o RENAME passa a referência para "eventos".
  anula_id INTEGER REFERENCES eventos_nova (id),
  teste INTEGER NOT NULL DEFAULT 0 CHECK (teste IN (0, 1)),
  chave TEXT CHECK (chave IS NULL OR (length(chave) BETWEEN 16 AND 64)),
  segundo_amarelo INTEGER NOT NULL DEFAULT 0
    CHECK (segundo_amarelo = 0 OR (segundo_amarelo = 1 AND tipo = 'vermelho')),
  periodo TEXT
    CHECK (periodo IS NULL OR periodo IN ('primeira', 'intervalo', 'segunda', 'prolongamento', 'penaltis', 'fim')),
  CHECK ((tipo = 'anulacao') = (anula_id IS NOT NULL))
);
INSERT INTO eventos_nova (id, jogo_id, tipo, equipa_id, jogador_id, minuto, criado_em, criado_por, anula_id, teste, chave, segundo_amarelo, periodo)
  SELECT id, jogo_id, tipo, equipa_id, jogador_id, minuto, criado_em, criado_por, anula_id, teste, chave, segundo_amarelo, periodo FROM eventos;
DROP TABLE eventos;
ALTER TABLE eventos_nova RENAME TO eventos;

CREATE INDEX eventos_jogo ON eventos (jogo_id);
CREATE UNIQUE INDEX eventos_anula_unico ON eventos (anula_id) WHERE anula_id IS NOT NULL;
CREATE UNIQUE INDEX eventos_chave ON eventos (chave) WHERE chave IS NOT NULL;
CREATE INDEX eventos_jogador ON eventos (jogador_id) WHERE jogador_id IS NOT NULL;

CREATE TRIGGER eventos_sem_update BEFORE UPDATE ON eventos
BEGIN SELECT RAISE(ABORT, 'eventos: só acrescentar (desfazer = evento de anulação)'); END;
CREATE TRIGGER eventos_sem_delete BEFORE DELETE ON eventos WHEN OLD.teste = 0
BEGIN SELECT RAISE(ABORT, 'eventos: só acrescentar (desfazer = evento de anulação)'); END;
CREATE TRIGGER eventos_teste_coerente BEFORE INSERT ON eventos
WHEN (SELECT teste FROM jogos WHERE id = NEW.jogo_id) IS NOT NEW.teste
BEGIN SELECT RAISE(ABORT, 'eventos: jogo de teste/real não coincide'); END;
