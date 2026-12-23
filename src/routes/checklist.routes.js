'use strict';
const router = require('express').Router({ mergeParams: true });
const { z } = require('zod');
const svc = require('../services/checklist.service');
const os = require('../services/os.service');
const v = require('../validators/schemas');
const validate = require('../middleware/validate');
const h = require('../utils/asyncHandler');

// GET /api/os/:id/checklist — retorna checklist (ou 404 se nunca criou)
router.get('/', validate({ params: v.idParam }), h(async (req, res) => {
  const cl = await svc.buscarPorOS(req.params.id);
  if (!cl) return res.status(404).json({ erro: 'Checklist ainda não criado' });
  res.json(cl);
}));

// POST /api/os/:id/checklist — cria (idempotente) e devolve
router.post('/', validate({ params: v.idParam }), h(async (req, res) => {
  await svc.garantirParaOS(req.params.id, req.user.id);
  res.status(201).json(await svc.buscarPorOS(req.params.id));
}));

// PATCH item
const texto = z.string().trim().max(60).nullable().optional();
const atualizarItem = z.object({
  // As respostas aceitas dependem do item; o service confere.
  estado: z.string().max(40).nullable().optional(),
  observacao: z.string().nullable().optional(),
  detalhes: z.object({
    km: texto, tempo: texto, dot: texto,
    cambio: z.enum(['manual', 'automatico', 'cvt', 'dupla_embreagem']).nullable().optional(),
  }).strict().optional(),
});
router.patch('/itens/:itemId',
  validate({ params: z.object({ id: v.uuid, itemId: v.uuid }), body: atualizarItem }),
  h(async (req, res) => res.json(
    await svc.atualizarItem(req.params.id, req.params.itemId, req.body))));

// PATCH observação geral, técnico e códigos de falha
router.patch('/observacao',
  validate({
    params: v.idParam,
    body: z.object({
      observacao_geral: z.string().nullable().optional(),
      tecnico: z.string().trim().max(120).nullable().optional(),
      dtcs: z.string().max(2000).nullable().optional(),
    }),
  }),
  h(async (req, res) => res.json(await svc.atualizarCabecalho(req.params.id, req.body))));

// POST /api/os/:id/checklist/lancar — leva Trocar/Realizar pra OS
router.post('/lancar', validate({ params: v.idParam }), h(async (req, res) => {
  const resultado = await svc.lancarNaOS(req.params.id);
  res.json({
    ...resultado,
    os: await os.buscarPorId(req.params.id),
    checklist: await svc.buscarPorOS(req.params.id),
  });
}));

module.exports = router;
