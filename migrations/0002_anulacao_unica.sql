-- Cada registo só se anula uma vez (eventos e cervejas). Uma anulação não se anula: volta-se a
-- registar o acontecimento. Garante isto na base de dados, mesmo com dois pedidos em simultâneo.
CREATE UNIQUE INDEX eventos_anula_unico ON eventos (anula_id) WHERE anula_id IS NOT NULL;
CREATE UNIQUE INDEX cervejas_anula_unico ON cervejas (anula_id) WHERE anula_id IS NOT NULL;
