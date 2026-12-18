'use strict';
/**
 * Precificação da oficina (hora técnica + markup de peças).
 *
 * A config fica em `configuracoes` (chave 'precificacao', JSON), no schema da
 * oficina do JWT — sem tabela nova. As despesas vêm do próprio sistema: média
 * mensal das despesas pagas da oficina nos últimos N meses FECHADOS, por
 * categoria, sem as do grupo de peças (CMV) e de impostos do DRE. A folha
 * (salários e pró-labore) é digitada pelo admin; por isso as categorias de
 * salário costumam ficar em `categorias_excluidas`, pra não contar duas vezes.
 */
const db = require('../config/db');
const config = require('./config.service');
const calc = require('../utils/precificacao');

const CHAVE = 'precificacao';
const GRUPOS_FORA = new Set(['peças e materiais', 'impostos e taxas']);

function lerConfig() {
  const bruto = config.get(CHAVE);
  if (!bruto) return calc.normalizar({});
  try { return calc.normalizar(JSON.parse(bruto)); } catch { return calc.normalizar({}); }
}

async function aliquotaSimples(oficinaId) {
  if (!oficinaId) return null;
  const { rows } = await db.query(
    'SELECT aliquota_simples FROM public.oficina_fiscal WHERE oficina_id = $1', [oficinaId],
  );
  const v = rows[0]?.aliquota_simples;
  return v === null || v === undefined ? null : Number(v);
}

/** Médias mensais do sistema nos últimos `meses` meses fechados. */
async function dadosDoSistema(meses) {
  const n = Math.min(Math.max(parseInt(meses, 10) || 6, 1), 24);
  const janela = `pago_em >= date_trunc('month', now()) - make_interval(months => $1::int)
                  AND pago_em < date_trunc('month', now())`;
  const [desp, fat] = await Promise.all([
    db.query(
      `SELECT COALESCE(categoria_nome, 'Sem categoria') AS categoria,
              (COALESCE(sum(valor), 0) / $1)::numeric(12,2) AS media
         FROM vw_despesas
        WHERE status = 'paga' AND escopo = 'oficina' AND ${janela}
        GROUP BY 1 ORDER BY 2 DESC`,
      [n],
    ),
    db.query(
      `SELECT (COALESCE(sum(valor_cobrado), 0) / $1)::numeric(12,2) AS receita,
              (count(*)::numeric / $1)::numeric(8,1)               AS os
         FROM vw_faturamento
        WHERE paga_em >= date_trunc('month', now()) - make_interval(months => $1::int)
          AND paga_em < date_trunc('month', now())`,
      [n],
    ),
  ]);
  const despesas = [];
  let pecas = 0;
  for (const r of desp.rows) {
    const media = Number(r.media);
    const nome = String(r.categoria).trim().toLowerCase();
    if (nome === 'peças e materiais') pecas += media;
    if (GRUPOS_FORA.has(nome)) continue;
    despesas.push({ categoria: r.categoria, media });
  }
  const { rows: [pr] } = await db.query(
    `SELECT to_char(date_trunc('month', now()) - make_interval(months => $1::int), 'MM/YYYY') AS de,
            to_char(date_trunc('month', now()) - interval '1 month', 'MM/YYYY')         AS ate`,
    [n],
  );
  return {
    meses: n,
    periodo: pr,
    despesas,
    receita_media: Number(fat.rows[0].receita),
    os_media: Number(fat.rows[0].os),
    pecas_media: Number(pecas.toFixed(2)),
  };
}

/** Tela de precificação (admin): config + dados do sistema + resultado. */
async function obter(oficinaId) {
  const cfg = lerConfig();
  const [sistema, aliquota, func] = await Promise.all([
    dadosDoSistema(cfg.meses_media), aliquotaSimples(oficinaId),
    // Salário levado ao mês: semanal × 4,33; quinzenal × 2.
    db.query(`SELECT nome,
                     round(salario_base * CASE periodicidade WHEN 'semanal' THEN 4.33
                                                             WHEN 'quinzenal' THEN 2 ELSE 1 END, 2) AS salario_base
                FROM funcionarios
               WHERE ativo AND salario_base IS NOT NULL ORDER BY nome`),
  ]);
  return {
    configurada: !!config.get(CHAVE),
    config: cfg,
    sistema: {
      ...sistema,
      aliquota_simples: aliquota,
      // Ponto de partida da folha na primeira vez (o admin ajusta).
      funcionarios: func.rows.map((f) => ({ nome: f.nome, valor: Number(f.salario_base) })),
    },
    resultado: calc.calcular(cfg, { despesas: sistema.despesas, aliquota_simples: aliquota }),
  };
}

async function salvar(oficinaId, novo, userId) {
  const cfg = calc.normalizar(novo);
  await config.set(CHAVE, JSON.stringify(cfg), userId);
  return obter(oficinaId);
}

/**
 * O que a OS e o catálogo precisam: as duas horas, o imposto e a regra de
 * peças. Sem custos nem folha (qualquer usuário da OS lê isto).
 */
async function taxas(oficinaId) {
  const configurada = !!config.get(CHAVE);
  if (!configurada) return { configurada: false };
  const { config: cfg, resultado } = await obter(oficinaId);
  return {
    configurada: true,
    hora_geral: resultado.hora_geral,
    hora_diagnostico: resultado.hora_diagnostico,
    imposto_pct: resultado.imposto_pct,
    pecas: cfg.pecas,
  };
}

module.exports = { obter, salvar, taxas, CHAVE };
