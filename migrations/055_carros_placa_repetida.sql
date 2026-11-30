-- =====================================================================
-- 055_carros_placa_repetida.sql — Mesma placa em mais de um cliente
--
-- Carro vendido troca de dono: a oficina precisa cadastrar a mesma placa
-- (e o mesmo chassi) no cliente novo, mantendo o histórico antigo no
-- cliente anterior. As restrições UNIQUE(placa) e UNIQUE(chassi) vindas da
-- 001 impediam isso ("Já existe um carro cadastrado com esta placa").
--
-- Remove as duas restrições em todos os schemas de oficina. A busca por
-- placa continua usando idx_carros_placa (não é único, fica como está).
--
-- Reversível: bloco comentado no fim (só volta se não houver repetidas).
-- =====================================================================

DO $$
DECLARE s TEXT;
BEGIN
  FOR s IN SELECT nspname FROM pg_namespace WHERE nspname LIKE 'oficina\_%' ESCAPE '\'
  LOOP
    CONTINUE WHEN to_regclass(format('%I.carros', s)) IS NULL;
    EXECUTE format('ALTER TABLE %I.carros DROP CONSTRAINT IF EXISTS carros_placa_key', s);
    EXECUTE format('ALTER TABLE %I.carros DROP CONSTRAINT IF EXISTS carros_chassi_key', s);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- DOWN (rodar manualmente para reverter; falha se já houver repetidas)
-- ---------------------------------------------------------------------
-- DO $$
-- DECLARE s TEXT;
-- BEGIN
--   FOR s IN SELECT nspname FROM pg_namespace WHERE nspname LIKE 'oficina\_%' ESCAPE '\'
--   LOOP
--     CONTINUE WHEN to_regclass(format('%I.carros', s)) IS NULL;
--     EXECUTE format('ALTER TABLE %I.carros ADD CONSTRAINT carros_placa_key UNIQUE (placa)', s);
--     EXECUTE format('ALTER TABLE %I.carros ADD CONSTRAINT carros_chassi_key UNIQUE (chassi)', s);
--   END LOOP;
-- END $$;
-- DELETE FROM _migrations WHERE nome = '055_carros_placa_repetida.sql';
