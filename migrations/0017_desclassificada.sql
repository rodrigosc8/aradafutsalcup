-- 26/12: equipa desclassificada pela organização (reversível: volta a 0). Os jogos dos grupos dela
-- ficam anulados sem mudar nenhuma linha: a leitura pública deixa-os de fora (worker/torneio.ts).
ALTER TABLE equipas ADD COLUMN desclassificada INTEGER NOT NULL DEFAULT 0 CHECK (desclassificada IN (0, 1));
