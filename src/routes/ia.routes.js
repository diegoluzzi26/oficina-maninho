'use strict';
const router = require('express').Router();
const { z } = require('zod');
const svc = require('../services/ia.service');
const conversas = require('../services/ia-conversas.service');
const relatorios = require('../services/relatorios.service');
const validate = require('../middleware/validate');
const requireRole = require('../middleware/requireRole');
const h = require('../utils/asyncHandler');

// Só admin usa IA (evita atendente gastar API sem controle)
router.use(requireRole('admin'));

router.get('/status', h(async (_req, res) => res.json(await svc.status())));

const redigirBody = z.object({
  tipo: z.enum(['manutencao','reativacao','promocao','avaliacao','aviso','livre']).optional(),
  cliente_nome: z.string().min(1).max(120),
  veiculo: z.string().max(120).optional(),
  contexto: z.string().max(1000).optional(),
});

router.post('/redigir-mensagem', validate({ body: redigirBody }),
  h(async (req, res) => {
    const mensagem = await svc.redigirMensagem(req.body);
    res.json({ mensagem });
  }));

/**
 * Parecer da IA sobre o estado da oficina.
 * Puxa o mesmo payload do painel (mês/ano opcionais, default = mês atual)
 * e manda pro Claude analisar. Custa mais que redigir mensagem — usa
 * modelo maior por default.
 */
const parecerBody = z.object({
  ano: z.coerce.number().int().min(2000).max(2100).optional(),
  mes: z.coerce.number().int().min(1).max(12).optional(),
});

router.post('/parecer', validate({ body: parecerBody }),
  h(async (req, res) => {
    const painel = await relatorios.painelMes(req.body);
    const parecer = await svc.gerarParecer(painel);
    res.json({ parecer, referencia: painel.referencia });
  }));

// --- Assistentes do follow-up (só sugerem; nada é gravado aqui) ---

// Sugere o próximo follow-up de um cliente (tipo + data + mensagem).
const sugerirFollowupBody = z.object({
  cliente_id: z.string().uuid(),
});

router.post('/sugerir-followup', validate({ body: sugerirFollowupBody }),
  h(async (req, res) => {
    res.json(await svc.sugerirFollowup(req.body));
  }));

// Sugere a recorrência ideal de um serviço (intervalo_dias + template).
const sugerirRecorrenciaBody = z.object({
  servico_id: z.string().uuid(),
});

router.post('/sugerir-recorrencia', validate({ body: sugerirRecorrenciaBody }),
  h(async (req, res) => {
    res.json(await svc.sugerirRecorrencia(req.body));
  }));

// Reescreve uma mensagem já digitada, preservando as variáveis {…}.
const melhorarBody = z.object({
  texto: z.string().min(1).max(2000),
  tipo: z.string().max(40).optional(),
  contexto: z.string().max(500).optional(),
});

router.post('/melhorar-mensagem', validate({ body: melhorarBody }),
  h(async (req, res) => {
    const mensagem = await svc.melhorarMensagem(req.body);
    res.json({ mensagem });
  }));

// --- Assistente de gestão ---

// Sugere preço de mão de obra (mínimo/sugerido/premium). Não grava nada.
const precificarBody = z.object({
  servico_id: z.string().uuid().optional(),
  descricao: z.string().max(200).optional(),
  tempo_min: z.coerce.number().int().min(1).max(6000).optional(),
  veiculo: z.string().max(120).optional(),
  observacao: z.string().max(500).optional(),
  horas_produtivas_mes: z.coerce.number().int().min(1).max(10000).optional(),
}).refine((b) => b.servico_id || (b.descricao && b.descricao.trim()), {
  message: 'Informe o serviço ou uma descrição',
});

router.post('/precificar', validate({ body: precificarBody }),
  h(async (req, res) => {
    res.json(await svc.precificarServico(req.body));
  }));

// Conversa com o consultor. O histórico vem do frontend; a última
// mensagem tem que ser do usuário (exigência da API do Claude).
// O consultor consulta os dados da oficina por ferramentas (só leitura) e
// devolve `propostas` (WhatsApp/follow-up) que o usuário confirma na tela.
// Pergunta e resposta ficam gravadas no histórico (ia_conversas): sem
// `conversa_id` abre uma conversa nova, e o id volta na resposta.
const conversarBody = z.object({
  conversa_id: z.string().uuid().optional(),
  mensagens: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string().min(1).max(4000),
  })).min(1).max(30)
    .refine((m) => m[m.length - 1].role === 'user', { message: 'A última mensagem deve ser do usuário' }),
});

router.post('/conversar', validate({ body: conversarBody }),
  h(async (req, res) => {
    const { conversa_id: conversaId, mensagens } = req.body;
    // Confere o dono antes de gastar a chamada da IA.
    if (conversaId) await conversas.exigirDono(conversaId, req.user.id);
    const painel = await relatorios.painelMes({});
    const r = await svc.conversar({ mensagens }, painel);
    let conversa = null;
    try {
      conversa = await conversas.registrar({
        conversaId, usuarioId: req.user.id, pergunta: mensagens.at(-1).content, resposta: r,
      });
    } catch (err) {
      // A resposta já foi paga e vale mais que o histórico: entrega assim mesmo.
      console.error('[ia] falha ao gravar a conversa:', err.message);
    }
    res.json({ ...r, conversa_id: conversa?.id || null, titulo: conversa?.titulo || null });
  }));

// --- Histórico das conversas (só as do próprio usuário) ---
const idParams = z.object({ id: z.string().uuid() });

router.get('/conversas', h(async (req, res) => res.json(await conversas.listar(req.user.id))));

router.get('/conversas/:id', validate({ params: idParams }),
  h(async (req, res) => res.json(await conversas.obter(req.params.id, req.user.id))));

router.delete('/conversas/:id', validate({ params: idParams }),
  h(async (req, res) => {
    await conversas.apagar(req.params.id, req.user.id);
    res.status(204).end();
  }));

module.exports = router;
