'use strict';
const router = require('express').Router();
const { z } = require('zod');
const svc = require('../services/precificacao.service');
const validate = require('../middleware/validate');
const requireRole = require('../middleware/requireRole');
const h = require('../utils/asyncHandler');

// Qualquer usuário logado: só as taxas que a OS e o catálogo usam.
router.get('/taxas', h(async (req, res) => res.json(await svc.taxas(req.user.oficina_id))));

// Custos, folha e margem: só admin.
router.get('/', requireRole('admin'),
  h(async (req, res) => res.json(await svc.obter(req.user.oficina_id))));

const dinheiro = z.coerce.number().min(0).max(10_000_000);
const pct = z.coerce.number().min(0).max(1000);

const body = z.object({
  mecanicos: z.coerce.number().min(0).max(100),
  horas_semana: z.coerce.number().min(0).max(168),
  semanas_mes: z.coerce.number().min(0).max(6),
  perda_pct: z.coerce.number().min(0).max(100),
  meses_media: z.coerce.number().int().min(1).max(24),
  imposto_pct: z.union([z.null(), z.coerce.number().min(0).max(50)]),
  margem_pct: z.coerce.number().min(0).max(90),
  mult_diagnostico: z.coerce.number().min(1).max(5),
  arredondar: z.coerce.number().min(0).max(100),
  folha: z.array(z.object({
    nome: z.string().trim().max(80),
    valor: dinheiro,
    produtivo: z.boolean(),
  })).max(50),
  custos_extras: z.array(z.object({
    nome: z.string().trim().max(80),
    valor: dinheiro,
  })).max(50),
  categorias_excluidas: z.array(z.string().max(120)).max(100),
  pecas: z.object({
    modo: z.enum(['origem', 'faixa']),
    loja_pct: pct,
    distribuidora_pct: pct,
    faixas: z.array(z.object({ ate: dinheiro, pct })).min(1).max(10),
    acima_pct: pct,
  }),
});

router.put('/', requireRole('admin'), validate({ body }),
  h(async (req, res) => res.json(await svc.salvar(req.user.oficina_id, req.body, req.user.id))));

module.exports = router;
