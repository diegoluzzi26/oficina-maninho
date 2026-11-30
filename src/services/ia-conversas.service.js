'use strict';
/**
 * Histórico das conversas com o consultor de IA (tabelas ia_conversas e
 * ia_mensagens, no schema da oficina logada — o search_path vem do
 * contexto da request). Cada admin só enxerga as próprias conversas:
 * toda consulta filtra por usuario_id, e conversa de outro usuário
 * responde 404, igual a uma que não existe.
 */
const db = require('../config/db');
const AppError = require('../utils/AppError');

const TAM_TITULO = 80;
const LIMITE_LISTA = 50;

function tituloDe(pergunta) {
  const t = pergunta.replace(/\s+/g, ' ').trim();
  return t.length > TAM_TITULO ? `${t.slice(0, TAM_TITULO - 1)}…` : t;
}

async function listar(usuarioId) {
  const { rows } = await db.query(
    `SELECT c.id, c.titulo, c.criado_em, c.atualizado_em,
            (SELECT count(*) FROM ia_mensagens m
              WHERE m.conversa_id = c.id AND m.role = 'user')::int AS qtd_perguntas
       FROM ia_conversas c
      WHERE c.usuario_id = $1
      ORDER BY c.atualizado_em DESC, c.id DESC
      LIMIT ${LIMITE_LISTA}`,
    [usuarioId],
  );
  return rows;
}

/** Garante que a conversa existe e é do usuário (404 se não). */
async function exigirDono(conversaId, usuarioId) {
  const { rows } = await db.query(
    'SELECT id FROM ia_conversas WHERE id = $1 AND usuario_id = $2',
    [conversaId, usuarioId],
  );
  if (!rows.length) throw new AppError('Conversa não encontrada', 404);
}

async function obter(conversaId, usuarioId) {
  const { rows } = await db.query(
    'SELECT id, titulo, criado_em, atualizado_em FROM ia_conversas WHERE id = $1 AND usuario_id = $2',
    [conversaId, usuarioId],
  );
  if (!rows.length) throw new AppError('Conversa não encontrada', 404);
  const msgs = await db.query(
    `SELECT role, content, propostas, consultas, criado_em
       FROM ia_mensagens WHERE conversa_id = $1
      ORDER BY criado_em, id`,
    [conversaId],
  );
  return { ...rows[0], mensagens: msgs.rows };
}

async function apagar(conversaId, usuarioId) {
  const { rowCount } = await db.query(
    'DELETE FROM ia_conversas WHERE id = $1 AND usuario_id = $2',
    [conversaId, usuarioId],
  );
  if (!rowCount) throw new AppError('Conversa não encontrada', 404);
}

/**
 * Grava a pergunta e a resposta. Sem conversaId, abre uma conversa nova
 * com o começo da pergunta como título. Devolve { id, titulo }.
 */
async function registrar({ conversaId, usuarioId, pergunta, resposta }) {
  return db.withTransaction(async (client) => {
    let conversa;
    if (conversaId) {
      const { rows } = await client.query(
        `UPDATE ia_conversas SET atualizado_em = now()
          WHERE id = $1 AND usuario_id = $2 RETURNING id, titulo`,
        [conversaId, usuarioId],
      );
      if (!rows.length) throw new AppError('Conversa não encontrada', 404);
      [conversa] = rows;
    } else {
      const { rows } = await client.query(
        'INSERT INTO ia_conversas (usuario_id, titulo) VALUES ($1, $2) RETURNING id, titulo',
        [usuarioId, tituloDe(pergunta)],
      );
      [conversa] = rows;
    }
    await client.query(
      "INSERT INTO ia_mensagens (conversa_id, role, content) VALUES ($1, 'user', $2)",
      [conversa.id, pergunta],
    );
    await client.query(
      `INSERT INTO ia_mensagens (conversa_id, role, content, propostas, consultas)
       VALUES ($1, 'assistant', $2, $3::jsonb, $4::jsonb)`,
      [conversa.id, resposta.resposta,
        JSON.stringify(resposta.propostas || []), JSON.stringify(resposta.consultas || [])],
    );
    return conversa;
  });
}

module.exports = { listar, obter, apagar, exigirDono, registrar, tituloDe };
