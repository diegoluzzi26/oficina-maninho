'use strict';
const db = require('../config/db');
const AppError = require('../utils/AppError');

/**
 * Categorias de atendimento (Mecânica, Ar condicionado, Injeção, Elétrica…).
 * Ficam na OS (os_categorias), não no catálogo: servem pra saber o que mais
 * traz carro pra oficina. Cada oficina edita as suas (schema da oficina,
 * search_path setado pelo middleware).
 */

async function listar({ incluir_inativas } = {}) {
  const where = incluir_inativas ? '' : 'WHERE ativo = TRUE';
  const { rows } = await db.query(
    `SELECT * FROM categorias_servico ${where} ORDER BY ordem, nome`,
  );
  return rows;
}

async function buscarPorId(id) {
  const { rows } = await db.query('SELECT * FROM categorias_servico WHERE id = $1', [id]);
  if (!rows[0]) throw AppError.notFound('Categoria não encontrada');
  return rows[0];
}

function conflito(err) {
  if (err.code === '23505') throw new AppError('Já existe uma categoria com esse nome', 409);
  throw err;
}

async function criar(d) {
  const { rows } = await db.query(
    `INSERT INTO categorias_servico (nome, cor, ordem)
     VALUES ($1, COALESCE($2, '#64748b'),
       (SELECT COALESCE(MAX(ordem), 0) + 10 FROM categorias_servico))
     RETURNING *`,
    [d.nome.trim(), d.cor ?? null],
  ).catch(conflito);
  return rows[0];
}

async function atualizar(id, d) {
  const campos = []; const params = [];
  for (const k of ['nome', 'cor', 'ordem', 'ativo']) {
    if (d[k] === undefined) continue;
    params.push(k === 'nome' ? d[k].trim() : d[k]); campos.push(`${k} = $${params.length}`);
  }
  if (!campos.length) return buscarPorId(id);
  params.push(id);
  const { rows } = await db.query(
    `UPDATE categorias_servico SET ${campos.join(', ')} WHERE id = $${params.length} RETURNING *`,
    params,
  ).catch(conflito);
  if (!rows[0]) throw AppError.notFound('Categoria não encontrada');
  return rows[0];
}

/** Desativa: OS antigas continuam marcadas e contando no relatório do período. */
async function desativar(id) {
  return atualizar(id, { ativo: false });
}

/**
 * Troca as categorias de uma OS pelo conjunto informado. Recebe o client
 * quando roda dentro da transação de criação da OS.
 */
async function definirDaOS(osId, categoriaIds, client = null) {
  const q = client || db;
  const ids = [...new Set(categoriaIds || [])];
  if (ids.length) {
    const { rows } = await q.query(
      'SELECT id FROM categorias_servico WHERE id = ANY($1::uuid[])', [ids],
    );
    if (rows.length !== ids.length) throw new AppError('Categoria inválida', 422);
  }
  await q.query('DELETE FROM os_categorias WHERE os_id = $1', [osId]);
  if (ids.length) {
    await q.query(
      `INSERT INTO os_categorias (os_id, categoria_id)
       SELECT $1, unnest($2::uuid[])`, [osId, ids],
    );
  }
}

module.exports = { listar, buscarPorId, criar, atualizar, desativar, definirDaOS };
