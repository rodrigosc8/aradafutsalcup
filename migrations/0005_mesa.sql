-- Mesa do jogo (20/12): cada acontecimento pode ter uma chave gerada no telemóvel da mesa.
-- Serve para desfazer um registo que ainda não saiu (sem rede) e para não o gravar duas vezes.
-- Só acrescenta (coluna opcional e índice); as linhas que já existem ficam iguais.
ALTER TABLE eventos ADD COLUMN chave TEXT CHECK (chave IS NULL OR (length(chave) BETWEEN 16 AND 64));
CREATE UNIQUE INDEX eventos_chave ON eventos (chave) WHERE chave IS NOT NULL;
