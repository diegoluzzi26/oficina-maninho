-- =====================================================================
-- 059_checklist_revisao.sql — Checklist de revisão geral da OS
--
-- O checklist de 27 itens (OK / Atenção / Problema) dá lugar ao de revisão
-- geral, organizado pela posição do carro (no chão, meia altura, elevado),
-- com respostas próprias por item (Verificado / Trocar / Não aplica…).
--
-- Checklists já criados NÃO mudam: ficam com modelo 'visual' e os itens
-- que tinham. Só os novos nascem com modelo 'revisao'.
--
--   os_checklists       modelo, tecnico, dtcs (códigos do scanner)
--   os_checklist_itens  secao/estado deixam de ser enum (viram texto,
--                       validado no service);
--                       definicao = foto do item no momento da criação
--                       (respostas, campos e o que lança na OS);
--                       detalhes  = km, tempo, dot, tipo de câmbio;
--                       lancado_* = linha da OS criada a partir do item.
--                       Apagou a linha na OS, o item volta a ficar pendente.
--
-- Reversível: bloco comentado no fim.
-- =====================================================================

DO $$
DECLARE s TEXT;
BEGIN
  FOR s IN SELECT nspname FROM pg_namespace WHERE nspname LIKE 'oficina\_%' ESCAPE '\'
  LOOP
    CONTINUE WHEN to_regclass(format('%I.os_checklists', s)) IS NULL;
    EXECUTE format(
      'ALTER TABLE %I.os_checklists
         ADD COLUMN modelo  TEXT NOT NULL DEFAULT ''visual''
           CONSTRAINT chk_os_checklists_modelo CHECK (modelo IN (''visual'', ''revisao'')),
         ADD COLUMN tecnico TEXT,
         ADD COLUMN dtcs    TEXT', s);
    EXECUTE format(
      'ALTER TABLE %1$I.os_checklist_itens
         ALTER COLUMN secao  TYPE TEXT USING secao::text,
         ALTER COLUMN estado TYPE TEXT USING estado::text,
         ADD COLUMN definicao JSONB,
         ADD COLUMN detalhes  JSONB NOT NULL DEFAULT ''{}''::jsonb,
         ADD COLUMN lancado_servico_id UUID REFERENCES %1$I.os_servicos(id) ON DELETE SET NULL,
         ADD COLUMN lancado_peca_id    UUID REFERENCES %1$I.os_pecas(id)    ON DELETE SET NULL', s);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- DOWN (rodar manualmente para reverter; APAGA os checklists de revisão
-- geral já preenchidos — os antigos e as linhas da OS ficam intactos)
-- ---------------------------------------------------------------------
-- DO $$
-- DECLARE s TEXT;
-- BEGIN
--   FOR s IN SELECT nspname FROM pg_namespace WHERE nspname LIKE 'oficina\_%' ESCAPE '\'
--   LOOP
--     CONTINUE WHEN to_regclass(format('%I.os_checklists', s)) IS NULL;
--     EXECUTE format('DELETE FROM %I.os_checklists WHERE modelo = ''revisao''', s);
--     EXECUTE format(
--       'ALTER TABLE %I.os_checklist_itens
--          DROP COLUMN lancado_peca_id, DROP COLUMN lancado_servico_id,
--          DROP COLUMN detalhes, DROP COLUMN definicao,
--          ALTER COLUMN secao  TYPE public.checklist_secao  USING secao::public.checklist_secao,
--          ALTER COLUMN estado TYPE public.checklist_estado USING estado::public.checklist_estado', s);
--     EXECUTE format(
--       'ALTER TABLE %I.os_checklists
--          DROP COLUMN dtcs, DROP COLUMN tecnico, DROP COLUMN modelo', s);
--   END LOOP;
-- END $$;
-- DELETE FROM _migrations WHERE nome = '059_checklist_revisao.sql';
