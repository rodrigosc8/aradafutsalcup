-- Migração 0001: esquema inicial da base de dados "torneio" (D1).
--
-- Regras gerais:
-- - Datas e horas em texto ISO 8601 (UTC), geradas pelo Worker.
-- - Coluna `teste` (0/1) em todas as tabelas de dados: os dados de teste (src/data/exemplo.ts)
--   ficam marcados e nunca se misturam com os reais. Só se carregam e apagam na fase 'pre-sorteio'.
-- - `eventos`, `cervejas` e `sorteio` só aceitam acrescentar: desfazer é uma linha nova com
--   `anula_id` a apontar para a linha anulada. A base de dados recusa UPDATE e DELETE nessas
--   tabelas (exceto apagar linhas de teste).
-- - `auditoria` é imutável: recusa sempre UPDATE e DELETE.
-- - Dados pessoais: do jogador só o nome, o número, a posição, a foto e a autorização de imagem.
--   NUNCA CC, NIF nem telefone.


CREATE TABLE config (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);
INSERT INTO config (chave, valor) VALUES ('fase', 'pre-sorteio');

-- Emails sempre em minúsculas (o Worker compara em minúsculas).
CREATE TABLE permissoes (
  email TEXT PRIMARY KEY CHECK (email = lower(email) AND email LIKE '%_@_%'),
  perfil TEXT NOT NULL CHECK (perfil IN ('admin', 'mesa', 'bar'))
);

CREATE TABLE equipas (
  id INTEGER PRIMARY KEY,
  -- Chave externa estável (id dos dados de exemplo ou da importação do formulário).
  ref TEXT,
  nome TEXT NOT NULL CHECK (length(nome) BETWEEN 1 AND 60),
  sigla TEXT NOT NULL CHECK (length(sigla) BETWEEN 1 AND 3),
  -- #RRGGBB (a D1 não aceita padrões GLOB longos: verifica-se o comprimento e os caracteres).
  cor TEXT NOT NULL CHECK (length(cor) = 7 AND substr(cor, 1, 1) = '#' AND NOT substr(cor, 2) GLOB '*[^0-9A-Fa-f]*'),
  grupo TEXT CHECK (grupo IN ('A', 'B', 'C', 'D')),
  posicao_grupo INTEGER CHECK (posicao_grupo BETWEEN 1 AND 4),
  -- Só visível no admin.
  responsavel_nome TEXT CHECK (length(responsavel_nome) <= 80),
  teste INTEGER NOT NULL DEFAULT 0 CHECK (teste IN (0, 1)),
  UNIQUE (sigla, teste),
  UNIQUE (ref, teste)
);

CREATE TABLE jogadores (
  id INTEGER PRIMARY KEY,
  ref TEXT,
  equipa_id INTEGER NOT NULL REFERENCES equipas (id),
  nome TEXT NOT NULL CHECK (length(nome) BETWEEN 1 AND 80),
  numero INTEGER CHECK (numero BETWEEN 0 AND 99),
  posicao TEXT CHECK (posicao IN ('Guarda-redes', 'Fixo', 'Ala', 'Pivô')),
  foto TEXT,
  autoriza_imagem INTEGER NOT NULL DEFAULT 0 CHECK (autoriza_imagem IN (0, 1)),
  teste INTEGER NOT NULL DEFAULT 0 CHECK (teste IN (0, 1)),
  -- Sem autorização de imagem não há foto.
  CHECK (foto IS NULL OR autoriza_imagem = 1),
  UNIQUE (ref, teste)
);
CREATE INDEX jogadores_equipa ON jogadores (equipa_id);

CREATE TABLE jogos (
  id INTEGER PRIMARY KEY,
  ref TEXT,
  fase TEXT NOT NULL CHECK (fase IN ('grupos', 'quartos', 'meias', 'terceiro', 'final')),
  grupo TEXT CHECK (grupo IN ('A', 'B', 'C', 'D')),
  jornada INTEGER CHECK (jornada BETWEEN 1 AND 3),
  inicio TEXT NOT NULL,
  casa_id INTEGER REFERENCES equipas (id),
  fora_id INTEGER REFERENCES equipas (id),
  -- Lugar ainda por decidir na fase final (ex.: "1.º Grupo A", "Vencedor Q1").
  casa_origem TEXT,
  fora_origem TEXT,
  estado TEXT NOT NULL DEFAULT 'agendado'
    CHECK (estado IN ('agendado', 'a-decorrer', 'intervalo', 'terminado')),
  -- Estado do relógio em JSON (gerido pela mesa do jogo; fase 2).
  relogio TEXT,
  teste INTEGER NOT NULL DEFAULT 0 CHECK (teste IN (0, 1)),
  UNIQUE (ref, teste)
);
CREATE INDEX jogos_inicio ON jogos (inicio);

CREATE TABLE eventos (
  id INTEGER PRIMARY KEY,
  jogo_id INTEGER NOT NULL REFERENCES jogos (id),
  tipo TEXT NOT NULL CHECK (tipo IN (
    'golo', 'autogolo', 'golo-sem-marcador', 'amarelo', 'vermelho',
    'penalti-marcado', 'penalti-falhado', 'anulacao'
  )),
  equipa_id INTEGER REFERENCES equipas (id),
  jogador_id INTEGER REFERENCES jogadores (id),
  minuto INTEGER CHECK (minuto BETWEEN 0 AND 120),
  criado_em TEXT NOT NULL,
  criado_por TEXT NOT NULL,
  anula_id INTEGER REFERENCES eventos (id),
  teste INTEGER NOT NULL DEFAULT 0 CHECK (teste IN (0, 1)),
  CHECK ((tipo = 'anulacao') = (anula_id IS NOT NULL))
);
CREATE INDEX eventos_jogo ON eventos (jogo_id);

CREATE TABLE cervejas (
  id INTEGER PRIMARY KEY,
  equipa_id INTEGER NOT NULL REFERENCES equipas (id),
  -- Negativo só nas anulações e nas correções do administrador.
  quantidade INTEGER NOT NULL CHECK (quantidade BETWEEN -1000 AND 1000 AND quantidade <> 0),
  criado_em TEXT NOT NULL,
  criado_por TEXT NOT NULL,
  anula_id INTEGER REFERENCES cervejas (id),
  teste INTEGER NOT NULL DEFAULT 0 CHECK (teste IN (0, 1))
);
CREATE INDEX cervejas_equipa ON cervejas (equipa_id);

CREATE TABLE sorteio (
  id INTEGER PRIMARY KEY,
  equipa_id INTEGER NOT NULL REFERENCES equipas (id),
  grupo TEXT NOT NULL CHECK (grupo IN ('A', 'B', 'C', 'D')),
  posicao INTEGER NOT NULL CHECK (posicao BETWEEN 1 AND 4),
  criado_em TEXT NOT NULL,
  criado_por TEXT NOT NULL,
  anula_id INTEGER REFERENCES sorteio (id),
  teste INTEGER NOT NULL DEFAULT 0 CHECK (teste IN (0, 1))
);

CREATE TABLE auditoria (
  id INTEGER PRIMARY KEY,
  quando TEXT NOT NULL,
  email TEXT NOT NULL,
  acao TEXT NOT NULL,
  -- JSON (ou NULL).
  antes TEXT,
  depois TEXT
);
CREATE INDEX auditoria_quando ON auditoria (quando);

-- Pedidos de escrita já feitos: o mesmo Idempotency-Key, do mesmo email, no mesmo endereço,
-- devolve a resposta guardada em vez de escrever outra vez. `resposta` NULL = pedido em curso.
-- Expiram ao fim de 24 h (o Worker apaga os antigos).
CREATE TABLE idempotencia (
  chave TEXT PRIMARY KEY,
  resposta TEXT,
  criado_em INTEGER NOT NULL
);
CREATE INDEX idempotencia_criado ON idempotencia (criado_em);

-- ---- Só acrescentar -------------------------------------------------------------------------
CREATE TRIGGER eventos_sem_update BEFORE UPDATE ON eventos
BEGIN SELECT RAISE(ABORT, 'eventos: só acrescentar (desfazer = evento de anulação)'); END;
CREATE TRIGGER eventos_sem_delete BEFORE DELETE ON eventos WHEN OLD.teste = 0
BEGIN SELECT RAISE(ABORT, 'eventos: só acrescentar (desfazer = evento de anulação)'); END;

CREATE TRIGGER cervejas_sem_update BEFORE UPDATE ON cervejas
BEGIN SELECT RAISE(ABORT, 'cervejas: só acrescentar (desfazer = registo de anulação)'); END;
CREATE TRIGGER cervejas_sem_delete BEFORE DELETE ON cervejas WHEN OLD.teste = 0
BEGIN SELECT RAISE(ABORT, 'cervejas: só acrescentar (desfazer = registo de anulação)'); END;

CREATE TRIGGER sorteio_sem_update BEFORE UPDATE ON sorteio
BEGIN SELECT RAISE(ABORT, 'sorteio: só acrescentar (desfazer = registo de anulação)'); END;
CREATE TRIGGER sorteio_sem_delete BEFORE DELETE ON sorteio WHEN OLD.teste = 0
BEGIN SELECT RAISE(ABORT, 'sorteio: só acrescentar (desfazer = registo de anulação)'); END;

CREATE TRIGGER auditoria_sem_update BEFORE UPDATE ON auditoria
BEGIN SELECT RAISE(ABORT, 'auditoria: imutável'); END;
CREATE TRIGGER auditoria_sem_delete BEFORE DELETE ON auditoria
BEGIN SELECT RAISE(ABORT, 'auditoria: imutável'); END;

-- Linhas de teste só referem linhas de teste (e as reais só referem reais).
CREATE TRIGGER jogadores_teste_coerente BEFORE INSERT ON jogadores
WHEN (SELECT teste FROM equipas WHERE id = NEW.equipa_id) IS NOT NEW.teste
BEGIN SELECT RAISE(ABORT, 'jogadores: equipa de teste/real não coincide'); END;
CREATE TRIGGER eventos_teste_coerente BEFORE INSERT ON eventos
WHEN (SELECT teste FROM jogos WHERE id = NEW.jogo_id) IS NOT NEW.teste
BEGIN SELECT RAISE(ABORT, 'eventos: jogo de teste/real não coincide'); END;
CREATE TRIGGER cervejas_teste_coerente BEFORE INSERT ON cervejas
WHEN (SELECT teste FROM equipas WHERE id = NEW.equipa_id) IS NOT NEW.teste
BEGIN SELECT RAISE(ABORT, 'cervejas: equipa de teste/real não coincide'); END;
CREATE TRIGGER sorteio_teste_coerente BEFORE INSERT ON sorteio
WHEN (SELECT teste FROM equipas WHERE id = NEW.equipa_id) IS NOT NEW.teste
BEGIN SELECT RAISE(ABORT, 'sorteio: equipa de teste/real não coincide'); END;
