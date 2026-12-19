-- Nomes curtos dos jogadores (primeiro nome + último apelido, ex.: "César Magina"): o que aparece no
-- site público, na mesa e no bar. O nome completo fica só no admin. Vazio (NULL) = calculado pelo
-- Worker com as mesmas regras (worker/nomes.ts). Os valores reais entram por um script revisto
-- (privado/), nunca no git: esta migração só acrescenta a coluna.
ALTER TABLE jogadores ADD COLUMN nome_curto TEXT CHECK (nome_curto IS NULL OR length(trim(nome_curto)) BETWEEN 1 AND 40);
