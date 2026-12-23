'use strict';
const db = require('../config/db');
const AppError = require('../utils/AppError');
const { chave: chaveNome } = require('../utils/semelhanca');
const {
  SECOES_REVISAO, SECOES_VISUAL, SITUACAO, linhasRevisao,
} = require('./checklist.template');

/**
 * Checklist da OS. Os novos usam a revisão geral (checklist.template.js);
 * os criados antes dela (modelo 'visual') continuam com os itens que tinham.
 * O que foi marcado como Trocar/Realizar pode ser lançado na própria OS.
 */

async function exigirOSEditavel(client, osId) {
  const { rows } = await client.query(
    'SELECT status FROM ordens_servico WHERE id = $1 FOR UPDATE', [osId]);
  if (!rows[0]) throw AppError.notFound('OS não encontrada');
  if (rows[0].status === 'paga') {
    throw new AppError('OS paga: checklist não pode ser criado/alterado', 422);
  }
}

async function garantirParaOS(osId, userId) {
  return db.withTransaction(async (client) => {
    await exigirOSEditavel(client, osId);

    const ja = await client.query('SELECT id FROM os_checklists WHERE os_id = $1', [osId]);
    if (ja.rows[0]) return ja.rows[0].id;

    const { rows } = await client.query(
      `INSERT INTO os_checklists (os_id, criado_por, modelo)
       VALUES ($1, $2, 'revisao') RETURNING id`,
      [osId, userId || null],
    );
    await client.query(
      `INSERT INTO os_checklist_itens (checklist_id, secao, ordem, nome, definicao)
       SELECT $1, l.secao, l.ordem, l.nome, l.definicao
         FROM jsonb_to_recordset($2::jsonb)
           AS l(secao text, ordem int, nome text, definicao jsonb)`,
      [rows[0].id, JSON.stringify(linhasRevisao())],
    );
    return rows[0].id;
  });
}

const opcoesDe = (it) => it.definicao?.opcoes || SITUACAO;

/** Formato da API: a definição vira campos soltos, prontos pra tela. */
function montarItem(it) {
  const { definicao, lancado_servico_id: servico, lancado_peca_id: peca, ...resto } = it;
  return {
    ...resto,
    numero: definicao?.numero ?? it.ordem,
    eixo: definicao?.eixo ?? null,
    opcoes: opcoesDe(it),
    campos: definicao?.campos || [],
    lancado: Boolean(servico || peca),
  };
}

const COLUNAS_ITEM = `id, secao, ordem, nome, estado, observacao, definicao, detalhes,
                      lancado_servico_id, lancado_peca_id`;

async function buscarPorOS(osId) {
  const c = await db.query('SELECT * FROM os_checklists WHERE os_id = $1', [osId]);
  if (!c.rows[0]) return null;
  const secoes = (c.rows[0].modelo === 'revisao' ? SECOES_REVISAO : SECOES_VISUAL)
    .map(({ chave, titulo }) => ({ chave, titulo }));
  const itens = await db.query(
    `SELECT ${COLUNAS_ITEM} FROM os_checklist_itens
      WHERE checklist_id = $1
      ORDER BY array_position($2::text[], secao), ordem`,
    [c.rows[0].id, secoes.map((s) => s.chave)]);
  return { ...c.rows[0], secoes, itens: itens.rows.map(montarItem) };
}

async function atualizarItem(osId, itemId, { estado, observacao, detalhes }) {
  return db.withTransaction(async (client) => {
    await exigirOSEditavel(client, osId);
    const { rows } = await client.query(
      `SELECT i.id, i.definicao FROM os_checklist_itens i
         JOIN os_checklists c ON c.id = i.checklist_id
        WHERE i.id = $1 AND c.os_id = $2`, [itemId, osId]);
    if (!rows[0]) throw AppError.notFound('Item do checklist não encontrado');

    if (estado && !opcoesDe(rows[0]).some((o) => o.valor === estado)) {
      throw new AppError('Resposta inválida para este item', 422);
    }
    const permitidos = rows[0].definicao?.campos || [];
    if (detalhes && Object.keys(detalhes).some((k) => !permitidos.includes(k))) {
      throw new AppError('Campo inválido para este item', 422);
    }

    const campos = []; const params = [];
    const por = (sql, valor) => { params.push(valor); campos.push(sql.replace('?', `$${params.length}`)); };
    if (estado !== undefined) por('estado = ?', estado);
    if (observacao !== undefined) por('observacao = ?', observacao);
    // Mescla: cada campo é salvo sozinho ao sair do input.
    if (detalhes !== undefined) por('detalhes = detalhes || ?::jsonb', JSON.stringify(detalhes));
    if (!campos.length) throw new AppError('Nada para atualizar', 422);

    params.push(itemId);
    const r = await client.query(
      `UPDATE os_checklist_itens SET ${campos.join(', ')}
        WHERE id = $${params.length} RETURNING ${COLUNAS_ITEM}`, params);
    await client.query('UPDATE os_checklists SET atualizado_em = now() WHERE os_id = $1', [osId]);
    return montarItem(r.rows[0]);
  });
}

/** Observação geral, técnico e códigos de falha. Só mexe no que veio. */
async function atualizarCabecalho(osId, dados) {
  return db.withTransaction(async (client) => {
    await exigirOSEditavel(client, osId);
    const campos = []; const params = [];
    for (const campo of ['observacao_geral', 'tecnico', 'dtcs']) {
      if (dados[campo] !== undefined) {
        params.push(dados[campo] || null);
        campos.push(`${campo} = $${params.length}`);
      }
    }
    if (!campos.length) throw new AppError('Nada para atualizar', 422);
    params.push(osId);
    const r = await client.query(
      `UPDATE os_checklists SET ${campos.join(', ')} WHERE os_id = $${params.length} RETURNING *`,
      params);
    if (!r.rowCount) throw AppError.notFound('Checklist não encontrado');
    return r.rows[0];
  });
}

/**
 * Lança na OS o que está marcado como Trocar (peça) ou Realizar (serviço) e
 * ainda não foi lançado. O preço vem do catálogo quando há item de mesmo
 * nome; senão entra zerado, pra completar na OS. De propósito NÃO cria item
 * no catálogo: encheria o cadastro de nomes genéricos com preço zero.
 */
async function lancarNaOS(osId) {
  return db.withTransaction(async (client) => {
    // O lock da OS também impede dois cliques de lançar em dobro.
    await exigirOSEditavel(client, osId);
    const { rows } = await client.query(
      `SELECT i.id, i.estado, i.definicao FROM os_checklist_itens i
         JOIN os_checklists c ON c.id = i.checklist_id
        WHERE c.os_id = $1 AND i.estado IS NOT NULL
          AND i.lancado_servico_id IS NULL AND i.lancado_peca_id IS NULL
        ORDER BY array_position($2::text[], i.secao), i.ordem`,
      [osId, SECOES_REVISAO.map((s) => s.chave)]);
    const pendentes = rows.filter((it) => it.definicao?.lancar
      && opcoesDe(it).some((o) => o.valor === it.estado && o.lancar));
    if (!pendentes.length) throw new AppError('Nenhum item novo para lançar na OS', 422);

    const porNome = async (tabela) => new Map(
      (await client.query(`SELECT id, nome, valor_padrao FROM ${tabela} WHERE ativo`)).rows
        .map((x) => [chaveNome(x.nome), x]));
    const catalogo = { peca: await porNome('pecas'), servico: await porNome('servicos') };

    let semPreco = 0;
    for (const it of pendentes) {
      const { tipo, nome } = it.definicao.lancar;
      const cat = catalogo[tipo].get(chaveNome(nome));
      const valor = Number(cat?.valor_padrao) || 0;
      if (!valor) semPreco += 1;
      const sql = tipo === 'peca'
        ? `INSERT INTO os_pecas (os_id, peca_id, descricao, quantidade, valor_unit, criado_em)
           VALUES ($1, $2, $3, 1, $4, clock_timestamp()) RETURNING id`
        : `INSERT INTO os_servicos (os_id, servico_id, nome_servico, quantidade, valor_unit, criado_em)
           VALUES ($1, $2, $3, 1, $4, clock_timestamp()) RETURNING id`;
      const novo = await client.query(sql, [osId, cat?.id || null, nome, valor]);
      await client.query(
        `UPDATE os_checklist_itens SET lancado_${tipo}_id = $1 WHERE id = $2`,
        [novo.rows[0].id, it.id]);
    }
    return { lancados: pendentes.length, sem_preco: semPreco };
  });
}

module.exports = {
  garantirParaOS, buscarPorOS, atualizarItem, atualizarCabecalho, lancarNaOS,
};
