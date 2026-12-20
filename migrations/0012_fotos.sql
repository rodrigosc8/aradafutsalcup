-- Fotos dos jogadores: a coluna jogadores.foto já existe (0001), com a regra "sem autorização de
-- imagem não há foto". Guarda só o identificador da foto (32 algarismos hexadecimais, tirados do
-- conteúdo), nunca um nome: os ficheiros estão no R2 privado e o Worker serve-os em /media/.
-- Esta migração só acrescenta garantias; não muda nem apaga dados (a coluna está toda a NULL):
-- - o formato do identificador (ao inserir e ao mudar a foto);
-- - a mesma foto não pode ficar em dois jogadores.
-- As fotos entram depois, por um script revisto (privado/), nunca no git.
CREATE UNIQUE INDEX jogadores_foto ON jogadores (foto) WHERE foto IS NOT NULL;

CREATE TRIGGER jogadores_foto_formato_novo BEFORE INSERT ON jogadores
WHEN NEW.foto IS NOT NULL AND (length(NEW.foto) <> 32 OR NEW.foto GLOB '*[^0-9a-f]*')
BEGIN SELECT RAISE(ABORT, 'jogadores: identificador de foto inválido'); END;

CREATE TRIGGER jogadores_foto_formato BEFORE UPDATE OF foto ON jogadores
WHEN NEW.foto IS NOT NULL AND (length(NEW.foto) <> 32 OR NEW.foto GLOB '*[^0-9a-f]*')
BEGIN SELECT RAISE(ABORT, 'jogadores: identificador de foto inválido'); END;
