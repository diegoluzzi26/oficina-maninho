'use strict';
/**
 * Checklist de revisão geral (migration 059): criação, respostas por item,
 * campos extras, lançamento na OS e checklists antigos intactos.
 *
 * Como rodar: ver test/README.md (exige TEST_DATABASE_URL num banco de teste).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Client } = require('pg');
const { setup } = require('./helpers/tenancy');

let ctx; let mgmt; let cl;
const T = () => ctx.tokenA;
const url = (r = '') => `/api/os/${ctx.idsA.os}/checklist${r}`;
const achar = (c, nome, eixo = null) => c.itens.find((i) => i.nome === nome && i.eixo === eixo);
const patch = (id, body, token = T()) => ctx.api(url(`/itens/${id}`), { method: 'PATCH', token, body });
const lancar = () => ctx.api(url('/lancar'), { method: 'POST', token: T(), body: {} });

before(async () => {
  ctx = await setup();
  for (const token of [ctx.tokenA, ctx.tokenB]) {
    await ctx.api('/api/contrato/aceitar', { method: 'POST', token, body: {} });
  }
  mgmt = new Client({ connectionString: process.env.TEST_DATABASE_URL || process.env.DATABASE_URL });
  await mgmt.connect();
});
after(async () => { if (mgmt) await mgmt.end(); if (ctx) await ctx.teardown(); });

test('cria a revisão geral com 61 itens em 4 seções, sem itens de preparação', async () => {
  const r = await ctx.api(url(), { method: 'POST', token: T(), body: {} });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  cl = r.data;
  assert.equal(cl.modelo, 'revisao');
  assert.deepEqual(cl.secoes.map((s) => s.chave), ['basicos', 'chao', 'meia_altura', 'elevado']);
  const porSecao = cl.secoes.map((s) => new Set(
    cl.itens.filter((i) => i.secao === s.chave).map((i) => i.nome)).size);
  assert.deepEqual(porSecao, [7, 25, 13, 16]);
  assert.equal(cl.itens.length, 70); // 9 itens têm dianteiro e traseiro
  assert.equal(cl.itens.some((i) => /stage|downpipe|esportivo/i.test(i.nome)), false);
  // Criar de novo não duplica
  const de_novo = await ctx.api(url(), { method: 'POST', token: T(), body: {} });
  assert.equal(de_novo.data.id, cl.id);
});

test('cada item só aceita as próprias respostas e campos', async () => {
  const velas = achar(cl, 'Velas');
  const ok = await patch(velas.id, { estado: 'trocar', detalhes: { km: '60000' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const dois = await patch(velas.id, { detalhes: { tempo: '2 anos' } });
  assert.deepEqual(dois.data.detalhes, { km: '60000', tempo: '2 anos' });
  assert.equal((await patch(velas.id, { estado: 'com_folga' })).status, 422);
  assert.equal((await patch(velas.id, { detalhes: { dot: '2024' } })).status, 422);
  const cambio = achar(cl, 'Fluido do câmbio');
  assert.equal((await patch(cambio.id, { detalhes: { cambio: 'cvt' } })).status, 200);
});

test('lança na OS só Trocar/Realizar, com preço do catálogo e sem repetir', async () => {
  await mgmt.query("INSERT INTO oficina_ta.pecas (nome, valor_padrao) VALUES ('Vela', 45)");
  await patch(achar(cl, 'Pastilhas', 'dianteiro').id, { estado: 'trocar' });
  await patch(achar(cl, 'Pastilhas', 'traseiro').id, { estado: 'verificado' });
  await patch(achar(cl, 'Geometria + balanceamento').id, { estado: 'realizar' });
  await patch(achar(cl, 'Buzina').id, { estado: 'problema' });

  const antes = (await mgmt.query('SELECT count(*)::int n FROM oficina_ta.pecas')).rows[0].n;
  const r = await lancar();
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.lancados, 3);
  assert.equal(r.data.sem_preco, 2);
  assert.deepEqual(r.data.os.pecas.map((p) => [p.descricao, Number(p.valor_unit)]),
    [['Velas', 45], ['Pastilhas de freio – eixo dianteiro', 0]]);
  assert.ok(r.data.os.servicos.some((s) => s.nome_servico === 'Geometria + balanceamento'));
  assert.equal(achar(r.data.checklist, 'Velas').lancado, true);
  const depois = (await mgmt.query('SELECT count(*)::int n FROM oficina_ta.pecas')).rows[0].n;
  assert.equal(depois, antes, 'não cria peça no catálogo');

  assert.equal((await lancar()).status, 422);

  // Removeu da OS: o item volta a ficar pendente
  const vela = r.data.os.pecas.find((p) => p.descricao === 'Velas');
  await ctx.api(`/api/os/${ctx.idsA.os}/pecas/${vela.id}`, { method: 'DELETE', token: T() });
  assert.equal((await lancar()).data.lancados, 1);
});

test('dois cliques ao mesmo tempo não lançam em dobro', async () => {
  await patch(achar(cl, 'Filtro de ar').id, { estado: 'trocar' });
  const rs = await Promise.all([lancar(), lancar()]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 422]);
});

test('técnico, DTCs e observação são salvos sem apagar um ao outro', async () => {
  const p = (body) => ctx.api(url('/observacao'), { method: 'PATCH', token: T(), body });
  await p({ tecnico: 'Fulano' });
  await p({ dtcs: 'P0300' });
  await p({ observacao_geral: 'Tudo certo' });
  const { data } = await ctx.api(url(), { token: T() });
  assert.deepEqual([data.tecnico, data.dtcs, data.observacao_geral], ['Fulano', 'P0300', 'Tudo certo']);
});

test('outra oficina não vê nem altera; OS paga fica bloqueada', async () => {
  assert.notEqual((await ctx.api(url(), { token: ctx.tokenB })).status, 200);
  assert.equal((await patch(achar(cl, 'Buzina').id, { estado: 'ok' }, ctx.tokenB)).status, 404);
  const paga = await ctx.api(`/api/os/${ctx.idsB.os}/checklist`,
    { method: 'POST', token: ctx.tokenB, body: {} });
  assert.equal(paga.status, 422);
});

test('checklist antigo continua com os itens e respostas que tinha', async () => {
  await mgmt.query('DELETE FROM oficina_ta.os_checklists');
  const id = (await mgmt.query(
    'INSERT INTO oficina_ta.os_checklists (os_id) VALUES ($1) RETURNING id', [ctx.idsA.os])).rows[0].id;
  await mgmt.query(
    `INSERT INTO oficina_ta.os_checklist_itens (checklist_id, secao, ordem, nome, estado)
     VALUES ($1, 'motor', 1, 'Fluido de freio', 'atencao'), ($1, 'internos', 1, 'Buzina', NULL)`, [id]);
  const r = await ctx.api(url(), { method: 'POST', token: T(), body: {} });
  assert.equal(r.data.modelo, 'visual');
  assert.deepEqual(r.data.itens.map((i) => i.nome), ['Buzina', 'Fluido de freio']);
  assert.equal(r.data.itens[1].estado, 'atencao');
  assert.equal((await patch(r.data.itens[0].id, { estado: 'problema' })).status, 200);
  assert.equal((await lancar()).status, 422);
});
