-- Dados reais (19/12): 13 equipas em 3 grupos e os 22 jogos da fase de grupos.
-- O sorteio foi feito sem público. Horas em UTC: em dezembro, Lisboa está em UTC+0, por isso
-- 19:30 de Lisboa = 19:30Z. Todos no Pavilhão Gimnodesportivo de Arada (local por omissão).
-- Jornadas: em cada jornada cada equipa joga no máximo uma vez; no grupo A (5 equipas) há 5
-- jornadas e folga uma equipa em cada (A5, A4, A2, A3, A1). Os jogadores NÃO estão aqui
-- (o repositório é público): entram por scripts/jogadores.py, a partir de um ficheiro local.
-- As eliminatórias ficam por definir (formato a confirmar pela comissão).
INSERT INTO equipas (ref, nome, sigla, cor, grupo, posicao_grupo) VALUES
  ('A1', 'Arada Atlético Clube', 'AAC', '#1F5FAD', 'A', 1),
  ('A2', 'SoccerBock', 'SBK', '#F2C230', 'A', 2),
  ('A3', 'Peixaria Cardoso', 'PXC', '#1C1C1C', 'A', 3),
  ('A4', 'FC Ortiz Haircuts', 'ORT', '#5C5C5C', 'A', 4),
  ('A5', 'Últimos do Bar', 'UDB', '#B58A2A', 'A', 5),
  ('B1', 'Desportivo Ressaca', 'DRS', '#F4F4F4', 'B', 1),
  ('B2', 'Nagana FC', 'NAG', '#2F80ED', 'B', 2),
  ('B3', 'Campo Grande FC', 'CGF', '#0D2F6E', 'B', 3),
  ('B4', 'G.D.C. Guilhovai', 'GDC', '#2B2B2B', 'B', 4),
  ('C1', 'Legacy FC', 'LEG', '#111111', 'C', 1),
  ('C2', 'D. Henrique', 'DHE', '#FFFFFF', 'C', 2),
  ('C3', 'Cansados FC', 'CAN', '#2E8B57', 'C', 3),
  ('C4', 'Squadra Tuga by Just Club', 'SQT', '#C8102E', 'C', 4);

INSERT INTO jogos (ref, fase, grupo, jornada, inicio, casa_id, fora_id) VALUES
  ('G01', 'grupos', 'A', 1, '2026-12-21T19:30:00Z', (SELECT id FROM equipas WHERE ref = 'A1' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'A2' AND teste = 0)),
  ('G02', 'grupos', 'B', 1, '2026-12-21T20:30:00Z', (SELECT id FROM equipas WHERE ref = 'B1' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'B2' AND teste = 0)),
  ('G03', 'grupos', 'A', 1, '2026-12-21T21:30:00Z', (SELECT id FROM equipas WHERE ref = 'A3' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'A4' AND teste = 0)),
  ('G04', 'grupos', 'C', 1, '2026-12-21T22:30:00Z', (SELECT id FROM equipas WHERE ref = 'C1' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'C2' AND teste = 0)),
  ('G05', 'grupos', 'A', 2, '2026-12-22T19:30:00Z', (SELECT id FROM equipas WHERE ref = 'A1' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'A3' AND teste = 0)),
  ('G06', 'grupos', 'B', 2, '2026-12-22T20:30:00Z', (SELECT id FROM equipas WHERE ref = 'B1' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'B3' AND teste = 0)),
  ('G07', 'grupos', 'A', 2, '2026-12-22T21:30:00Z', (SELECT id FROM equipas WHERE ref = 'A2' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'A5' AND teste = 0)),
  ('G08', 'grupos', 'C', 1, '2026-12-22T22:30:00Z', (SELECT id FROM equipas WHERE ref = 'C3' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'C4' AND teste = 0)),
  ('G09', 'grupos', 'A', 3, '2026-12-23T19:30:00Z', (SELECT id FROM equipas WHERE ref = 'A1' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'A4' AND teste = 0)),
  ('G10', 'grupos', 'B', 3, '2026-12-23T20:30:00Z', (SELECT id FROM equipas WHERE ref = 'B1' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'B4' AND teste = 0)),
  ('G11', 'grupos', 'A', 3, '2026-12-23T21:30:00Z', (SELECT id FROM equipas WHERE ref = 'A3' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'A5' AND teste = 0)),
  ('G12', 'grupos', 'B', 3, '2026-12-23T22:30:00Z', (SELECT id FROM equipas WHERE ref = 'B2' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'B3' AND teste = 0)),
  ('G13', 'grupos', 'C', 2, '2026-12-23T23:30:00Z', (SELECT id FROM equipas WHERE ref = 'C1' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'C3' AND teste = 0)),
  ('G14', 'grupos', 'A', 4, '2026-12-26T09:00:00Z', (SELECT id FROM equipas WHERE ref = 'A1' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'A5' AND teste = 0)),
  ('G15', 'grupos', 'B', 2, '2026-12-26T10:00:00Z', (SELECT id FROM equipas WHERE ref = 'B2' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'B4' AND teste = 0)),
  ('G16', 'grupos', 'C', 3, '2026-12-26T11:00:00Z', (SELECT id FROM equipas WHERE ref = 'C1' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'C4' AND teste = 0)),
  ('G17', 'grupos', 'A', 5, '2026-12-26T12:00:00Z', (SELECT id FROM equipas WHERE ref = 'A2' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'A3' AND teste = 0)),
  ('G18', 'grupos', 'C', 3, '2026-12-26T13:00:00Z', (SELECT id FROM equipas WHERE ref = 'C2' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'C3' AND teste = 0)),
  ('G19', 'grupos', 'B', 1, '2026-12-26T14:15:00Z', (SELECT id FROM equipas WHERE ref = 'B3' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'B4' AND teste = 0)),
  ('G20', 'grupos', 'A', 4, '2026-12-26T15:30:00Z', (SELECT id FROM equipas WHERE ref = 'A2' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'A4' AND teste = 0)),
  ('G21', 'grupos', 'C', 2, '2026-12-26T16:45:00Z', (SELECT id FROM equipas WHERE ref = 'C2' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'C4' AND teste = 0)),
  ('G22', 'grupos', 'A', 5, '2026-12-26T18:00:00Z', (SELECT id FROM equipas WHERE ref = 'A4' AND teste = 0), (SELECT id FROM equipas WHERE ref = 'A5' AND teste = 0));
