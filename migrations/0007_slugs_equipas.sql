-- 20/12: slugs das 13 equipas reais (a partir do nome: minúsculas, sem acentos nem pontos, hífenes).
-- Endereços: https://aradafutsalcup.pt/equipas/<slug>
UPDATE equipas SET slug = CASE ref
  WHEN 'A1' THEN 'arada-atletico-clube'
  WHEN 'A2' THEN 'soccerbock'
  WHEN 'A3' THEN 'peixaria-cardoso'
  WHEN 'A4' THEN 'fc-ortiz-haircuts'
  WHEN 'A5' THEN 'ultimos-do-bar'
  WHEN 'B1' THEN 'desportivo-ressaca'
  WHEN 'B2' THEN 'nagana-fc'
  WHEN 'B3' THEN 'campo-grande-fc'
  WHEN 'B4' THEN 'gdc-guilhovai'
  WHEN 'C1' THEN 'legacy-fc'
  WHEN 'C2' THEN 'd-henrique'
  WHEN 'C3' THEN 'cansados-fc'
  WHEN 'C4' THEN 'squadra-tuga-by-just-club'
END
WHERE teste = 0 AND ref IN ('A1', 'A2', 'A3', 'A4', 'A5', 'B1', 'B2', 'B3', 'B4', 'C1', 'C2', 'C3', 'C4');
