'use strict';
/**
 * Categorias de atendimento marcadas na OS (Mecânica, Elétrica…) e o
 * relatório "o que trouxe carro pra oficina". Pela API real, com duas
 * oficinas (ta/tb) pra provar que uma não usa a categoria da outra.
 *
 * Como rodar: ver test/README.md (exige TEST_DATABASE_URL num banco de teste).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('./helpers/tenancy');

let ctx;
let catA; let catA2; let catB;

before(async () => {
  ctx = await setup();
  for (const token of [ctx.tokenA, ctx.tokenB]) {
    const aceite = await ctx.api('/api/contrato/aceitar', { method: 'POST', token, body: {} });
    assert.equal(aceite.status < 300, true, `aceite do contrato: ${JSON.stringify(aceite.data)}`);
  }
  const mk = async (token, nome) => {
    const r = await ctx.api('/api/categorias-servico', { method: 'POST', token, body: { nome, cor: '#123456' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  catA = await mk(ctx.tokenA, 'Teste Elétrica');
  catA2 = await mk(ctx.tokenA, 'Teste Injeção');
  catB = await mk(ctx.tokenB, 'Teste Mecânica B');
});
after(async () => { if (ctx) await ctx.teardown(); });

test('nome repetido na mesma oficina dá 409', async () => {
  const r = await ctx.api('/api/categorias-servico',
    { method: 'POST', token: ctx.tokenA, body: { nome: 'teste elétrica' } });
  assert.equal(r.status, 409);
});

test('lista só as categorias da própria oficina', async () => {
  const r = await ctx.api('/api/categorias-servico', { token: ctx.tokenA });
  assert.equal(r.status, 200);
  const ids = r.data.map((c) => c.id);
  assert.ok(ids.includes(catA.id));
  assert.ok(!ids.includes(catB.id));
});

test('marca categorias na OS e elas voltam no detalhe', async () => {
  const r = await ctx.api(`/api/os/${ctx.idsA.os}/categorias`,
    { method: 'PUT', token: ctx.tokenA, body: { categoria_ids: [catA.id, catA2.id] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.categorias.map((c) => c.id).sort(), [catA.id, catA2.id].sort());

  const d = await ctx.api(`/api/os/${ctx.idsA.os}`, { token: ctx.tokenA });
  assert.equal(d.data.categorias.length, 2);

  const so1 = await ctx.api(`/api/os/${ctx.idsA.os}/categorias`,
    { method: 'PUT', token: ctx.tokenA, body: { categoria_ids: [catA.id] } });
  assert.deepEqual(so1.data.categorias.map((c) => c.id), [catA.id]);
});

test('não usa categoria de outra oficina nem mexe em OS de outra', async () => {
  const outraCat = await ctx.api(`/api/os/${ctx.idsA.os}/categorias`,
    { method: 'PUT', token: ctx.tokenA, body: { categoria_ids: [catB.id] } });
  assert.equal(outraCat.status, 422);

  const outraOS = await ctx.api(`/api/os/${ctx.idsB.os}/categorias`,
    { method: 'PUT', token: ctx.tokenA, body: { categoria_ids: [catA.id] } });
  assert.equal(outraOS.status, 404);
});

test('relatório conta a OS na categoria e o painel do mês traz o bloco', async () => {
  const r = await ctx.api('/api/relatorios/por-categoria', { token: ctx.tokenA });
  assert.equal(r.status, 200);
  const el = r.data.categorias.find((c) => c.id === catA.id);
  assert.equal(el.qtd_os, 1);
  assert.equal(r.data.sem_categoria, 0);

  const p = await ctx.api('/api/relatorios/painel-mes', { token: ctx.tokenA });
  assert.equal(p.status, 200);
  assert.ok(Array.isArray(p.data.por_categoria.categorias));
});

test('categoria removida some da lista, mas a OS continua marcada', async () => {
  const del = await ctx.api(`/api/categorias-servico/${catA.id}`, { method: 'DELETE', token: ctx.tokenA });
  assert.equal(del.status, 200);
  const l = await ctx.api('/api/categorias-servico', { token: ctx.tokenA });
  assert.ok(!l.data.some((c) => c.id === catA.id));
  const d = await ctx.api(`/api/os/${ctx.idsA.os}`, { token: ctx.tokenA });
  assert.equal(d.data.categorias[0].id, catA.id);
});
