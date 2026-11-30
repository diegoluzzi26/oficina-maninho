'use strict';
const db = require('../config/db');
const config = require('./config.service');

/**
 * Todos os relatórios usam vw_faturamento, que considera apenas OS com
 * status 'paga', datada por paga_em. Receita entra quando o dinheiro entra.
 */

function intervalo({ inicio, fim }) {
  // Sem filtro: últimos 12 meses.
  const params = [];
  let clause = '';
  if (inicio) { params.push(inicio); clause += ` AND paga_em >= $${params.length}::date`; }
  if (fim)    { params.push(fim);    clause += ` AND paga_em < ($${params.length}::date + interval '1 day')`; }
  if (!inicio && !fim) clause = " AND paga_em >= now() - interval '12 months'";
  return { clause, params };
}

async function faturamentoPorPeriodo(filtros, granularidade = 'month') {
  const trunc = granularidade === 'week' ? 'week' : 'month';
  const { clause, params } = intervalo(filtros);

  const { rows } = await db.query(
    `SELECT date_trunc('${trunc}', paga_em)      AS periodo,
            count(*)::int                        AS qtd_os,
            COALESCE(sum(valor_total), 0)::numeric AS faturamento,
            COALESCE(avg(valor_total), 0)::numeric AS ticket_medio
       FROM vw_faturamento
      WHERE 1=1 ${clause}
      GROUP BY 1 ORDER BY 1`,
    params,
  );
  return rows.map((r) => ({
    periodo: r.periodo,
    qtd_os: r.qtd_os,
    faturamento: Number(r.faturamento),
    ticket_medio: Number(Number(r.ticket_medio).toFixed(2)),
  }));
}

async function resumo(filtros) {
  const { clause, params } = intervalo(filtros);
  const { rows } = await db.query(
    `SELECT count(*)::int                          AS qtd_os,
            COALESCE(sum(valor_total),0)::numeric   AS faturamento,
            COALESCE(avg(valor_total),0)::numeric   AS ticket_medio,
            count(DISTINCT cliente_id)::int         AS clientes_atendidos
       FROM vw_faturamento WHERE 1=1 ${clause}`,
    params,
  );
  const r = rows[0];

  // OS em aberto não entram no faturamento, mas o dono quer ver o que está na fila
  const pipeline = await db.query(
    `SELECT status, count(*)::int AS qtd, COALESCE(sum(valor_total),0)::numeric AS valor
       FROM ordens_servico WHERE status NOT IN ('paga','negada') GROUP BY status`,
  );

  return {
    qtd_os: r.qtd_os,
    faturamento: Number(r.faturamento),
    ticket_medio: Number(Number(r.ticket_medio).toFixed(2)),
    clientes_atendidos: r.clientes_atendidos,
    em_aberto: pipeline.rows.map((p) => ({
      status: p.status, qtd: p.qtd, valor: Number(p.valor),
    })),
  };
}

/** Ranking de serviços por quantidade e por receita. */
async function servicosMaisVendidos(filtros) {
  const { clause, params } = intervalo(filtros);
  params.push(filtros.limite || 10);

  const { rows } = await db.query(
    `SELECT i.nome_servico,
            SUM(i.quantidade)::int              AS quantidade,
            COALESCE(SUM(i.valor_total),0)::numeric AS receita
       FROM os_servicos i
       JOIN vw_faturamento f ON f.os_id = i.os_id
      WHERE 1=1 ${clause}
      GROUP BY i.nome_servico
      ORDER BY receita DESC, quantidade DESC
      LIMIT $${params.length}`,
    params,
  );
  return rows.map((r) => ({
    nome_servico: r.nome_servico,
    quantidade: r.quantidade,
    receita: Number(r.receita),
  }));
}

/**
 * O que mais traz carro pra oficina, por categoria de atendimento:
 *   qtd_os  — OS abertas no período (visão de fluxo, igual às marcas)
 *   receita — OS pagas no período (mesma régua do faturamento)
 * Uma OS com duas categorias conta nas duas. OS sem categoria vêm à parte.
 * Sem datas: últimos 12 meses.
 */
async function porCategoria({ inicio, fim } = {}) {
  const ini = inicio || null;
  const ate = fim || null; // inclusivo
  const { rows } = await db.query(
    `WITH per AS (
       SELECT COALESCE($1::date, (now() - interval '12 months')::date) AS ini,
              COALESCE($2::date, now()::date) + 1                       AS fim
     ),
     abertas AS (
       SELECT oc.categoria_id, count(*)::int AS qtd_os
         FROM ordens_servico o
         JOIN os_categorias oc ON oc.os_id = o.id, per
        WHERE o.aberta_em >= per.ini AND o.aberta_em < per.fim
        GROUP BY oc.categoria_id
     ),
     pagas AS (
       SELECT oc.categoria_id, sum(f.valor_total)::numeric AS receita
         FROM vw_faturamento f
         JOIN os_categorias oc ON oc.os_id = f.os_id, per
        WHERE f.paga_em >= per.ini AND f.paga_em < per.fim
        GROUP BY oc.categoria_id
     )
     SELECT cs.id, cs.nome, cs.cor,
            COALESCE(a.qtd_os, 0)  AS qtd_os,
            COALESCE(p.receita, 0) AS receita
       FROM categorias_servico cs
       LEFT JOIN abertas a ON a.categoria_id = cs.id
       LEFT JOIN pagas   p ON p.categoria_id = cs.id
      WHERE cs.ativo OR a.qtd_os IS NOT NULL OR p.receita IS NOT NULL
      ORDER BY qtd_os DESC, receita DESC, cs.ordem, cs.nome`,
    [ini, ate],
  );
  const sem = await db.query(
    `SELECT count(*)::int AS qtd_os
       FROM ordens_servico o
      WHERE o.aberta_em >= COALESCE($1::date, (now() - interval '12 months')::date)
        AND o.aberta_em <  COALESCE($2::date, now()::date) + 1
        AND NOT EXISTS (SELECT 1 FROM os_categorias oc WHERE oc.os_id = o.id)`,
    [ini, ate],
  );
  return {
    categorias: rows.map((r) => ({
      id: r.id, nome: r.nome, cor: r.cor,
      qtd_os: Number(r.qtd_os), receita: Number(r.receita),
    })),
    sem_categoria: sem.rows[0].qtd_os,
  };
}

/** Clientes com mais OS no período — base para ação de fidelização. */
async function clientesRecorrentes(filtros) {
  const { clause, params } = intervalo(filtros);
  params.push(filtros.limite || 10);

  const { rows } = await db.query(
    `SELECT f.cliente_id, f.cliente_nome, c.numero_cliente, c.telefone,
            count(*)::int                          AS qtd_os,
            COALESCE(sum(f.valor_total),0)::numeric AS total_gasto,
            max(f.paga_em)                          AS ultima_visita
       FROM vw_faturamento f
       JOIN clientes c ON c.id = f.cliente_id
      WHERE 1=1 ${clause}
      GROUP BY f.cliente_id, f.cliente_nome, c.numero_cliente, c.telefone
     HAVING count(*) > 1
      ORDER BY qtd_os DESC, total_gasto DESC
      LIMIT $${params.length}`,
    params,
  );
  return rows.map((r) => ({ ...r, total_gasto: Number(r.total_gasto) }));
}

/** Mês atual vs anterior, para o card de comparativo do dashboard. */
async function comparativoMensal() {
  const { rows } = await db.query(
    `WITH entradas AS (
       SELECT date_trunc('month', paga_em) AS mes, valor_total AS valor, 1 AS os
         FROM vw_faturamento
        WHERE paga_em >= date_trunc('month', now()) - interval '1 month'
       UNION ALL
       SELECT date_trunc('month', recebido_em), valor, 0
         FROM os_adiantamentos
        WHERE recebido_em >= date_trunc('month', now()) - interval '1 month'
     ),
     meses AS (
       SELECT mes, sum(valor)::numeric AS faturamento, sum(os)::int AS qtd_os
         FROM entradas
        GROUP BY 1
     )
     SELECT
       COALESCE((SELECT faturamento FROM meses WHERE mes = date_trunc('month', now())), 0) AS mes_atual,
       COALESCE((SELECT faturamento FROM meses WHERE mes = date_trunc('month', now()) - interval '1 month'), 0) AS mes_anterior,
       COALESCE((SELECT qtd_os FROM meses WHERE mes = date_trunc('month', now())), 0) AS qtd_atual,
       COALESCE((SELECT qtd_os FROM meses WHERE mes = date_trunc('month', now()) - interval '1 month'), 0) AS qtd_anterior`,
  );
  const r = rows[0];
  const atual = Number(r.mes_atual);
  const anterior = Number(r.mes_anterior);

  return {
    mes_atual: atual,
    mes_anterior: anterior,
    qtd_atual: r.qtd_atual,
    qtd_anterior: r.qtd_anterior,
    // Sem base de comparação, variação percentual não existe (evita divisão por zero)
    variacao_percentual: anterior > 0
      ? Number((((atual - anterior) / anterior) * 100).toFixed(2))
      : null,
  };
}

/**
 * Painel do mês: tudo relativo a um mês específico (default = mês atual).
 * Combina receita, despesa paga no mês, lucro, ticket, e OS em aberto.
 * Feito num único endpoint pra o dashboard não fazer 5 chamadas.
 */
async function painelMes({ ano, mes } = {}) {
  const hoje = new Date();
  const y = Number(ano) || hoje.getUTCFullYear();
  const m = Number(mes) || hoje.getUTCMonth() + 1;

  // Primeiro e último dia do mês. Uso strings pra não perder por UTC.
  const inicio = `${y}-${String(m).padStart(2, '0')}-01`;
  const proxMes = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;

  const [fatQ, adiantQ, despQ, pipelineQ, formaQ, servicosQ, marcasQ, modelosQ, comparativoQ,
    porCategoriaQ] = await Promise.all([
    db.query(
      `SELECT COALESCE(sum(valor_total),0)::numeric     AS receita,
              COALESCE(sum(desconto_dado),0)::numeric   AS desconto_total,
              count(*)::int                             AS qtd_os,
              COALESCE(avg(valor_cobrado - desconto_dado),0)::numeric AS ticket_medio,
              count(DISTINCT cliente_id)::int           AS clientes
         FROM vw_faturamento
        WHERE paga_em >= $1::date AND paga_em < $2::date`, [inicio, proxMes],
    ),
    // Adiantamentos entram na receita do mês em que o dinheiro entrou,
    // mesma regra do fluxo de caixa. valor_total da view só tem o fechamento.
    db.query(
      `SELECT COALESCE(sum(valor),0)::numeric AS total
         FROM os_adiantamentos
        WHERE recebido_em >= $1::date AND recebido_em < $2::date`, [inicio, proxMes],
    ),
    db.query(
      `SELECT COALESCE(sum(valor_pago), sum(valor))::numeric AS despesa
         FROM despesas
        WHERE status = 'paga' AND escopo = 'oficina'
          AND pago_em >= $1::date AND pago_em < $2::date`,
      [inicio, proxMes],
    ),
    db.query(
      `SELECT status, count(*)::int AS qtd, COALESCE(sum(valor_total),0)::numeric AS valor
         FROM ordens_servico WHERE status NOT IN ('paga','negada')
        GROUP BY status`,
    ),
    db.query(
      `SELECT forma, count(*)::int AS qtd, sum(valor)::numeric AS total
         FROM (
           SELECT forma_pagamento AS forma, valor_pago AS valor
             FROM ordens_servico
            WHERE status = 'paga' AND paga_em >= $1::date AND paga_em < $2::date
           UNION ALL
           SELECT forma, valor
             FROM os_adiantamentos
            WHERE recebido_em >= $1::date AND recebido_em < $2::date
         ) e
        GROUP BY forma
       HAVING sum(valor) > 0
        ORDER BY total DESC`, [inicio, proxMes],
    ),
    db.query(
      // "Mão de obra ..." (troca de alternador, correia, etc.) é sempre a
      // MESMA rubrica no Painel — o desmembramento por peça já aparece em
      // outros lugares. Aceita "mão de obra" e "mao de obra" (sem acento).
      `SELECT CASE
                WHEN lower(i.nome_servico) LIKE 'mão de obra%'
                  OR lower(i.nome_servico) LIKE 'mao de obra%'
                THEN 'Mão de obra'
                ELSE i.nome_servico
              END AS nome_servico,
              SUM(i.quantidade)::int AS quantidade,
              COALESCE(SUM(i.valor_total),0)::numeric AS receita
         FROM os_servicos i
         JOIN vw_faturamento f ON f.os_id = i.os_id
        WHERE f.paga_em >= $1::date AND f.paga_em < $2::date
        GROUP BY 1
        ORDER BY receita DESC
        LIMIT 5`, [inicio, proxMes],
    ),
    // Top marcas: conta OS abertas no mês (não só pagas — visão de fluxo)
    db.query(
      `SELECT c.marca, count(*)::int AS qtd_os,
              count(DISTINCT c.id)::int AS qtd_carros
         FROM ordens_servico o
         JOIN carros c ON c.id = o.carro_id
        WHERE o.aberta_em >= $1::date AND o.aberta_em < $2::date
        GROUP BY c.marca
        ORDER BY qtd_os DESC, marca
        LIMIT 5`, [inicio, proxMes],
    ),
    // Top modelos: marca + modelo, mesmo critério
    db.query(
      `SELECT c.marca, c.modelo, count(*)::int AS qtd_os
         FROM ordens_servico o
         JOIN carros c ON c.id = o.carro_id
        WHERE o.aberta_em >= $1::date AND o.aberta_em < $2::date
        GROUP BY c.marca, c.modelo
        ORDER BY qtd_os DESC, marca, modelo
        LIMIT 8`, [inicio, proxMes],
    ),
    comparativoMensal(),
    // fim é inclusivo em porCategoria: último dia do mês.
    porCategoria({ inicio, fim: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }),
  ]);

  const receita = Number((Number(fatQ.rows[0].receita) + Number(adiantQ.rows[0].total)).toFixed(2));
  const despesa = Number(despQ.rows[0].despesa || 0);

  // Projeção linear: extrapola o ritmo atual pro fechamento do mês.
  // Só faz sentido pro mês corrente — pra meses passados, projeção = receita.
  const eMesAtual = y === hoje.getUTCFullYear() && m === hoje.getUTCMonth() + 1;
  const diasNoMes = new Date(y, m, 0).getDate();
  const diaAtual = eMesAtual ? hoje.getDate() : diasNoMes;
  const projecao = eMesAtual && diaAtual > 0
    ? Number(((receita / diaAtual) * diasNoMes).toFixed(2))
    : receita;
  const diasRestantes = eMesAtual ? diasNoMes - diaAtual : 0;

  const metaMensal = config.meta().mensal;

  return {
    referencia: { ano: y, mes: m, inicio, fim: proxMes },
    receita,
    despesa,
    lucro: Number((receita - despesa).toFixed(2)),
    desconto_total_mes: Number(fatQ.rows[0].desconto_total || 0),
    meta: metaMensal,
    projecao_fechamento: projecao,
    dias_restantes: diasRestantes,
    qtd_os: fatQ.rows[0].qtd_os,
    ticket_medio: Number(Number(fatQ.rows[0].ticket_medio).toFixed(2)),
    clientes_atendidos: fatQ.rows[0].clientes,
    em_aberto: pipelineQ.rows.map((p) => ({
      status: p.status, qtd: p.qtd, valor: Number(p.valor),
    })),
    por_forma: formaQ.rows.map((r) => ({
      forma: r.forma, qtd: r.qtd, total: Number(r.total),
    })),
    top_servicos: servicosQ.rows.map((r) => ({
      nome_servico: r.nome_servico,
      quantidade: r.quantidade,
      receita: Number(r.receita),
    })),
    top_marcas: marcasQ.rows,
    top_modelos: modelosQ.rows,
    comparativo: comparativoQ,
    por_categoria: porCategoriaQ,
  };
}

/**
 * OSs que tiveram desconto num mês — o detalhe por trás do KPI "Desconto
 * dado" do Painel. Desconto = valor cobrado − pago − adiantamentos (mesma
 * conta da vw_faturamento), datado por paga_em (quando o dinheiro entrou).
 */
async function descontosDoMes({ ano, mes } = {}) {
  const hoje = new Date();
  const y = Number(ano) || hoje.getUTCFullYear();
  const m = Number(mes) || hoje.getUTCMonth() + 1;
  const inicio = `${y}-${String(m).padStart(2, '0')}-01`;
  const proxMes = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;

  const { rows } = await db.query(
    `SELECT os_id AS id, numero_os, cliente_nome,
            placa, marca, modelo, paga_em, forma_pagamento,
            valor_cobrado, valor_pago, desconto_dado
       FROM vw_faturamento
      WHERE paga_em >= $1::date AND paga_em < $2::date
        AND desconto_dado > 0
      ORDER BY desconto_dado DESC, paga_em DESC`,
    [inicio, proxMes],
  );

  const dados = rows.map((r) => ({
    ...r,
    valor_cobrado: Number(r.valor_cobrado),
    // Inclui os adiantamentos: a coluna da view só tem o valor do fechamento.
    valor_pago: Number((Number(r.valor_cobrado) - Number(r.desconto_dado)).toFixed(2)),
    desconto_dado: Number(r.desconto_dado),
  }));
  const total = dados.reduce((s, d) => s + d.desconto_dado, 0);

  return {
    referencia: { ano: y, mes: m, inicio, fim: proxMes },
    dados,
    total: Number(total.toFixed(2)),
  };
}

/**
 * DRE (Demonstração do Resultado do Exercício), regime de caixa.
 *
 * Receita vem de vw_faturamento (OS pagas, datadas por paga_em) e as despesas
 * de vw_despesas efetivamente pagas (status 'paga', datadas por pago_em,
 * escopo 'oficina'). As categorias são classificadas em grupos de DRE por
 * convenção de nome — ver GRUPO_DRE abaixo.
 *
 * Estrutura:
 *   Receita bruta            (valor cobrado das OS pagas)
 * (-) Descontos/abatimentos  (cobrado - recebido, reconcilia com o caixa)
 * (-) Impostos e taxas
 * = Receita líquida
 * (-) CMV (peças e materiais)
 * = Lucro bruto
 * (-) Despesas operacionais  (demais categorias, detalhadas)
 * = Resultado líquido
 */

// Mapa categoria -> grupo do DRE, casado por nome em minúsculas.
// Categorias fora do mapa (e as sem categoria) caem em 'operacional'.
const GRUPO_DRE = {
  'impostos e taxas': 'deducoes',
  'peças e materiais': 'cmv',
};

function grupoDaCategoria(nome) {
  return GRUPO_DRE[(nome || '').trim().toLowerCase()] || 'operacional';
}

async function dre(filtros) {
  // Receita: mesma régua dos demais relatórios (paga_em).
  const rec = intervalo(filtros);
  const receitaP = db.query(
    `SELECT COALESCE(sum(valor_cobrado), 0)::numeric AS receita_bruta,
            COALESCE(sum(desconto_dado), 0)::numeric AS descontos,
            COALESCE(sum(valor_pago), 0)::numeric    AS recebido,
            count(*)::int                            AS qtd_os
       FROM vw_faturamento
      WHERE 1=1 ${rec.clause}`,
    rec.params,
  );

  // Despesas em regime de caixa: pagas (status 'paga'), datadas por pago_em,
  // só as da oficina (ignora escopo pessoal).
  const params = [];
  let clause = " AND status = 'paga' AND escopo = 'oficina'";
  if (filtros.inicio) { params.push(filtros.inicio); clause += ` AND pago_em >= $${params.length}::date`; }
  if (filtros.fim)    { params.push(filtros.fim);    clause += ` AND pago_em < ($${params.length}::date + interval '1 day')`; }
  if (!filtros.inicio && !filtros.fim) clause += " AND pago_em >= now() - interval '12 months'";
  const despesasP = db.query(
    `SELECT COALESCE(categoria_nome, 'Sem categoria') AS categoria,
            COALESCE(categoria_cor, '#94a3b8')        AS cor,
            count(*)::int                             AS quantidade,
            COALESCE(sum(valor), 0)::numeric          AS total
       FROM vw_despesas
      WHERE 1=1 ${clause}
      GROUP BY categoria_nome, categoria_cor
      ORDER BY total DESC`,
    params,
  );

  const [{ rows: recRows }, { rows: despRows }] = await Promise.all([receitaP, despesasP]);
  const r = recRows[0];
  const receita_bruta = Number(r.receita_bruta);
  const descontos = Number(r.descontos);

  // Classifica as categorias de despesa nos grupos do DRE.
  let deducoes = 0;
  let cmv = 0;
  const operacionais = [];
  for (const d of despRows) {
    const total = Number(d.total);
    const grupo = grupoDaCategoria(d.categoria);
    if (grupo === 'deducoes') deducoes += total;
    else if (grupo === 'cmv') cmv += total;
    else operacionais.push({ categoria: d.categoria, cor: d.cor, quantidade: d.quantidade, total });
  }
  const round = (n) => Number(n.toFixed(2));
  const total_operacional = operacionais.reduce((s, o) => s + o.total, 0);

  const receita_liquida = receita_bruta - descontos - deducoes;
  const lucro_bruto = receita_liquida - cmv;
  const resultado_liquido = lucro_bruto - total_operacional;
  const margem = receita_bruta > 0 ? (resultado_liquido / receita_bruta) * 100 : 0;

  return {
    filtros: { inicio: filtros.inicio || null, fim: filtros.fim || null },
    qtd_os: r.qtd_os,
    receita_bruta: round(receita_bruta),
    descontos: round(descontos),
    deducoes: round(deducoes),
    receita_liquida: round(receita_liquida),
    cmv: round(cmv),
    lucro_bruto: round(lucro_bruto),
    despesas_operacionais: operacionais.map((o) => ({ ...o, total: round(o.total) })),
    total_operacional: round(total_operacional),
    resultado_liquido: round(resultado_liquido),
    margem: Number(margem.toFixed(1)),
  };
}

module.exports = {
  porCategoria,
  resumo, faturamentoPorPeriodo, servicosMaisVendidos,
  clientesRecorrentes, comparativoMensal, painelMes, descontosDoMes, dre,
};
