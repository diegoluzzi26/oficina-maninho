-- =====================================================================
-- 056_ia_conversas.sql — Histórico das conversas com o consultor de IA
--
-- Até aqui a conversa do Assistente vivia só na tela e sumia ao recarregar.
-- Agora cada pergunta e cada resposta ficam gravadas no schema da oficina,
-- por usuário (cada admin vê só as próprias conversas).
--
--   ia_conversas  — uma linha por conversa (título = começo da 1ª pergunta)
--   ia_mensagens  — perguntas e respostas, em ordem; a resposta guarda as
--                   propostas (WhatsApp/follow-up) e as consultas feitas,
--                   para a tela mostrar igual ao que foi visto na hora.
--
-- Roda em todo schema oficina_*; oficinas novas herdam pelo clone da
-- oficina_maninho (por isso PK UUID: o clone_schema não copia sequences).
-- A ordem das mensagens é o criado_em com clock_timestamp(), que avança
-- dentro da mesma transação (pergunta e resposta são gravadas juntas).
-- Apagar a conversa apaga as mensagens (CASCADE).
--
-- Reversível: bloco comentado no fim.
-- =====================================================================

DO $$
DECLARE s TEXT;
BEGIN
  FOR s IN SELECT nspname FROM pg_namespace WHERE nspname LIKE 'oficina\_%' ESCAPE '\'
  LOOP
    CONTINUE WHEN to_regclass(format('%I.clientes', s)) IS NULL;

    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS %I.ia_conversas (
         id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         usuario_id    UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
         titulo        TEXT NOT NULL,
         criado_em     TIMESTAMPTZ NOT NULL DEFAULT now(),
         atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
       )', s);
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS idx_ia_conversas_usuario
         ON %I.ia_conversas (usuario_id, atualizado_em DESC)', s);

    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS %1$I.ia_mensagens (
         id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         conversa_id UUID NOT NULL REFERENCES %1$I.ia_conversas(id) ON DELETE CASCADE,
         role        TEXT NOT NULL CHECK (role IN (''user'', ''assistant'')),
         content     TEXT NOT NULL,
         propostas   JSONB NOT NULL DEFAULT ''[]'',
         consultas   JSONB NOT NULL DEFAULT ''[]'',
         criado_em   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
       )', s);
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS idx_ia_mensagens_conversa
         ON %I.ia_mensagens (conversa_id, criado_em)', s);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- DOWN (rodar manualmente para reverter)
-- ---------------------------------------------------------------------
-- DO $$
-- DECLARE s TEXT;
-- BEGIN
--   FOR s IN SELECT nspname FROM pg_namespace WHERE nspname LIKE 'oficina\_%' ESCAPE '\'
--   LOOP
--     EXECUTE format('DROP TABLE IF EXISTS %I.ia_mensagens', s);
--     EXECUTE format('DROP TABLE IF EXISTS %I.ia_conversas', s);
--   END LOOP;
-- END $$;
-- DELETE FROM _migrations WHERE nome = '056_ia_conversas.sql';
