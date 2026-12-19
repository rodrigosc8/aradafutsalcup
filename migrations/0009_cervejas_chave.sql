-- Bar (Taça da Cerveja): cada registo pode ter uma chave gerada no telemóvel do bar, como os
-- acontecimentos da mesa (0005). Serve para desfazer um registo que ainda não teve resposta (sem rede)
-- e para não o contar duas vezes. Só acrescenta uma coluna e um índice: nada muda nos dados.
ALTER TABLE cervejas ADD COLUMN chave TEXT CHECK (chave IS NULL OR (length(chave) BETWEEN 16 AND 64));
CREATE UNIQUE INDEX cervejas_chave ON cervejas (chave) WHERE chave IS NOT NULL;
