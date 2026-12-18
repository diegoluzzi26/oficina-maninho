'use strict';
/**
 * Precificação: hora técnica e preço das peças.
 *
 * Parte pura (src/utils/precificacao.js) com os números da Maninho de dez/2026,
 * e a API real numa oficina descartável do harness: salvar a config, ler as
 * taxas e não vazar a config de uma oficina para a outra.
 *
 * Como rodar: ver test/README.md (exige TEST_DATABASE_URL num banco de teste).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const p = require('../src/utils/precificacao');
const { setup } = require('./helpers/tenancy');

// Maninho, dez/2026: 2,5 mecânicos, folha + pró-labore e média de despesas.
const MANINHO = {
  mecanicos: 2.5, horas_semana: 44, semanas_mes: 4, perda_pct: 20,
  imposto_pct: 8, margem_pct: 20, mult_diagnostico: 1.3, arredondar: 5,
  folha: [
    { nome: 'Nilson', valor: 2400, produtivo: true },
    { nome: 'Luis', valor: 3000, produtivo: true },
    { nome: 'Dono (mecânico)', valor: 10000, produtivo: true },
    { nome: 'Dono (gestão)', valor: 10000, produtivo: false },
    { nome: 'Diego', valor: 2500, produtivo: false },
  ],
  categorias_excluidas: ['Salários'],
};
const DESPESAS = [
  { categoria: 'Aluguel', media: 3000 },
  { categoria: 'Outras', media: 5655.59 },
  { categoria: 'Salários', media: 7051 }, // excluída: já está na folha
];

test('hora técnica da Maninho: 350 h, custo R$ 104,44, hora R$ 150 e diagnóstico R$ 190', () => {
  const r = p.calcular(MANINHO, { despesas: DESPESAS });
  assert.equal(r.horas_por_mecanico, 140);
  assert.equal(r.horas_vendaveis, 350);
  assert.equal(r.custo_mensal, 36555.59);
  assert.equal(r.custo_hora, 104.44);
  assert.equal(r.hora_geral, 150);
  assert.equal(r.hora_diagnostico, 190);
});

test('imposto: o da precificação vence; sem ele, a alíquota do Simples; sem nada, 8%', () => {
  assert.equal(p.impostoPct({ imposto_pct: 6 }, 11), 6);
  assert.equal(p.impostoPct({ imposto_pct: null }, 11.5), 11.5);
  assert.equal(p.impostoPct({ imposto_pct: null }, null), 8);
});

test('peça por origem: loja 40%, distribuidora 60%, com o imposto por fora', () => {
  const cfg = { pecas: { modo: 'origem', loja_pct: 40, distribuidora_pct: 60 } };
  assert.equal(p.precoPeca(cfg, 100, 'loja', 8), 152.17);
  assert.equal(p.precoPeca(cfg, 100, 'distribuidora', 8), 173.91);
});

test('peça por faixa: mais barata, markup maior; acima da última faixa usa o "acima"', () => {
  const cfg = { pecas: { modo: 'faixa' } }; // faixas padrão
  assert.equal(p.markupPeca(cfg, 35), 130);
  assert.equal(p.markupPeca(cfg, 80), 130);
  assert.equal(p.markupPeca(cfg, 80.01), 90);
  assert.equal(p.markupPeca(cfg, 1500), 40);
  assert.equal(p.markupPeca(cfg, 5000), 40);
  assert.equal(p.precoPeca(cfg, 35, 'loja', 8), 87.5);
});

test('mão de obra por horas', () => {
  assert.equal(p.maoDeObra(1.5, 190), 285);
  assert.equal(p.maoDeObra('3', 150), 450);
});

// ---- API ----------------------------------------------------------------

let ctx;
before(async () => {
  ctx = await setup();
  for (const token of [ctx.tokenA, ctx.tokenB]) {
    const a = await ctx.api('/api/contrato/aceitar', { method: 'POST', token, body: {} });
    assert.equal(a.status < 300, true, JSON.stringify(a.data));
  }
});
after(async () => { if (ctx) await ctx.teardown(); });

const CFG_API = {
  ...p.normalizar(MANINHO),
  custos_extras: [{ nome: 'Despesas fixas', valor: 8655.59 }],
};

test('sem config, taxas diz que não está configurada', async () => {
  const r = await ctx.api('/api/precificacao/taxas', { token: ctx.tokenA });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.configurada, false);
});

test('admin salva a config e a OS lê as taxas; a outra oficina não vê', async () => {
  const s = await ctx.api('/api/precificacao', { method: 'PUT', token: ctx.tokenA, body: CFG_API });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.equal(s.data.resultado.horas_vendaveis, 350);
  assert.equal(s.data.resultado.hora_geral, 150);

  const t = await ctx.api('/api/precificacao/taxas', { token: ctx.tokenA });
  assert.equal(t.data.configurada, true);
  assert.equal(t.data.hora_geral, 150);
  assert.equal(t.data.hora_diagnostico, 190);
  assert.equal(t.data.folha, undefined, 'taxas não expõe a folha');

  const b = await ctx.api('/api/precificacao/taxas', { token: ctx.tokenB });
  assert.equal(b.data.configurada, false);
});

test('imposto vazio (null) continua null e cai no padrão de 8%', async () => {
  const s = await ctx.api('/api/precificacao', {
    method: 'PUT', token: ctx.tokenA, body: { ...CFG_API, imposto_pct: null },
  });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.equal(s.data.config.imposto_pct, null);
  assert.equal(s.data.resultado.imposto_pct, 8);
});

test('config inválida é recusada', async () => {
  const r = await ctx.api('/api/precificacao', {
    method: 'PUT', token: ctx.tokenA, body: { ...CFG_API, margem_pct: -5 },
  });
  assert.equal(r.status, 422);
});
