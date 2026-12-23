const BASE = import.meta.env.VITE_API_URL || '/api';
const TOKEN_KEY = 'maninho_token';
const USER_KEY = 'maninho_user';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const getUser = () => {
  try { return JSON.parse(localStorage.getItem(USER_KEY)); } catch { return null; }
};
export function setSession(token, usuario) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(usuario));
}
export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

/** Erro com status, para a UI distinguir 401 de 422. */
export class ApiError extends Error {
  constructor(message, status, detalhes) {
    super(message);
    this.status = status;
    this.detalhes = detalhes;
  }
}

async function request(path, { method = 'GET', body, params } = {}) {
  const url = new URL(`${BASE}${path}`, window.location.origin);
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
    });
  }

  const token = getToken();
  const res = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  // Sessão expirada: limpa e volta pro login em vez de deixar a tela quebrada
  if (res.status === 401 && !path.includes('/auth/login')) {
    clearSession();
    if (!window.location.hash.includes('/login')) window.location.hash = '#/login';
    throw new ApiError('Sessão expirada. Entre novamente.', 401);
  }

  if (res.status === 204) return null;

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.detalhes?.length
      ? `${data.erro}: ${data.detalhes.map((d) => `${d.campo} — ${d.erro}`).join('; ')}`
      : data.erro || `Erro ${res.status}`;
    throw new ApiError(msg, res.status, data.detalhes);
  }
  return data;
}

export const api = {
  login: (email, senha, oficina_slug) => request('/auth/login', {
    method: 'POST',
    body: { email, senha, ...(oficina_slug ? { oficina_slug } : {}) },
  }),
  oficinas: () => request('/oficinas'),
  // Cadastro self-service da landing: cria a oficina em teste e devolve a sessão.
  cadastro: (dados) => request('/cadastro', { method: 'POST', body: dados }),

  // --- agendamento online do cliente final (público, link do Google) ---
  agendaPublica: (slug) => request(`/agendar/${slug}`),
  agendaPublicaHorarios: (slug, data) => request(`/agendar/${slug}/horarios`, { params: { data } }),
  agendaPublicaAgendar: (slug, dados) => request(`/agendar/${slug}`, { method: 'POST', body: dados }),
  // Config da página (só admin)
  configAgendaOnline: () => request('/config/agenda-online'),
  salvarConfigAgendaOnline: (dados) => request('/config/agenda-online', { method: 'PUT', body: dados }),

  // --- usuários da própria oficina (só admin) ---
  usuarios: () => request('/auth/usuarios'),
  minhasPermissoes: () => request('/auth/permissoes'),
  criarUsuario: (body) => request('/auth/usuarios', { method: 'POST', body }),
  atualizarUsuario: (id, body) => request(`/auth/usuarios/${id}`, { method: 'PATCH', body }),
  atualizarMinhaOficina: (body) => request('/auth/oficina', { method: 'PATCH', body }),
  minhaOficina: () => request('/auth/oficina'),
  removerLogoOficina: () => request('/auth/oficina/logo', { method: 'DELETE' }),
  // Multipart, igual ao upload de anexo (não passa pelo `request`).
  async enviarLogoOficina(arquivo) {
    const fd = new FormData();
    fd.append('arquivo', arquivo);
    const token = getToken();
    const res = await fetch(`${BASE}/auth/oficina/logo`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: fd,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(data.erro || `Erro ${res.status}`, res.status, data.detalhes);
    return data;
  },
  urlLogoOficina: (slug, versao) => `${BASE}/oficinas/${slug}/logo?v=${versao}`,

  dashboard: (params) => request('/relatorios/dashboard', { params }),
  faturamentoSemanal: (params) => request('/relatorios/faturamento/semanal', { params }),
  dre: (params) => request('/relatorios/dre', { params }),

  // --- precificação: hora técnica e markup de peças ---
  precificacao: () => request('/precificacao'),
  salvarPrecificacao: (body) => request('/precificacao', { method: 'PUT', body }),
  taxasPrecificacao: () => request('/precificacao/taxas'),

  clientes: (params) => request('/clientes', { params }),
  cliente: (id) => request(`/clientes/${id}`),
  criarCliente: (body) => request('/clientes', { method: 'POST', body }),
  atualizarCliente: (id, body) => request(`/clientes/${id}`, { method: 'PUT', body }),

  carros: (params) => request('/carros', { params }),
  carro: (id) => request(`/carros/${id}`),
  historicoCarro: (id) => request(`/carros/${id}/historico`),
  statusPlaca: () => request('/carros/placa/status'),
  consultarPlaca: (placa) => request(`/carros/placa/${encodeURIComponent(placa)}`),
  criarCarro: (body) => request('/carros', { method: 'POST', body }),
  atualizarCarro: (id, body) => request(`/carros/${id}`, { method: 'PUT', body }),

  servicos: () => request('/servicos'),
  criarServico: (body) => request('/servicos', { method: 'POST', body }),
  desativarServico: (id) => request(`/servicos/${id}`, { method: 'DELETE' }),
  servicoVirarPeca: (id) => request(`/servicos/${id}/virar-peca`, { method: 'POST', body: {} }),

  pecas: (params) => request('/pecas', { params }),
  atualizarPeca: (id, body) => request(`/pecas/${id}`, { method: 'PUT', body }),
  desativarPeca: (id) => request(`/pecas/${id}`, { method: 'DELETE' }),
  pecasParecidas: () => request('/pecas/parecidas'),
  unificarPecas: (id, outras) => request(`/pecas/${id}/unificar`, { method: 'POST', body: { outras } }),
  sugestoesNcm: (id) => request(`/pecas/${id}/sugestoes-ncm`),
  ncmLote: () => request('/pecas/ncm-lote'),
  aplicarNcmLote: (itens) => request('/pecas/ncm-lote', { method: 'POST', body: { itens } }),
  buscarNcm: (busca) => request('/ncm', { params: { busca } }),

  ordens: (params) => request('/os', { params }),
  ordensKanban: (params) => request('/os/kanban', { params }),
  ordem: (id) => request(`/os/${id}`),
  mudarEtapaOS: (id, etapa_id, extra = null) =>
    request(`/os/${id}/etapa`, { method: 'PATCH', body: { etapa_id, ...(extra || {}) } }),
  criarOS: (body) => request('/os', { method: 'POST', body }),
  mudarStatus: (id, status, notificar = false, pagamento = null) =>
    request(`/os/${id}/status`, { method: 'PATCH',
      body: { status, notificar_whatsapp: notificar, ...(pagamento || {}) } }),
  atualizarOS: (id, body) => request(`/os/${id}`, { method: 'PUT', body }),
  definirCategoriasOS: (id, categoria_ids) =>
    request(`/os/${id}/categorias`, { method: 'PUT', body: { categoria_ids } }),

  // --- categorias de atendimento (marcadas na OS) ---
  categoriasServico: () => request('/categorias-servico'),
  criarCategoriaServico: (body) => request('/categorias-servico', { method: 'POST', body }),
  atualizarCategoriaServico: (id, body) => request(`/categorias-servico/${id}`, { method: 'PATCH', body }),
  removerCategoriaServico: (id) => request(`/categorias-servico/${id}`, { method: 'DELETE' }),
  excluirOS: (id) => request(`/os/${id}`, { method: 'DELETE' }),
  enviarOrcamento: (id) => request(`/os/${id}/orcamento/enviar`, { method: 'POST' }),
  /** PDF exige JWT, então abre via blob na aba já reservada pelo clique. */
  async abrirOrcamento(id, aba) {
    const token = getToken();
    const res = await fetch(`${BASE}/os/${id}/orcamento.pdf`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new ApiError(err.erro || `Erro ${res.status}`, res.status);
    }
    const url = URL.createObjectURL(await res.blob());
    if (aba) {
      aba.location.href = url;
    } else {
      // Bloqueador de pop-up: baixa o PDF em vez de falhar.
      const a = document.createElement('a');
      a.href = url;
      a.download = 'orcamento.pdf';
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  },
  addServicoOS: (id, body) => request(`/os/${id}/servicos`, { method: 'POST', body }),
  addPecaOS: (id, body) => request(`/os/${id}/pecas`, { method: 'POST', body }),
  atualizarServicoOS: (id, itemId, body) =>
    request(`/os/${id}/servicos/${itemId}`, { method: 'PATCH', body }),
  atualizarPecaOS: (id, itemId, body) =>
    request(`/os/${id}/pecas/${itemId}`, { method: 'PATCH', body }),
  removerServicoOS: (id, itemId) => request(`/os/${id}/servicos/${itemId}`, { method: 'DELETE' }),
  removerPecaOS: (id, itemId) => request(`/os/${id}/pecas/${itemId}`, { method: 'DELETE' }),
  adiantamentosOS: (id) => request(`/os/${id}/adiantamentos`),
  darAdiantamento: (id, body) => request(`/os/${id}/adiantamentos`, { method: 'POST', body }),
  removerAdiantamento: (id, aid) => request(`/os/${id}/adiantamentos/${aid}`, { method: 'DELETE' }),

  // --- etapas do kanban ---
  etapas: () => request('/etapas'),
  criarEtapa: (body) => request('/etapas', { method: 'POST', body }),
  atualizarEtapa: (id, body) => request(`/etapas/${id}`, { method: 'PATCH', body }),
  reordenarEtapas: (ids) => request('/etapas/reordenar', { method: 'PATCH', body: { ids } }),
  removerEtapa: (id) => request(`/etapas/${id}`, { method: 'DELETE' }),
  // automações por etapa
  regrasEtapa: (etapaId) => request(`/etapas/${etapaId}/regras`),
  criarRegraEtapa: (etapaId, body) => request(`/etapas/${etapaId}/regras`, { method: 'POST', body }),
  atualizarRegraEtapa: (etapaId, regraId, body) =>
    request(`/etapas/${etapaId}/regras/${regraId}`, { method: 'PATCH', body }),
  removerRegraEtapa: (etapaId, regraId) =>
    request(`/etapas/${etapaId}/regras/${regraId}`, { method: 'DELETE' }),

  mensagensWA: (params) => request('/whatsapp/mensagens', { params }),

  // --- financeiro ---
  despesas: (params) => request('/despesas', { params }),
  boletos: (params) => request('/despesas/boletos', { params }),
  painelPessoal: (params) => request('/despesas/pessoal/painel', { params }),

  // --- funcionários + vales ---
  funcionarios: () => request('/funcionarios'),
  fichaFuncionario: (id) => request(`/funcionarios/${id}/ficha`),
  criarFuncionario: (body) => request('/funcionarios', { method: 'POST', body }),
  atualizarFuncionario: (id, body) => request(`/funcionarios/${id}`, { method: 'PUT', body }),
  desativarFuncionario: (id) => request(`/funcionarios/${id}`, { method: 'DELETE' }),
  darVale: (body) => request('/funcionarios/vales', { method: 'POST', body }),
  removerVale: (id) => request(`/funcionarios/vales/${id}`, { method: 'DELETE' }),
  registrarFalta: (body) => request('/funcionarios/faltas', { method: 'POST', body }),
  removerFalta: (id) => request(`/funcionarios/faltas/${id}`, { method: 'DELETE' }),

  // --- despesas recorrentes ---
  despesasRecorrentes: () => request('/despesas-recorrentes'),
  criarRecorrente: (body) => request('/despesas-recorrentes', { method: 'POST', body }),
  atualizarRecorrente: (id, body) => request(`/despesas-recorrentes/${id}`, { method: 'PUT', body }),
  desativarRecorrente: (id) => request(`/despesas-recorrentes/${id}`, { method: 'DELETE' }),
  gerarRecorrentes: () => request('/despesas-recorrentes/gerar', { method: 'POST', body: {} }),

  // --- checklist da OS ---
  checklistOS: (osId) => request(`/os/${osId}/checklist`),
  criarChecklistOS: (osId) => request(`/os/${osId}/checklist`, { method: 'POST', body: {} }),
  atualizarItemChecklist: (osId, itemId, body) =>
    request(`/os/${osId}/checklist/itens/${itemId}`, { method: 'PATCH', body }),
  atualizarCabecalhoChecklist: (osId, body) =>
    request(`/os/${osId}/checklist/observacao`, { method: 'PATCH', body }),
  lancarChecklistOS: (osId) => request(`/os/${osId}/checklist/lancar`, { method: 'POST', body: {} }),
  despesa: (id) => request(`/despesas/${id}`),
  criarDespesa: (body) => request('/despesas', { method: 'POST', body }),
  atualizarDespesa: (id, body) => request(`/despesas/${id}`, { method: 'PUT', body }),
  pagarDespesa: (id, body = {}) => request(`/despesas/${id}/pagar`, { method: 'PATCH', body }),
  cancelarDespesa: (id) => request(`/despesas/${id}`, { method: 'DELETE' }),

  alertas: (dias = 7) => request('/despesas/alertas', { params: { dias } }),
  enviarAlertas: () => request('/despesas/alertas/enviar', { method: 'POST', body: {} }),

  fornecedores: (params) => request('/fornecedores', { params }),
  fornecedor: (id) => request(`/fornecedores/${id}`),
  criarFornecedor: (body) => request('/fornecedores', { method: 'POST', body }),
  atualizarFornecedor: (id, body) => request(`/fornecedores/${id}`, { method: 'PUT', body }),

  painelFinanceiro: (params) => request('/financeiro/painel', { params }),
  fluxoCaixa: (params) => request('/financeiro/fluxo-caixa', { params }),
  osDoDia: (data) => request('/financeiro/os-do-dia', { params: data ? { data } : undefined }),
  osDoMes: (ano, mes) => request('/financeiro/os-do-mes', { params: { ano, mes } }),
  categorias: (params) => request('/financeiro/categorias', { params }),
  criarCategoria: (body) => request('/financeiro/categorias', { method: 'POST', body }),
  atualizarCategoria: (id, body) => request(`/financeiro/categorias/${id}`, { method: 'PATCH', body }),
  excluirCategoria: (id) => request(`/financeiro/categorias/${id}`, { method: 'DELETE' }),

  // --- painel do mês ---
  painelMes: (params) => request('/relatorios/painel-mes', { params }),
  descontosDoMes: (params) => request('/relatorios/descontos-mes', { params }),
  enviarResumoMensal: () => request('/relatorios/enviar-mensal', { method: 'POST', body: {} }),
  enviarResumoSemanal: () => request('/relatorios/enviar-semanal', { method: 'POST', body: {} }),

  // --- retornos ---
  retornos: (params) => request('/retornos', { params }),
  retornosDoMes: (params) => request('/retornos/do-mes', { params }),
  criarRetorno: (body) => request('/retornos', { method: 'POST', body }),
  atualizarRetorno: (id, body) => request(`/retornos/${id}`, { method: 'PUT', body }),
  marcarRetornoContatado: (id) => request(`/retornos/${id}/contatado`, { method: 'PATCH', body: {} }),
  enviarWhatsAppRetorno: (id) => request(`/retornos/${id}/whatsapp`, { method: 'POST', body: {} }),
  ignorarRetorno: (id) => request(`/retornos/${id}/ignorar`, { method: 'PATCH', body: {} }),
  removerRetorno: (id) => request(`/retornos/${id}`, { method: 'DELETE' }),

  // --- atualizar servico (edição inline no catálogo) ---
  atualizarServico: (id, body) => request(`/servicos/${id}`, { method: 'PUT', body }),

  // --- agendamentos ---
  agendamentos: (params) => request('/agendamentos', { params }),
  agendamentosDoDia: (data, status) => request('/agendamentos/dia', { params: { data, status } }),
  agendamento: (id) => request(`/agendamentos/${id}`),
  criarAgendamento: (body) => request('/agendamentos', { method: 'POST', body }),
  atualizarAgendamento: (id, body) => request(`/agendamentos/${id}`, { method: 'PUT', body }),
  cancelarAgendamento: (id) => request(`/agendamentos/${id}/cancelar`, { method: 'PATCH', body: {} }),
  removerAgendamento: (id) => request(`/agendamentos/${id}`, { method: 'DELETE' }),
  converterAgendamentoEmOS: (id, body = {}) =>
    request(`/agendamentos/${id}/converter-os`, { method: 'POST', body }),

  // --- follow-up ativo com o cliente ---
  followupRegras: (params) => request('/followup/regras', { params }),
  criarFollowupRegra: (body) => request('/followup/regras', { method: 'POST', body }),
  atualizarFollowupRegra: (id, body) => request(`/followup/regras/${id}`, { method: 'PUT', body }),
  removerFollowupRegra: (id) => request(`/followup/regras/${id}`, { method: 'DELETE' }),
  followupFila: (params) => request('/followup/fila', { params }),
  followupItem: (id) => request(`/followup/fila/${id}`),
  criarFollowupManual: (body) => request('/followup/fila/manual', { method: 'POST', body }),
  followupMudarStatus: (id, body) => request(`/followup/fila/${id}/status`, { method: 'PATCH', body }),
  followupReagendar: (id, body) => request(`/followup/fila/${id}/reagendar`, { method: 'PATCH', body }),
  removerFollowup: (id) => request(`/followup/fila/${id}`, { method: 'DELETE' }),
  gerarFollowup: (chave) => request('/followup/gerar', { method: 'POST', body: chave ? { chave } : {} }),
  gerarFollowupDaAutomacao: (id) => request('/followup/gerar', { method: 'POST', body: { id } }),
  criarFollowupAutomacao: (body) => request('/followup/automacoes', { method: 'POST', body }),
  removerFollowupAutomacao: (id) => request(`/followup/automacoes/${id}`, { method: 'DELETE' }),
  followupAutomacoes: () => request('/followup/automacoes'),
  atualizarFollowupAutomacao: (chave, body) => request(`/followup/automacoes/${chave}`, { method: 'PUT', body }),
  followupCampanha: (body) => request('/followup/campanha', { method: 'POST', body }),
  followupResultados: (meses = 6) => request('/followup/resultados', { params: { meses } }),
  enviarFollowup: (id) => request(`/followup/fila/${id}/enviar`, { method: 'POST', body: {} }),
  enviarFollowupsPendentes: (ids, regra_id) => request('/followup/fila/enviar-pendentes', {
    method: 'POST',
    body: { ...(ids?.length ? { ids } : {}), ...(regra_id ? { regra_id } : {}) },
  }),
  followupEnvioLote: () => request('/followup/fila/envio-lote'),
  cancelarFollowupEnvioLote: () => request('/followup/fila/envio-lote/cancelar', { method: 'POST', body: {} }),
  followupEmLote: (ids, acao) => request('/followup/fila/em-lote', { method: 'POST', body: { ids, acao } }),
  verificarNumerosFollowup: () => request('/followup/fila/verificar-numeros', { method: 'POST', body: {} }),
  conferirEnviosFollowup: (todosPendentes = false) => request('/followup/fila/conferir-envios', {
    method: 'POST', body: { todosPendentes },
  }),
  metricasFollowup: (periodo = 30) => request('/followup/metricas', { params: { periodo } }),
  followupKanban: (params) => request('/followup/kanban', { params }),
  followupHistorico: (clienteId) => request(`/followup/historico/${clienteId}`),

  // --- IA generativa (Claude) ---
  iaStatus: () => request('/ia/status'),
  iaRedigir: (body) => request('/ia/redigir-mensagem', { method: 'POST', body }),
  iaParecer: (body = {}) => request('/ia/parecer', { method: 'POST', body }),
  iaSugerirFollowup: (cliente_id) => request('/ia/sugerir-followup', { method: 'POST', body: { cliente_id } }),
  iaSugerirRecorrencia: (servico_id) => request('/ia/sugerir-recorrencia', { method: 'POST', body: { servico_id } }),
  iaMelhorarMensagem: (body) => request('/ia/melhorar-mensagem', { method: 'POST', body }),
  iaPrecificar: (body) => request('/ia/precificar', { method: 'POST', body }),
  iaConversar: (mensagens, conversa_id) => request('/ia/conversar', {
    method: 'POST', body: { mensagens, ...(conversa_id ? { conversa_id } : {}) },
  }),
  iaConversas: () => request('/ia/conversas'),
  iaConversa: (id) => request(`/ia/conversas/${id}`),
  apagarIaConversa: (id) => request(`/ia/conversas/${id}`, { method: 'DELETE' }),

  /**
   * Baixa o Excel do mês. Como o backend exige JWT, não dá pra usar
   * <a href> puro — o browser não manda header. Faz fetch com Authorization,
   * transforma em blob e dispara download programaticamente.
   */
  async baixarExcelMes(ano, mes) {
    const token = getToken();
    const res = await fetch(`${BASE}/relatorios/exportar-mes?ano=${ano}&mes=${mes}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new ApiError(err.erro || `Erro ${res.status}`, res.status);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `resumo-${ano}-${String(mes).padStart(2, '0')}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  },

  // --- plataforma (só super-admin) ---
  adminOficinas: () => request('/admin/oficinas'),
  adminResumo: () => request('/admin/resumo'),
  adminCriarOficina: (body) => request('/admin/oficinas', { method: 'POST', body }),
  adminAtualizarAssinatura: (id, body) => request(`/admin/oficinas/${id}/assinatura`, { method: 'PATCH', body }),

  // --- assinatura da própria oficina ---
  assinaturaMinha: () => request('/assinatura/minha'),
  planos: () => request('/assinatura/planos'),

  // --- contrato / termos de uso ---
  contratoStatus: () => request('/contrato/status'),
  aceitarContrato: () => request('/contrato/aceitar', { method: 'POST', body: {} }),
  adminContratos: () => request('/admin/contratos'),
  adminPublicarContrato: (body) => request('/admin/contratos', { method: 'POST', body }),

  // --- configurações (só admin) ---
  configWhatsApp: () => request('/config/whatsapp'),
  salvarConfigWhatsApp: (body) => request('/config/whatsapp', { method: 'PUT', body }),

  // --- notas fiscais (adicional Nota fiscal) ---
  notasFiscais: (params) => request('/notas-fiscais', { params }),
  notasDaOS: (osId) => request(`/notas-fiscais/da-os/${osId}`),
  emitirNota: (osId, tipo) => request('/notas-fiscais', { method: 'POST', body: { os_id: osId, tipo } }),
  atualizarNota: (id) => request(`/notas-fiscais/${id}/atualizar`, { method: 'POST', body: {} }),
  cancelarNota: (id, justificativa) => request(`/notas-fiscais/${id}/cancelar`, { method: 'POST', body: { justificativa } }),

  // --- nota fiscal: configuração da oficina (só admin, adicional Nota fiscal) ---
  fiscalConfig: () => request('/fiscal/config'),
  salvarFiscalConfig: (body) => request('/fiscal/config', { method: 'PUT', body }),
  salvarPrefeitura: (login, senha) => request('/fiscal/prefeitura', { method: 'PUT', body: { login, senha } }),
  notasSituacao: () => request('/notas-fiscais/situacao'),
  // Multipart: certificado A1 + senha (não passa pelo `request`).
  async enviarCertificadoFiscal(arquivo, senha) {
    const fd = new FormData();
    fd.append('senha', senha);
    fd.append('arquivo', arquivo);
    const token = getToken();
    const res = await fetch(`${BASE}/fiscal/certificado`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: fd,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data.detalhes?.length
        ? `${data.erro}: ${data.detalhes.map((d) => `${d.campo} — ${d.erro}`).join('; ')}`
        : data.erro || `Erro ${res.status}`;
      throw new ApiError(msg, res.status, data.detalhes);
    }
    return data;
  },

  // --- Evolution: conexão do WhatsApp ---
  waConexao: () => request('/whatsapp/conexao'),
  waQrCode: () => request('/whatsapp/conexao/qrcode', { method: 'POST', body: {} }),
  waDesconectar: () => request('/whatsapp/conexao/desconectar', { method: 'POST', body: {} }),

  // --- anexos ---
  anexosDaOS: (osId) => request(`/os/${osId}/anexos`),
  removerAnexo: (id) => request(`/anexos/${id}`, { method: 'DELETE' }),
  // Upload é multipart — não passa pelo helper `request` (que serializa JSON).
  async enviarAnexoOS(osId, arquivo, descricao) {
    const fd = new FormData();
    fd.append('arquivo', arquivo);
    if (descricao) fd.append('descricao', descricao);
    const token = getToken();
    const res = await fetch(`${BASE}/os/${osId}/anexos`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: fd,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(data.erro || `Erro ${res.status}`, res.status, data.detalhes);
    return data;
  },
  urlDoAnexo: (id) => `${BASE}/anexos/${id}`,
};
