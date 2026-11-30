-- =====================================================================
-- 058_os_pecas_custo.sql — Custo da peça na OS
--
-- os_pecas só guardava o preço de VENDA (valor_unit). Sem o custo de
-- compra não dá para saber quanto cada serviço deixa de lucro: as compras
-- ficam em Despesas ("Peças e materiais") sem ligação com a OS.
--
-- custo_unit é o quanto a oficina pagou por UMA unidade da peça. É
-- opcional (NULL = não informado): as OS antigas ficam sem custo e o
-- lucro só é calculado onde ele foi preenchido. Uso interno — não vai
-- para orçamento, impressão nem WhatsApp do cliente.
--
-- 058 (e não 056/057) porque esses números já estão em uso em branches
-- abertas (histórico do consultor de IA e categorias de serviço).
--
-- Reversível: bloco comentado no fim.
-- =====================================================================

DO $$
DECLARE s TEXT;
BEGIN
  FOR s IN SELECT nspname FROM pg_namespace WHERE nspname LIKE 'oficina\_%' ESCAPE '\'
  LOOP
    CONTINUE WHEN to_regclass(format('%I.os_pecas', s)) IS NULL;
    EXECUTE format(
      'ALTER TABLE %I.os_pecas
         ADD COLUMN IF NOT EXISTS custo_unit NUMERIC(10,2)
         CONSTRAINT chk_os_pecas_custo_unit CHECK (custo_unit IS NULL OR custo_unit >= 0)', s);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- DOWN (rodar manualmente para reverter; apaga os custos já lançados)
-- ---------------------------------------------------------------------
-- DO $$
-- DECLARE s TEXT;
-- BEGIN
--   FOR s IN SELECT nspname FROM pg_namespace WHERE nspname LIKE 'oficina\_%' ESCAPE '\'
--   LOOP
--     CONTINUE WHEN to_regclass(format('%I.os_pecas', s)) IS NULL;
--     EXECUTE format('ALTER TABLE %I.os_pecas DROP COLUMN IF EXISTS custo_unit', s);
--   END LOOP;
-- END $$;
-- DELETE FROM _migrations WHERE nome = '058_os_pecas_custo.sql';
