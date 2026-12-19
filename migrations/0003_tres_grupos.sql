-- 19/12: o sorteio foi feito sem público (sem tabela "sorteio") e são 13 equipas em 3 grupos
-- (A com 5, B e C com 4). Os limites deixam de estar presos a 4 grupos de 4 equipas e 3 jornadas:
-- grupo de A a H, posição no grupo de 1 a 8, jornada de 1 a 10. O formato das eliminatórias fica
-- na configuração (chave "eliminatorias"), por decidir.
-- O SQLite não altera CHECK: as tabelas equipas e jogos são recriadas (estão vazias em produção;
-- as linhas existentes são copiadas na mesma).
PRAGMA defer_foreign_keys = true;

DROP TRIGGER sorteio_sem_update;
DROP TRIGGER sorteio_sem_delete;
DROP TRIGGER sorteio_teste_coerente;
DROP TABLE sorteio;

-- Os gatilhos que leem equipas e jogos são recriados no fim.
DROP TRIGGER jogadores_teste_coerente;
DROP TRIGGER eventos_teste_coerente;
DROP TRIGGER cervejas_teste_coerente;

CREATE TABLE equipas_nova (
  id INTEGER PRIMARY KEY,
  -- Chave externa estável (ex.: "A1" na importação real, ou o id dos dados de exemplo).
  ref TEXT,
  nome TEXT NOT NULL CHECK (length(nome) BETWEEN 1 AND 60),
  sigla TEXT NOT NULL CHECK (length(sigla) BETWEEN 1 AND 3),
  cor TEXT NOT NULL CHECK (length(cor) = 7 AND substr(cor, 1, 1) = '#' AND NOT substr(cor, 2) GLOB '*[^0-9A-Fa-f]*'),
  grupo TEXT CHECK (length(grupo) = 1 AND grupo BETWEEN 'A' AND 'H'),
  posicao_grupo INTEGER CHECK (posicao_grupo BETWEEN 1 AND 8),
  -- Só visível no admin.
  responsavel_nome TEXT CHECK (length(responsavel_nome) <= 80),
  teste INTEGER NOT NULL DEFAULT 0 CHECK (teste IN (0, 1)),
  UNIQUE (sigla, teste),
  UNIQUE (ref, teste),
  UNIQUE (grupo, posicao_grupo, teste)
);
INSERT INTO equipas_nova SELECT id, ref, nome, sigla, cor, grupo, posicao_grupo, responsavel_nome, teste FROM equipas;
DROP TABLE equipas;
ALTER TABLE equipas_nova RENAME TO equipas;

CREATE TABLE jogos_nova (
  id INTEGER PRIMARY KEY,
  ref TEXT,
  fase TEXT NOT NULL CHECK (fase IN ('grupos', 'oitavos', 'quartos', 'meias', 'terceiro', 'final')),
  grupo TEXT CHECK (length(grupo) = 1 AND grupo BETWEEN 'A' AND 'H'),
  jornada INTEGER CHECK (jornada BETWEEN 1 AND 10),
  inicio TEXT NOT NULL,
  casa_id INTEGER REFERENCES equipas (id),
  fora_id INTEGER REFERENCES equipas (id),
  -- Lugar ainda por decidir nas eliminatórias (ex.: "1.º Grupo A", "Vencedor Q1").
  casa_origem TEXT,
  fora_origem TEXT,
  estado TEXT NOT NULL DEFAULT 'agendado'
    CHECK (estado IN ('agendado', 'a-decorrer', 'intervalo', 'terminado')),
  -- Estado do relógio em JSON (gerido pela mesa do jogo).
  relogio TEXT,
  -- Local (por omissão, o pavilhão do torneio).
  local TEXT CHECK (length(local) <= 80),
  teste INTEGER NOT NULL DEFAULT 0 CHECK (teste IN (0, 1)),
  CHECK (casa_id IS NULL OR fora_id IS NULL OR casa_id <> fora_id),
  UNIQUE (ref, teste)
);
INSERT INTO jogos_nova (id, ref, fase, grupo, jornada, inicio, casa_id, fora_id, casa_origem, fora_origem, estado, relogio, teste)
  SELECT id, ref, fase, grupo, jornada, inicio, casa_id, fora_id, casa_origem, fora_origem, estado, relogio, teste FROM jogos;
DROP TABLE jogos;
ALTER TABLE jogos_nova RENAME TO jogos;
CREATE INDEX jogos_inicio ON jogos (inicio);

CREATE TRIGGER jogadores_teste_coerente BEFORE INSERT ON jogadores
WHEN (SELECT teste FROM equipas WHERE id = NEW.equipa_id) IS NOT NEW.teste
BEGIN SELECT RAISE(ABORT, 'jogadores: equipa de teste/real não coincide'); END;
CREATE TRIGGER eventos_teste_coerente BEFORE INSERT ON eventos
WHEN (SELECT teste FROM jogos WHERE id = NEW.jogo_id) IS NOT NEW.teste
BEGIN SELECT RAISE(ABORT, 'eventos: jogo de teste/real não coincide'); END;
CREATE TRIGGER cervejas_teste_coerente BEFORE INSERT ON cervejas
WHEN (SELECT teste FROM equipas WHERE id = NEW.equipa_id) IS NOT NEW.teste
BEGIN SELECT RAISE(ABORT, 'cervejas: equipa de teste/real não coincide'); END;
-- Jogos de teste só com equipas de teste (e reais só com reais).
CREATE TRIGGER jogos_teste_coerente BEFORE INSERT ON jogos
WHEN (NEW.casa_id IS NOT NULL AND (SELECT teste FROM equipas WHERE id = NEW.casa_id) IS NOT NEW.teste)
  OR (NEW.fora_id IS NOT NULL AND (SELECT teste FROM equipas WHERE id = NEW.fora_id) IS NOT NEW.teste)
BEGIN SELECT RAISE(ABORT, 'jogos: equipa de teste/real não coincide'); END;
CREATE TRIGGER jogos_teste_coerente_update BEFORE UPDATE OF casa_id, fora_id, teste ON jogos
WHEN (NEW.casa_id IS NOT NULL AND (SELECT teste FROM equipas WHERE id = NEW.casa_id) IS NOT NEW.teste)
  OR (NEW.fora_id IS NOT NULL AND (SELECT teste FROM equipas WHERE id = NEW.fora_id) IS NOT NEW.teste)
BEGIN SELECT RAISE(ABORT, 'jogos: equipa de teste/real não coincide'); END;
