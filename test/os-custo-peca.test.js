'use strict';
/**
 * Custo da peça na OS (migration 058, os_pecas.custo_unit).
 *
 * Pela API real, numa oficina descartável do harness: o custo é opcional,
 * é gravado ao criar a OS, ao adicionar e ao editar a peça, pode ser apagado
 * (null) e não aceita valor negativo. E não vai para o orçamento do cliente.
 *
 * Como rodar: ver test/README.md (exige TEST_DATABASE_URL num banco de teste).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('./helpers/tenancy');
const orc = require('../src/services/orcamento.service');

let ctx;
const T = () => ctx.tokenA;

before(async () => {
  ctx = await setup();
  const aceite = await ctx.api('/api/contrato/aceitar', { method: 'POST', token: T(), body: {} });
  assert.equal(aceite.status < 300, true, `aceite do contrato: ${JSON.stringify(aceite.data)}`);
});
after(async () => { if (ctx) await ctx.teardown(); });

const pecaPorNome = (os, nome) => os.pecas.find((p) => p.descricao === nome);

test('custo é gravado na criação da OS e fica null quando não informado', async () => {
  const r = await ctx.api('/api/os', {
    method: 'POST', token: T(),
    body: {
      cliente_id: ctx.idsA.cliente, carro_id: ctx.idsA.carro,
      pecas: [
        { descricao: 'Bomba dagua teste', quantidade: 2, valor_unit: 300, custo_unit: 180.5 },
        { descricao: 'Junta teste', quantidade: 1, valor_unit: 50 },
      ],
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(Number(pecaPorNome(r.data, 'Bomba dagua teste').custo_unit), 180.5);
  assert.equal(pecaPorNome(r.data, 'Junta teste').custo_unit, null);
  // Custo não mexe no total cobrado do cliente
  assert.equal(Number(r.data.valor_pecas), 650);
});

test('adicionar, editar e apagar o custo de uma peça', async () => {
  const osId = ctx.idsA.os;

  const add = await ctx.api(`/api/os/${osId}/pecas`, {
    method: 'POST', token: T(),
    body: { descricao: 'Vela teste', quantidade: 4, valor_unit: 40, custo_unit: 22 },
  });
  assert.equal(add.status, 201, JSON.stringify(add.data));
  const vela = pecaPorNome(add.data, 'Vela teste');
  assert.equal(Number(vela.custo_unit), 22);

  const edit = await ctx.api(`/api/os/${osId}/pecas/${vela.id}`, {
    method: 'PATCH', token: T(), body: { custo_unit: 25 },
  });
  assert.equal(edit.status, 200, JSON.stringify(edit.data));
  assert.equal(Number(pecaPorNome(edit.data, 'Vela teste').custo_unit), 25);
  // Editar só o custo não muda a venda
  assert.equal(Number(pecaPorNome(edit.data, 'Vela teste').valor_unit), 40);

  const apaga = await ctx.api(`/api/os/${osId}/pecas/${vela.id}`, {
    method: 'PATCH', token: T(), body: { custo_unit: null },
  });
  assert.equal(apaga.status, 200, JSON.stringify(apaga.data));
  assert.equal(pecaPorNome(apaga.data, 'Vela teste').custo_unit, null);
});

test('custo negativo é recusado', async () => {
  const r = await ctx.api(`/api/os/${ctx.idsA.os}/pecas`, {
    method: 'POST', token: T(),
    body: { descricao: 'Peça inválida', quantidade: 1, valor_unit: 10, custo_unit: -1 },
  });
  assert.equal(r.status, 422, JSON.stringify(r.data));
});

test('orçamento do cliente não leva o custo', () => {
  const itens = orc.montarItens({
    servicos: [],
    pecas: [{ descricao: 'Peça', quantidade: 1, valor_total: 100, custo_unit: 60 }],
  });
  assert.deepEqual(itens, [{ descricao: 'Peça', quantidade: 1, valor: 100 }]);
});
