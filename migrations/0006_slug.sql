-- 20/12: página de cada equipa em /equipas/<slug>. O slug fica guardado (não muda se o nome levar
-- um ajuste) e é único entre as equipas reais (e, à parte, entre as de teste).
-- Só letras minúsculas, números e hífenes, sem hífen no início nem no fim.
ALTER TABLE equipas ADD COLUMN slug TEXT CHECK (
  slug IS NULL OR (
    length(slug) BETWEEN 1 AND 60
    AND NOT slug GLOB '*[^a-z0-9-]*'
    AND substr(slug, 1, 1) <> '-'
    AND substr(slug, -1, 1) <> '-'
    AND instr(slug, '--') = 0
  )
);
CREATE UNIQUE INDEX equipas_slug ON equipas (slug, teste);
