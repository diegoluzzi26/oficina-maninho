-- =====================================================================
-- 057_categorias_servico.sql — Categoria do atendimento na OS
--
-- O dono quer saber o que mais traz carro pra oficina: mecânica, ar
-- condicionado, injeção, elétrica. A categoria fica na OS (não no
-- catálogo): na Maninho a mão de obra é um item único (044), então o
-- serviço do catálogo não diz por que o carro veio.
--
--   categorias_servico — lista editável por oficina (como categorias_despesa)
--   os_categorias      — N:N: uma OS pode ter mais de uma categoria
--
-- Semeia as 4 categorias padrão em todo schema de oficina que ainda não
-- tem nenhuma. Oficinas novas recebem as mesmas no provisionamento.
--
-- Reversível: bloco comentado no fim.
-- =====================================================================

DO $$
DECLARE s TEXT;
BEGIN
  FOR s IN SELECT nspname FROM pg_namespace WHERE nspname LIKE 'oficina\_%' ESCAPE '\'
  LOOP
    CONTINUE WHEN to_regclass(format('%I.ordens_servico', s)) IS NULL;

    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS %I.categorias_servico (
         id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         nome       TEXT        NOT NULL CHECK (length(trim(nome)) > 0),
         cor        TEXT        NOT NULL DEFAULT ''#64748b'',
         ordem      INTEGER     NOT NULL DEFAULT 0,
         ativo      BOOLEAN     NOT NULL DEFAULT TRUE,
         criado_em  TIMESTAMPTZ NOT NULL DEFAULT now()
       )', s);
    EXECUTE format(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_cat_servico_nome
         ON %I.categorias_servico (lower(nome)) WHERE ativo', s);

    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS %I.os_categorias (
         os_id        UUID NOT NULL REFERENCES %I.ordens_servico(id) ON DELETE CASCADE,
         categoria_id UUID NOT NULL REFERENCES %I.categorias_servico(id) ON DELETE CASCADE,
         PRIMARY KEY (os_id, categoria_id)
       )', s, s, s);
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS idx_os_categorias_cat ON %I.os_categorias (categoria_id)', s);

    EXECUTE format(
      'INSERT INTO %I.categorias_servico (nome, cor, ordem)
       SELECT v.nome, v.cor, v.ordem
         FROM (VALUES (''Mecânica'',        ''#2B3D8F'', 10),
                      (''Ar condicionado'', ''#0891b2'', 20),
                      (''Injeção'',         ''#D4A843'', 30),
                      (''Elétrica'',        ''#dc2626'', 40)) AS v(nome, cor, ordem)
        WHERE NOT EXISTS (SELECT 1 FROM %I.categorias_servico)', s, s);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- DOWN (rodar manualmente para reverter; apaga as categorias marcadas)
-- ---------------------------------------------------------------------
-- DO $$
-- DECLARE s TEXT;
-- BEGIN
--   FOR s IN SELECT nspname FROM pg_namespace WHERE nspname LIKE 'oficina\_%' ESCAPE '\'
--   LOOP
--     EXECUTE format('DROP TABLE IF EXISTS %I.os_categorias', s);
--     EXECUTE format('DROP TABLE IF EXISTS %I.categorias_servico', s);
--   END LOOP;
-- END $$;
-- DELETE FROM _migrations WHERE nome = '057_categorias_servico.sql';
