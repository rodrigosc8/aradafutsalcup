-- MVP do jogo (26/12): um jogador por jogo, definido pela mesa ou pelo admin depois de o jogo terminar.
-- - mvp_id: o jogador (tem de estar na ficha de uma das duas equipas; o Worker verifica);
-- - mvp_por / mvp_em: quem o definiu e quando (o histórico fica também na auditoria).
-- No site público só sai nas eliminatórias: o filtro está na leitura pública (worker/torneio.ts).
-- Só acrescenta colunas opcionais (NULL): nada muda nos dados que já existem.
ALTER TABLE jogos ADD COLUMN mvp_id INTEGER REFERENCES jogadores (id);
ALTER TABLE jogos ADD COLUMN mvp_por TEXT;
ALTER TABLE jogos ADD COLUMN mvp_em TEXT;
