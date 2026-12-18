// Cópia de src/utils/precificacao.js (backend) para recalcular ao vivo na tela.
// Mudou lá? Mude aqui também — test/precificacao.test.js cobre o backend.
/**
 * Precificação da oficina: hora técnica e preço de venda das peças.
 *
 * Puro (sem banco): o serviço monta os dados e este módulo faz as contas.
 * O frontend tem uma cópia em frontend/src/lib/precificacao.js para recalcular
 * ao vivo enquanto o admin edita — as duas precisam ficar iguais
 * (test/precificacao.test.js cobre este lado).
 *
 * Horas vendáveis (método Oficina Brasil): horas/semana × semanas, menos a
 * perda aceitável, arredondado para baixo por mecânico, × mecânicos.
 * Hora = custo mensal ÷ horas ÷ (1 − imposto − margem), arredondada para cima.
 * Peça = custo × (1 + markup) ÷ (1 − imposto): o markup fica inteiro depois
 * de pagar o imposto do Simples, que incide sobre todo o faturamento.
 */

export const PADRAO = Object.freeze({
  mecanicos: 1,
  horas_semana: 44,
  semanas_mes: 4,
  perda_pct: 20,
  meses_media: 6,
  imposto_pct: null,          // null = usa a alíquota do Simples da config fiscal
  margem_pct: 20,
  mult_diagnostico: 1.3,
  arredondar: 5,
  folha: [],                  // [{ nome, valor, produtivo }]
  custos_extras: [],          // [{ nome, valor }] somados às despesas do sistema
  categorias_excluidas: [],   // categorias de despesa fora da conta (ex.: salários, já na folha)
  pecas: {
    modo: 'origem',           // 'origem' | 'faixa'
    loja_pct: 40,
    distribuidora_pct: 60,
    faixas: [{ ate: 80, pct: 130 }, { ate: 200, pct: 90 }, { ate: 1000, pct: 60 }, { ate: 2000, pct: 40 }],
    acima_pct: 40,
  },
});

export const IMPOSTO_PADRAO = 8;

const num = (v, d = 0) => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v);
  return Number.isFinite(n) ? n : d;
};

/** Junta a config salva com o padrão (campos faltando = padrão). */
export function normalizar(cfg = {}) {
  const c = { ...PADRAO, ...(cfg || {}) };
  c.pecas = { ...PADRAO.pecas, ...((cfg && cfg.pecas) || {}) };
  if (!Array.isArray(c.pecas.faixas) || !c.pecas.faixas.length) c.pecas.faixas = PADRAO.pecas.faixas;
  c.pecas.faixas = c.pecas.faixas
    .map((f) => ({ ate: num(f.ate), pct: num(f.pct) }))
    .sort((a, b) => a.ate - b.ate);
  for (const k of ['folha', 'custos_extras', 'categorias_excluidas']) {
    if (!Array.isArray(c[k])) c[k] = [];
  }
  return c;
}

/** Imposto efetivo em %: o da precificação, senão o do Simples, senão 8. */
export function impostoPct(cfg, aliquotaSimples) {
  if (cfg.imposto_pct !== null && cfg.imposto_pct !== undefined && cfg.imposto_pct !== '') {
    return num(cfg.imposto_pct);
  }
  if (aliquotaSimples !== null && aliquotaSimples !== undefined) return num(aliquotaSimples);
  return IMPOSTO_PADRAO;
}

function arredondarCima(v, passo) {
  const p = num(passo) > 0 ? num(passo) : 0.01;
  return Math.ceil(Number((v / p).toFixed(6))) * p;
}

/**
 * Calcula a hora técnica.
 * @param cfg   config normalizada
 * @param dados { despesas: [{categoria, media}], aliquota_simples }
 */
export function calcular(cfg, dados = {}) {
  const c = normalizar(cfg);
  const horasPagas = num(c.horas_semana) * num(c.semanas_mes);
  const horasPorMecanico = Math.floor(horasPagas * (1 - num(c.perda_pct) / 100));
  const horas = horasPorMecanico * num(c.mecanicos);

  const excl = new Set(c.categorias_excluidas.map((x) => String(x).toLowerCase()));
  const despesas = (dados.despesas || []).filter((d) => !excl.has(String(d.categoria).toLowerCase()));
  const totalDespesas = despesas.reduce((s, d) => s + num(d.media), 0);
  const folhaProdutiva = c.folha.filter((f) => f.produtivo).reduce((s, f) => s + num(f.valor), 0);
  const folhaGestao = c.folha.filter((f) => !f.produtivo).reduce((s, f) => s + num(f.valor), 0);
  const extras = c.custos_extras.reduce((s, f) => s + num(f.valor), 0);
  const custoMensal = folhaProdutiva + folhaGestao + totalDespesas + extras;

  const imposto = impostoPct(c, dados.aliquota_simples);
  const divisor = 1 - imposto / 100 - num(c.margem_pct) / 100;
  const custoHora = horas > 0 ? custoMensal / horas : 0;
  const bruto = divisor > 0 ? custoHora / divisor : 0;

  return {
    horas_pagas_mecanico: horasPagas,
    horas_por_mecanico: horasPorMecanico,
    horas_vendaveis: horas,
    folha_produtiva: r2(folhaProdutiva),
    folha_gestao: r2(folhaGestao),
    despesas_sistema: r2(totalDespesas),
    custos_extras: r2(extras),
    custo_mensal: r2(custoMensal),
    custo_hora: r2(custoHora),
    imposto_pct: imposto,
    margem_pct: num(c.margem_pct),
    hora_calculada: r2(bruto),
    hora_geral: r2(arredondarCima(bruto, c.arredondar)),
    hora_diagnostico: r2(arredondarCima(bruto * num(c.mult_diagnostico, 1), c.arredondar)),
    divisor_valido: divisor > 0,
  };
}

/** Markup (%) de uma peça pelo custo unitário e pela origem. */
export function markupPeca(cfg, custoUnit, origem = 'loja') {
  const p = normalizar(cfg).pecas;
  if (p.modo === 'faixa') {
    const c = num(custoUnit);
    const f = p.faixas.find((x) => c <= x.ate);
    return f ? f.pct : num(p.acima_pct);
  }
  return origem === 'distribuidora' ? num(p.distribuidora_pct) : num(p.loja_pct);
}

/** Preço de venda sugerido de UMA unidade da peça. */
export function precoPeca(cfg, custoUnit, origem, impostoPctEfetivo) {
  const mk = markupPeca(cfg, custoUnit, origem);
  const div = 1 - num(impostoPctEfetivo) / 100;
  if (div <= 0) return 0;
  return r2(num(custoUnit) * (1 + mk / 100) / div);
}

/** Valor da mão de obra por horas. */
export function maoDeObra(horas, valorHora) {
  return r2(num(horas) * num(valorHora));
}

function r2(n) { return Math.round(n * 100) / 100; }
