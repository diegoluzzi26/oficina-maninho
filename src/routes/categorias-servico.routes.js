'use strict';
const router = require('express').Router();
const svc = require('../services/categorias-servico.service');
const v = require('../validators/schemas');
const validate = require('../middleware/validate');
const requireRole = require('../middleware/requireRole');
const h = require('../utils/asyncHandler');

// Leitura: qualquer usuário (a OS mostra as categorias pra marcar).
router.get('/', h(async (req, res) => res.json(await svc.listar({
  incluir_inativas: req.query.incluir_inativas === 'true',
}))));

// Escrita: só admin configura a lista.
router.post('/', requireRole('admin'), validate({ body: v.criarCategoriaServico }),
  h(async (req, res) => res.status(201).json(await svc.criar(req.body))));

router.patch('/:id', requireRole('admin'),
  validate({ params: v.idParam, body: v.atualizarCategoriaServico }),
  h(async (req, res) => res.json(await svc.atualizar(req.params.id, req.body))));

router.delete('/:id', requireRole('admin'), validate({ params: v.idParam }),
  h(async (req, res) => res.json(await svc.desativar(req.params.id))));

module.exports = router;
