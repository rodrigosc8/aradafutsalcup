-- Só índices (nenhum dado muda), para as consultas lerem menos linhas na D1:
-- acontecimentos e fichas de um jogador, fichas de uma equipa, jogos por estado e hora.
-- (Já existiam: eventos por jogo e por anulação, fichas por jogo e equipa, cervejas por equipa,
-- jogos por início, jogadores por equipa.)
CREATE INDEX IF NOT EXISTS eventos_jogador ON eventos (jogador_id) WHERE jogador_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS fichas_jogador ON fichas (jogador_id);
CREATE INDEX IF NOT EXISTS fichas_equipa ON fichas (equipa_id, jogo_id);
CREATE INDEX IF NOT EXISTS jogos_estado ON jogos (estado, inicio);
