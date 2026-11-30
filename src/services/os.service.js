'use strict';
const db = require('../config/db');
const AppError = require('../utils/AppError');
const regrasEtapa = require('./etapa-regras.service');
const categorias = require('./categorias-servico.service');
const { chave: chaveNome } = require('../utils/semelhanca');

/**
 * Se o item veio como `servico_id`, apenas retorna esse id.
 * Se veio só `nome_servico`, procura no catálogo (case-insensitive):
 *   - Encontrou → reusa o id.
 *   - Não encontrou → cria com o valor_unit como valor_padrao.
 *
 * Ideia: o usuário nunca precisa "cadastrar antes de usar" — bate o
 * nome e o catálogo cresce sozinho conforme a oficina atende.
 *
 * Exceção: nome com "mão de obra" ("Mão de obra troca de óleo") aponta pro
 * serviço único "Mão de Obra" do catálogo, se ele existir, em vez de criar
 * um serviço novo pra cada variação. O texto lançado na OS fica como foi
 * digitado.
 */
const MAO_DE_OBRA = /m(a|ã)o\s*-?\s*de\s*-?\s*obra/i;

async function garantirServicoNoCatalogo(client, item) {
  if (item.servico_id) return item.servico_id;

  const nome = (item.nome_servico || '').trim();
  if (!nome) return null;

  if (MAO_DE_OBRA.test(nome)) {
    const mo = await client.query(
      "SELECT id FROM servicos WHERE lower(btrim(nome)) IN ('mão de obra', 'mao de obra') AND ativo LIMIT 1");
    if (mo.rows[0]) return mo.rows[0].id;
  }

  const existe = await client.query(
    'SELECT id FROM servicos WHERE lower(nome) = lower($1) AND ativo',
    [nome],
  );
  if (existe.rows[0]) return existe.rows[0].id;

  const criado = await client.query(
    `INSERT INTO servicos (nome, valor_padrao)
     VALUES ($1, $2) RETURNING id`,
    [nome, Number(item.valor_unit) || 0],
  );
  return criado.rows[0].id;
}

/**
 * Mesmo padrão pra peças. Como o backend antigo só tinha `descricao`
 * texto livre nas OS, aqui é onde o catálogo de peças ganha vida.
 * Reaproveita a peça com o mesmo nome normalizado (acento, caixa, plural,
 * "de/do"): "Lâmpadas" cai na "Lampada" já cadastrada em vez de virar
 * outra peça sem NCM.
 */
/** Custo da peça é opcional: vazio/ausente vira NULL ("não informado"), não 0. */
function custoOuNulo(v) {
  if (v === undefined || v === null || v === '') return null;
  return Number(v);
}

async function garantirPecaNoCatalogo(client, item) {
  if (item.peca_id) return item.peca_id;

  const nome = (item.descricao || '').trim();
  if (!nome) return null;

  const alvo = chaveNome(nome);
  const ativas = await client.query('SELECT id, nome FROM pecas WHERE ativo');
  const mesma = ativas.rows.find((p) => chaveNome(p.nome) === alvo);
  if (mesma) return mesma.id;

  const criado = await client.query(
    `INSERT INTO pecas (nome, valor_padrao)
     VALUES ($1, $2) RETURNING id`,
    [nome, Number(item.valor_unit) || 0],
  );
  return criado.rows[0].id;
}

const SELECT_OS = `
  SELECT o.*,
         c.nome AS cliente_nome, c.telefone AS cliente_telefone, c.numero_cliente,
         ca.placa, ca.marca, ca.modelo, ca.ano, ca.cor, ca.cambio,
         u.nome AS criado_por_nome,
         e.nome AS etapa_nome, e.cor AS etapa_cor, e.ordem AS etapa_ordem,
         e.status_ao_entrar AS etapa_status,
         -- Checklist incompleto: nenhuma inspeção finalizada nesta OS.
         NOT EXISTS (
           SELECT 1 FROM os_checklists cl
            WHERE cl.os_id = o.id AND cl.finalizado_em IS NOT NULL
         ) AS checklist_incompleto,
         (SELECT a.id FROM os_anexos a
           WHERE a.os_id = o.id AND a.mime LIKE 'image/%'
           ORDER BY a.criado_em ASC LIMIT 1) AS foto_id,
         COALESCE((SELECT json_agg(json_build_object('id', cs.id, 'nome', cs.nome, 'cor', cs.cor)
                                   ORDER BY cs.ordem, cs.nome)
                     FROM os_categorias oc
                     JOIN categorias_servico cs ON cs.id = oc.categoria_id
                    WHERE oc.os_id = o.id), '[]'::json) AS categorias
    FROM ordens_servico o
    JOIN clientes c ON c.id = o.cliente_id
    JOIN carros  ca ON ca.id = o.carro_id
    LEFT JOIN users u ON u.id = o.criado_por
    LEFT JOIN etapas_kanban e ON e.id = o.etapa_id
`;

async function comItens(client, os) {
  const q = client || db;
  const [servicos, pecas, pagamentos] = await Promise.all([
    q.query('SELECT * FROM os_servicos WHERE os_id = $1 ORDER BY criado_em', [os.id]),
    q.query('SELECT * FROM os_pecas    WHERE os_id = $1 ORDER BY criado_em', [os.id]),
    q.query('SELECT id, forma, valor FROM os_pagamentos WHERE os_id = $1 ORDER BY criado_em', [os.id]),
  ]);
  return {
    ...os,
    servicos: servicos.rows,
    pecas: pecas.rows,
    pagamentos: pagamentos.rows.map((p) => ({ ...p, valor: Number(p.valor) })),
  };
}

async function buscarPorId(id) {
  const { rows } = await db.query(`${SELECT_OS} WHERE o.id = $1`, [id]);
  if (!rows[0]) throw AppError.notFound('Ordem de serviço não encontrada');
  return comItens(null, rows[0]);
}

async function listar({ pagina, por_pagina, status, cliente_id, busca, ano, mes,
                         marca, forma_pagamento }) {
  const where = [];
  const params = [];

  if (status)     { params.push(status);     where.push(`o.status = $${params.length}`); }
  if (cliente_id) { params.push(cliente_id); where.push(`o.cliente_id = $${params.length}`); }
  if (marca)      { params.push(marca);      where.push(`lower(ca.marca) = lower($${params.length})`); }
  if (forma_pagamento) {
    params.push(forma_pagamento);
    where.push(`o.forma_pagamento = $${params.length}`);
  }
  if (ano && mes) {
    // Regra especial: quando o filtro é o MÊS ATUAL, traz também OSs
    // antigas ainda em aberto (aberta/em_andamento) — elas ficam
    // pendentes na tela até fecharem. Meses históricos ficam com
    // corte estrito por aberta_em.
    const hoje = new Date();
    const eMesAtual = Number(ano) === hoje.getFullYear()
      && Number(mes) === hoje.getMonth() + 1;
    if (eMesAtual) {
      params.push(ano, mes);
      where.push(`(
        (date_part('year', o.aberta_em) = $${params.length - 1}
         AND date_part('month', o.aberta_em) = $${params.length})
        OR (
          o.status IN ('aberta','em_andamento')
          AND o.aberta_em < make_date($${params.length - 1}::int, $${params.length}::int, 1)
        )
      )`);
    } else {
      params.push(ano, mes);
      where.push(`date_part('year',  o.aberta_em) = $${params.length - 1}
               AND date_part('month', o.aberta_em) = $${params.length}`);
    }
  }
  if (busca) {
    params.push(`%${busca}%`);
    where.push(`(c.nome ILIKE $${params.length} OR ca.placa ILIKE $${params.length}
                 OR o.numero_os::text = $${params.length + 1})`);
    params.push(busca.replace(/\D/g, '') || '-1');
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const total = await db.query(
    `SELECT count(*) FROM ordens_servico o
       JOIN clientes c ON c.id=o.cliente_id JOIN carros ca ON ca.id=o.carro_id ${clause}`,
    params,
  );

  params.push(por_pagina, (pagina - 1) * por_pagina);
  const { rows } = await db.query(
    `${SELECT_OS} ${clause} ORDER BY o.aberta_em DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  return {
    dados: rows,
    paginacao: {
      pagina, por_pagina,
      total: Number(total.rows[0].count),
      paginas: Math.ceil(Number(total.rows[0].count) / por_pagina),
    },
  };
}

/**
 * Cria OS com serviços e peças numa única transação.
 * Se qualquer item falhar, nada é gravado — evita OS órfã sem itens.
 *
 * Cliente inline: se vier `novo_cliente` no lugar de `cliente_id`, cria o
 * cliente (e opcionalmente o primeiro carro via `novo_carro`) antes da OS.
 */
async function criar(dados, userId) {
  let { cliente_id, carro_id } = dados;
  const { km_entrada, observacoes, desconto, servicos, pecas,
          novo_cliente, novo_carro, categoria_ids } = dados;

  return db.withTransaction(async (client) => {
    if (!cliente_id && novo_cliente) {
      const c = await client.query(
        `INSERT INTO clientes (nome, telefone, cpf_cnpj, email, endereco, observacoes)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [novo_cliente.nome, novo_cliente.telefone,
         novo_cliente.cpf_cnpj || null, novo_cliente.email || null,
         novo_cliente.endereco || null, novo_cliente.observacoes || null],
      );
      cliente_id = c.rows[0].id;
    }

    if (!carro_id && novo_carro) {
      const ca = await client.query(
        `INSERT INTO carros (cliente_id, placa, marca, modelo, ano, cor, km_atual, chassi)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [cliente_id, novo_carro.placa, novo_carro.marca, novo_carro.modelo,
         novo_carro.ano || null, novo_carro.cor || null,
         novo_carro.km_atual || null, novo_carro.chassi || null],
      );
      carro_id = ca.rows[0].id;
    }

    if (!cliente_id) throw new AppError('Informe cliente_id ou novo_cliente', 422);
    if (!carro_id)   throw new AppError('Informe carro_id ou novo_carro', 422);

    const { rows } = await client.query(
      `INSERT INTO ordens_servico (cliente_id, carro_id, km_entrada, observacoes, desconto, criado_por)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [cliente_id, carro_id, km_entrada ?? null, observacoes ?? null, desconto ?? 0, userId ?? null],
    );
    const os = rows[0];
    // Nasce na etapa que mapeia o status inicial ('aberta'), pra já
    // aparecer na coluna certa do Kanban.
    await sincronizarEtapaComStatus(client, os.id, os.status);

    for (const item of servicos) {
      let nome = item.nome_servico;
      let valor = item.valor_unit;

      if (item.servico_id) {
        const s = await client.query(
          'SELECT nome, valor_padrao FROM servicos WHERE id = $1', [item.servico_id],
        );
        if (!s.rows[0]) throw AppError.notFound(`Serviço ${item.servico_id} não encontrado`);
        nome = nome || s.rows[0].nome;
        valor = valor ?? Number(s.rows[0].valor_padrao);
      }
      if (valor === undefined || valor === null) {
        throw new AppError(`Informe o valor do serviço "${nome}"`, 422);
      }
      // Garante que o item vira entrada de catálogo (cria se não existe)
      const servicoId = await garantirServicoNoCatalogo(client,
        { ...item, nome_servico: nome, valor_unit: valor });

      await client.query(
        `INSERT INTO os_servicos (os_id, servico_id, nome_servico, quantidade, valor_unit)
         VALUES ($1,$2,$3,$4,$5)`,
        [os.id, servicoId, nome, item.quantidade, valor],
      );
    }

    if (categoria_ids?.length) await categorias.definirDaOS(os.id, categoria_ids, client);

    for (const p of pecas) {
      const pecaId = await garantirPecaNoCatalogo(client, p);
      await client.query(
        `INSERT INTO os_pecas (os_id, peca_id, descricao, quantidade, valor_unit, custo_unit)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [os.id, pecaId, p.descricao, p.quantidade, p.valor_unit, custoOuNulo(p.custo_unit)],
      );
    }

    // Recarrega: os totais foram recalculados pelos triggers
    const final = await client.query(`${SELECT_OS} WHERE o.id = $1`, [os.id]);
    return comItens(client, final.rows[0]);
  });
}

async function atualizar(id, dados) {
  const permitidos = ['km_entrada', 'observacoes', 'desconto',
    'valor_pago', 'paga_em', 'forma_pagamento'];
  // A UI mandava `pago_em` (por espelhar despesas), mas a coluna real
  // se chama `paga_em`. Normaliza aqui para não vazar o detalhe.
  const dadosNorm = { ...dados };
  if (dadosNorm.pago_em !== undefined && dadosNorm.paga_em === undefined) {
    dadosNorm.paga_em = dadosNorm.pago_em;
  }
  delete dadosNorm.pago_em;

  const campos = [];
  const params = [];
  for (const [k, v] of Object.entries(dadosNorm)) {
    if (v === undefined || !permitidos.includes(k)) continue;
    params.push(v === '' ? null : v);
    campos.push(`${k} = $${params.length}`);
  }
  if (!campos.length) return buscarPorId(id);

  // Editar a forma/valor por aqui é sempre uma correção de forma ÚNICA
  // (o editor inline não faz split), então ressincronizamos os_pagamentos
  // pra não sobrar um split antigo divergente do forma_pagamento/valor_pago.
  const tocouPagamento = dadosNorm.forma_pagamento !== undefined
    || dadosNorm.valor_pago !== undefined;

  params.push(id);
  await db.withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE ordens_servico SET ${campos.join(', ')} WHERE id = $${params.length}
       RETURNING id, status, forma_pagamento, valor_pago, valor_total`,
      params,
    );
    if (!rows[0]) throw AppError.notFound('Ordem de serviço não encontrada');

    const os = rows[0];
    if (tocouPagamento && os.status === 'paga' && os.forma_pagamento) {
      const valor = Number(os.valor_pago ?? os.valor_total);
      await client.query('DELETE FROM os_pagamentos WHERE os_id = $1', [id]);
      if (valor > 0) {
        await client.query(
          'INSERT INTO os_pagamentos (os_id, forma, valor) VALUES ($1, $2, $3)',
          [id, os.forma_pagamento, valor],
        );
      }
    }
  });
  return buscarPorId(id);
}

// Fluxo completamente livre — dono pode voltar OS paga pra finalizada
// (reabrir) pra ajustar itens/valor e depois refechar. Antes tinha
// bloqueio em 'paga' mas cria mais atrito do que segurança.
const TRANSICOES = {
  aberta:       ['em_andamento', 'finalizada', 'paga', 'negada'],
  em_andamento: ['aberta', 'finalizada', 'paga', 'negada'],
  finalizada:   ['aberta', 'em_andamento', 'paga'],
  paga:         ['aberta', 'em_andamento', 'finalizada'],
  // Orçamento negado só volta pra fila (cliente mudou de ideia).
  negada:       ['aberta', 'em_andamento'],
};

/**
 * Mantém a etapa do Kanban coerente com o status financeiro. Se existir
 * uma etapa ativa que mapeia o status novo, a OS é movida pra ela (a de
 * menor ordem, se houver mais de uma). Se nenhuma etapa mapear, a etapa
 * atual é preservada. Recebe o `client` da transação em andamento.
 */
async function sincronizarEtapaComStatus(client, id, status) {
  await client.query(
    `UPDATE ordens_servico
        SET etapa_id = sub.id, etapa_entrou_em = now()
       FROM (SELECT id FROM etapas_kanban
              WHERE ativo AND status_ao_entrar = $2
              ORDER BY ordem, criado_em LIMIT 1) sub
      WHERE ordens_servico.id = $1
        AND ordens_servico.etapa_id IS DISTINCT FROM sub.id`,
    [id, status],
  );
}

async function mudarStatus(id, novo, dadosPagamento = {}) {
  const atual = await db.query('SELECT status, valor_total FROM ordens_servico WHERE id = $1', [id]);
  if (!atual.rows[0]) throw AppError.notFound('Ordem de serviço não encontrada');

  const de = atual.rows[0].status;
  if (de === novo) return buscarPorId(id);

  if (!TRANSICOES[de].includes(novo)) {
    throw new AppError(
      `Não é possível mudar o status de "${de}" para "${novo}"`
      + (de === 'paga' ? '. Uma OS paga não pode ser reaberta.' : ''),
      422,
    );
  }

  // Ao pagar, exigimos forma. Data e valor têm defaults sensatos.
  if (novo === 'paga') {
    const { forma_pagamento, pago_em, valor_pago, pagamentos } = dadosPagamento;

    // Normaliza a lista de formas usadas no fechamento. O split manda um
    // array `pagamentos`; o fluxo antigo manda só `forma_pagamento`
    // (+ valor_pago opcional). Nos dois casos gravamos em os_pagamentos.
    let lista = Array.isArray(pagamentos)
      ? pagamentos.filter((p) => p && p.forma)
      : [];
    const usaSplit = lista.length > 0;

    if (!usaSplit) {
      if (!forma_pagamento) {
        throw new AppError('Informe a forma de pagamento para dar baixa na OS', 422);
      }
      // Sem valor informado, o default é o restante devido (total − sinais):
      // os adiantamentos já entraram no caixa por conta própria, então
      // valor_pago guarda só o que foi recebido no fechamento.
      let valor = valor_pago;
      if (valor == null) {
        const adiant = await db.query(
          'SELECT COALESCE(sum(valor), 0)::numeric AS total FROM os_adiantamentos WHERE os_id = $1', [id]);
        valor = Math.max(Number(atual.rows[0].valor_total) - Number(adiant.rows[0].total), 0);
      }
      // Valor zero = OS já quitada pelos adiantamentos: fecha sem parcela.
      lista = Number(valor) > 0 ? [{ forma: forma_pagamento, valor }] : [];
    }

    for (const p of lista) {
      p.valor = Number(p.valor);
      if (!Number.isFinite(p.valor) || p.valor <= 0) {
        throw new AppError('Cada forma de pagamento precisa de um valor maior que zero', 422);
      }
    }

    const totalSplit = Number(lista.reduce((s, p) => s + p.valor, 0).toFixed(2));
    // forma "principal" (a de maior valor) mantém a coluna legada útil.
    const principal = lista.length
      ? lista.reduce((a, b) => (b.valor > a.valor ? b : a)).forma
      : forma_pagamento;
    const valorPagoFinal = totalSplit;

    await db.withTransaction(async (client) => {
      await client.query(
        `UPDATE ordens_servico
            SET status = $1,
                forma_pagamento = $2,
                paga_em  = COALESCE($3::timestamptz, now()),
                valor_pago = COALESCE($4, valor_total)
          WHERE id = $5`,
        [novo, principal, pago_em || null, valorPagoFinal, id],
      );
      // Regrava as parcelas do zero (idempotente em re-pagamento).
      await client.query('DELETE FROM os_pagamentos WHERE os_id = $1', [id]);
      for (const p of lista) {
        await client.query(
          'INSERT INTO os_pagamentos (os_id, forma, valor) VALUES ($1, $2, $3)',
          [id, p.forma, p.valor],
        );
      }
      await sincronizarEtapaComStatus(client, id, novo);
    });
  } else {
    await db.withTransaction(async (client) => {
      await client.query('UPDATE ordens_servico SET status = $1 WHERE id = $2', [novo, id]);
      // Reabrir uma OS paga zera as parcelas — senão ficariam órfãs com a
      // OS de volta em aberto e contariam num futuro re-fechamento.
      if (de === 'paga') {
        await client.query('DELETE FROM os_pagamentos WHERE os_id = $1', [id]);
      }
      await sincronizarEtapaComStatus(client, id, novo);
    });
  }
  return buscarPorId(id);
}

/**
 * Move a OS para outra etapa do Kanban.
 *
 * Se a etapa destino mapeia um status financeiro (status_ao_entrar) e ele
 * difere do status atual, dispara `mudarStatus` — reaproveitando TODA a
 * regra existente (ex.: virar 'paga' exige forma/valor de pagamento). Em
 * seguida grava a etapa exatamente na coluna solta pelo usuário (o
 * status-sync escolheria a etapa de menor ordem; aqui respeitamos o alvo).
 *
 * Etapas sem mapeamento apenas movem o card, sem tocar no status.
 */
async function mudarEtapa(id, etapaId, dadosPagamento = {}) {
  const atual = await db.query(
    'SELECT status, etapa_id FROM ordens_servico WHERE id = $1', [id],
  );
  if (!atual.rows[0]) throw AppError.notFound('Ordem de serviço não encontrada');

  const etapa = await db.query(
    'SELECT id, status_ao_entrar, ativo FROM etapas_kanban WHERE id = $1', [etapaId],
  );
  if (!etapa.rows[0] || !etapa.rows[0].ativo) throw AppError.notFound('Etapa não encontrada');

  const { status: statusAtual, etapa_id: etapaAtual } = atual.rows[0];
  if (etapaAtual === etapaId) return buscarPorId(id);

  const statusAlvo = etapa.rows[0].status_ao_entrar;
  // Precisa mudar o status financeiro? (só quando a etapa mapeia um status
  // diferente do atual). Reusa mudarStatus com toda a validação.
  if (statusAlvo && statusAlvo !== statusAtual) {
    await mudarStatus(id, statusAlvo, dadosPagamento);
  }

  // Grava a etapa exatamente onde o usuário soltou o card.
  await db.query(
    'UPDATE ordens_servico SET etapa_id = $1, etapa_entrou_em = now() WHERE id = $2',
    [etapaId, id],
  );
  const atualizada = await buscarPorId(id);
  // Automações "ao entrar" — isoladas, nunca derrubam o move.
  await regrasEtapa.executarAoEntrar(etapaId, atualizada);
  return atualizada;
}

/**
 * Ordens para o quadro Kanban: todas as OS "ativas" mais as pagas e os
 * orçamentos negados recentes (últimos 30 dias), ignorando o filtro de mês
 * e sem paginação (é um board limitado por natureza, não a lista paginável).
 * Negados mais antigos seguem salvos e aparecem no filtro da lista.
 */
async function listarKanban({ busca, cliente_id, marca } = {}) {
  const where = [`(o.status NOT IN ('paga','negada')
    OR (o.status = 'paga' AND o.paga_em >= now() - interval '30 days')
    OR (o.status = 'negada' AND o.etapa_entrou_em >= now() - interval '30 days'))`];
  const params = [];

  if (cliente_id) { params.push(cliente_id); where.push(`o.cliente_id = $${params.length}`); }
  if (marca)      { params.push(marca);      where.push(`lower(ca.marca) = lower($${params.length})`); }
  if (busca) {
    params.push(`%${busca}%`);
    where.push(`(c.nome ILIKE $${params.length} OR ca.placa ILIKE $${params.length}
                 OR o.numero_os::text = $${params.length + 1})`);
    params.push(busca.replace(/\D/g, '') || '-1');
  }

  const { rows } = await db.query(
    `${SELECT_OS} WHERE ${where.join(' AND ')} ORDER BY o.aberta_em DESC`, params,
  );
  return rows;
}

async function adicionarServico(osId, item) {
  return db.withTransaction(async (client) => {
    let { nome_servico: nome, valor_unit: valor } = item;

    if (item.servico_id) {
      const s = await client.query('SELECT nome, valor_padrao FROM servicos WHERE id=$1', [item.servico_id]);
      if (!s.rows[0]) throw AppError.notFound('Serviço não encontrado');
      nome = nome || s.rows[0].nome;
      valor = valor ?? Number(s.rows[0].valor_padrao);
    }
    if (valor === undefined || valor === null) throw new AppError('Informe o valor do serviço', 422);

    const servicoId = await garantirServicoNoCatalogo(client,
      { ...item, nome_servico: nome, valor_unit: valor });

    await client.query(
      `INSERT INTO os_servicos (os_id, servico_id, nome_servico, quantidade, valor_unit)
       VALUES ($1,$2,$3,$4,$5)`,
      [osId, servicoId, nome, item.quantidade, valor],
    );

    const { rows } = await client.query(`${SELECT_OS} WHERE o.id = $1`, [osId]);
    return comItens(client, rows[0]);
  });
}

async function adicionarPeca(osId, peca) {
  return db.withTransaction(async (client) => {
    const pecaId = await garantirPecaNoCatalogo(client, peca);
    await client.query(
      `INSERT INTO os_pecas (os_id, peca_id, descricao, quantidade, valor_unit, custo_unit)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [osId, pecaId, peca.descricao, peca.quantidade, peca.valor_unit, custoOuNulo(peca.custo_unit)],
    );
    const { rows } = await client.query(`${SELECT_OS} WHERE o.id = $1`, [osId]);
    return comItens(client, rows[0]);
  });
}

/**
 * Edita um item de serviço já lançado na OS. Aceita mudar nome, quantidade
 * ou valor unitário. Só passa por aqui campos realmente informados —
 * qualquer omitido fica como estava. Total da OS é recalculado por trigger.
 */
async function atualizarServico(osId, itemId, patch) {
  const campos = []; const params = [];
  if (patch.nome_servico !== undefined) {
    params.push(patch.nome_servico); campos.push(`nome_servico = $${params.length}`);
  }
  if (patch.quantidade !== undefined) {
    params.push(Number(patch.quantidade)); campos.push(`quantidade = $${params.length}`);
  }
  if (patch.valor_unit !== undefined) {
    params.push(Number(patch.valor_unit)); campos.push(`valor_unit = $${params.length}`);
  }
  if (!campos.length) return buscarPorId(osId);
  params.push(itemId, osId);
  const r = await db.query(
    `UPDATE os_servicos SET ${campos.join(', ')}
       WHERE id = $${params.length - 1} AND os_id = $${params.length}`, params);
  if (!r.rowCount) throw AppError.notFound('Item não encontrado nesta OS');
  return buscarPorId(osId);
}

async function atualizarPeca(osId, itemId, patch) {
  const campos = []; const params = [];
  if (patch.descricao !== undefined) {
    params.push(patch.descricao); campos.push(`descricao = $${params.length}`);
  }
  if (patch.quantidade !== undefined) {
    params.push(Number(patch.quantidade)); campos.push(`quantidade = $${params.length}`);
  }
  if (patch.valor_unit !== undefined) {
    params.push(Number(patch.valor_unit)); campos.push(`valor_unit = $${params.length}`);
  }
  if (patch.custo_unit !== undefined) {
    params.push(custoOuNulo(patch.custo_unit)); campos.push(`custo_unit = $${params.length}`);
  }
  if (!campos.length) return buscarPorId(osId);
  params.push(itemId, osId);
  const r = await db.query(
    `UPDATE os_pecas SET ${campos.join(', ')}
       WHERE id = $${params.length - 1} AND os_id = $${params.length}`, params);
  if (!r.rowCount) throw AppError.notFound('Peça não encontrada nesta OS');
  return buscarPorId(osId);
}

async function removerServico(osId, itemId) {
  const r = await db.query('DELETE FROM os_servicos WHERE id=$1 AND os_id=$2', [itemId, osId]);
  if (!r.rowCount) throw AppError.notFound('Item não encontrado nesta OS');
  return buscarPorId(osId);
}

async function removerPeca(osId, itemId) {
  const r = await db.query('DELETE FROM os_pecas WHERE id=$1 AND os_id=$2', [itemId, osId]);
  if (!r.rowCount) throw AppError.notFound('Peça não encontrada nesta OS');
  return buscarPorId(osId);
}

/**
 * Apaga a OS por inteiro (junto com os_servicos, os_pecas, os_anexos
 * via ON DELETE CASCADE). Bloqueia se já foi paga — nesse caso é
 * registro fiscal e só admite ser "corrigida", não removida.
 */
async function remover(osId) {
  const { rows } = await db.query('SELECT numero_os FROM ordens_servico WHERE id=$1', [osId]);
  if (!rows[0]) throw AppError.notFound('Ordem de serviço não encontrada');
  await db.query('DELETE FROM ordens_servico WHERE id=$1', [osId]);
  return { removida: true, numero_os: rows[0].numero_os };
}

// ---------------------------------------------------------------- ADIANTAMENTOS
// Sinais que o cliente paga antes da OS fechar. Entram no fluxo de
// caixa pela data que foi recebido, sem esperar a OS virar 'paga'.

async function listarAdiantamentos(osId) {
  const { rows } = await db.query(
    `SELECT a.*, u.nome AS criado_por_nome
       FROM os_adiantamentos a
       LEFT JOIN users u ON u.id = a.criado_por
      WHERE a.os_id = $1
      ORDER BY a.recebido_em ASC, a.criado_em ASC`, [osId],
  );
  return rows.map((r) => ({ ...r, valor: Number(r.valor) }));
}

async function adicionarAdiantamento(osId, dados, userId) {
  const osExiste = await db.query('SELECT status FROM ordens_servico WHERE id=$1', [osId]);
  if (!osExiste.rows[0]) throw AppError.notFound('OS não encontrada');
  if (osExiste.rows[0].status === 'paga') {
    throw new AppError('OS já foi paga — não aceita novo adiantamento', 422);
  }
  const { rows } = await db.query(
    `INSERT INTO os_adiantamentos (os_id, valor, forma, recebido_em, observacoes, criado_por)
     VALUES ($1,$2,$3,COALESCE($4::date, CURRENT_DATE),$5,$6)
     RETURNING *`,
    [osId, dados.valor, dados.forma, dados.recebido_em || null,
      dados.observacoes || null, userId || null],
  );
  return { ...rows[0], valor: Number(rows[0].valor) };
}

async function definirCategorias(osId, categoriaIds) {
  await db.withTransaction(async (client) => {
    const { rows } = await client.query('SELECT 1 FROM ordens_servico WHERE id = $1', [osId]);
    if (!rows[0]) throw AppError.notFound('Ordem de serviço não encontrada');
    await categorias.definirDaOS(osId, categoriaIds, client);
  });
  return buscarPorId(osId);
}

async function removerAdiantamento(osId, adiantamentoId) {
  const r = await db.query(
    'DELETE FROM os_adiantamentos WHERE id=$1 AND os_id=$2',
    [adiantamentoId, osId],
  );
  if (!r.rowCount) throw AppError.notFound('Adiantamento não encontrado');
}

module.exports = {
  definirCategorias,
  listar, listarKanban, buscarPorId, criar, atualizar, mudarStatus, mudarEtapa,
  adicionarServico, atualizarServico, adicionarPeca, atualizarPeca,
  removerServico, removerPeca,
  listarAdiantamentos, adicionarAdiantamento, removerAdiantamento,
  remover,
};
