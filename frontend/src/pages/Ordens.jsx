import React, { useEffect, useState, useCallback, useRef } from 'react';
import { api, getToken } from '../lib/api';
import { DicaPecaParecida } from '../components/CatalogoPecas';
import { HorasMaoDeObra, SugestaoPeca } from '../components/Precificar';
import { brl, data, dataHora, telefone, STATUS, nomeMes,
  FORMAS_PAGAMENTO, rotuloForma, hojeISO } from '../lib/format';
import { Badge, Skeleton, Alerta, Vazio, Modal, Campo, Spinner } from '../components/ui';
import { SeletorMarcaModelo } from '../components/SeletorMarcaModelo';
import { HistoricoCarro } from '../components/HistoricoCarro';
import { CampoPlaca, mesclarDadosPlaca } from '../components/CampoPlaca';
import { ChecklistOS } from '../components/ChecklistOS';
import { MARCAS } from '../lib/marcas-carros';
import { FormCliente, FormCarro } from './Clientes';
import { podeExcluir, temPermissao } from '../lib/permissoes';
import { useSearchParams } from 'react-router-dom';
import { NotasDaOS } from '../components/NotasFiscais';
import Paginacao from '../components/Paginacao';
import { SeletorCategorias, CategoriasDaOS, ChipsCategorias } from '../components/CategoriasServico';

/** Custo da peça é opcional: campo vazio vai como null ("não informado"), não 0. */
function custoParaApi(v) {
  return v === '' || v === null || v === undefined ? null : Number(v);
}

/**
 * Resumo de custo x venda das peças da OS. Só soma as peças com custo
 * informado (as outras ficam fora da conta e são avisadas), para o lucro
 * não sair inflado por peça sem custo.
 */
function LucroPecas({ pecas }) {
  const comCusto = (pecas || []).filter((p) => p.custo_unit != null);
  if (!comCusto.length) return null;
  const venda = comCusto.reduce((s, p) => s + Number(p.valor_total), 0);
  const custo = comCusto.reduce((s, p) => s + Number(p.custo_unit) * Number(p.quantidade), 0);
  const lucro = venda - custo;
  const margem = venda > 0 ? Math.round((lucro / venda) * 100) : 0;
  const semCusto = pecas.length - comCusto.length;
  return (
    <div className="mt-2 flex flex-wrap items-center justify-end gap-x-4 gap-y-1 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">
      <span>Custo <span className="tnum font-semibold">{brl(custo)}</span></span>
      <span>
        Lucro nas peças{' '}
        <span className={`tnum font-semibold ${lucro < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
          {brl(lucro)}
        </span>{' '}
        ({margem}%)
      </span>
      {semCusto > 0 && (
        <span className="w-full text-right text-[11px] text-slate-400">
          {semCusto} peça{semCusto > 1 ? 's' : ''} sem custo informado fora da conta
        </span>
      )}
    </div>
  );
}

/**
 * Anexo protegido por JWT: baixa via fetch (com Authorization) e
 * cria blob URL pra usar em <img>. Libera a URL ao desmontar.
 */
function AnexoImg({ id, alt, onClick, className }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let vivo = true;
    let blobUrl = '';
    fetch(api.urlDoAnexo(id), { headers: { Authorization: `Bearer ${getToken()}` } })
      .then((r) => r.blob())
      .then((b) => {
        if (!vivo) return;
        blobUrl = URL.createObjectURL(b);
        setUrl(blobUrl);
      })
      .catch(() => {});
    return () => { vivo = false; if (blobUrl) URL.revokeObjectURL(blobUrl); };
  }, [id]);
  if (!url) return <div className={`animate-pulse bg-slate-200 ${className}`} />;
  return <img src={url} alt={alt} className={className} onClick={onClick} />;
}

const FILTROS = [
  { chave: '', texto: 'Todas' },
  { chave: 'aberta', texto: 'Abertas' },
  { chave: 'em_andamento', texto: 'Em andamento' },
  { chave: 'finalizada', texto: 'Finalizadas' },
  { chave: 'paga', texto: 'Pagas' },
  { chave: 'negada', texto: 'Orçamentos negados' },
];

// Transições que a UI oferece via botão "Mudar para". Espelha o
// TRANSICOES do backend (src/services/os.service.js) — as duas
// precisam bater. OS paga PODE voltar pra finalizada agora
// ("reabrir OS"), então a lista deixou de ser vazia.
const PROXIMOS = {
  aberta: ['em_andamento', 'finalizada', 'negada'],
  em_andamento: ['finalizada', 'aberta', 'negada'],
  finalizada: ['paga', 'em_andamento'],
  paga: ['finalizada'],
  negada: ['aberta', 'em_andamento'],
};

/**
 * Dropdown de status inline — usado na tabela pra o atendente
 * mudar status sem precisar abrir o detalhe.
 * Se escolher "paga", delega pro modal PagarOS (que pede forma/data/valor).
 */
function StatusInline({ os, onMudar, onPagar }) {
  const [aberto, setAberto] = useState(false);
  const proximos = PROXIMOS[os.status] || [];

  if (!proximos.length) return <Badge status={os.status} />;

  return (
    <div className="relative inline-block"
      onClick={(e) => e.stopPropagation()}>
      <button onClick={() => setAberto((v) => !v)}
        className="group inline-flex items-center gap-1"
        title="Mudar status">
        <Badge status={os.status} />
        <span className="text-[10px] text-slate-400 group-hover:text-slate-700">▾</span>
      </button>

      {aberto && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setAberto(false)} />
          <div className="absolute left-0 top-full z-40 mt-1 min-w-[140px] rounded-md border border-slate-200 bg-white p-1 shadow-lg">
            {proximos.map((s) => (
              <button key={s}
                onClick={() => {
                  setAberto(false);
                  if (s === 'paga') onPagar(os);
                  else onMudar(os, s);
                }}
                className="block w-full rounded px-2 py-1.5 text-left text-xs font-semibold text-slate-700 hover:bg-maninho-50">
                → {STATUS[s].texto}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// Modal nova OS — cliente existente OU novo
// ---------------------------------------------------------------------
function NovaOS({ aberto, onFechar, onCriada }) {
  const [clientes, setClientes] = useState([]);
  const [servicos, setServicos] = useState([]);
  const [pecasCatalogo, setPecasCatalogo] = useState([]);
  const [categorias, setCategorias] = useState([]);
  const [categoriaIds, setCategoriaIds] = useState([]);
  const [modoCliente, setModoCliente] = useState('existente'); // 'existente' | 'novo'
  const [buscaCliente, setBuscaCliente] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [carros, setCarros] = useState([]);
  const [carroId, setCarroId] = useState('');
  const [modoCarro, setModoCarro] = useState('existente'); // 'existente' | 'novo'

  // Formulário de novo cliente
  const [novoCliente, setNovoCliente] = useState({ nome: '', telefone: '', cpf_cnpj: '', email: '' });
  // Formulário de novo carro (usado quando cliente novo OU cliente existente sem carros)
  const [novoCarro, setNovoCarro] = useState({ placa: '', marca: '', modelo: '', ano: '', cor: '', km_atual: '' });

  const [km, setKm] = useState('');
  const [obs, setObs] = useState('');
  const [itens, setItens] = useState([]);
  const [pecas, setPecas] = useState([]);
  const [notificar, setNotificar] = useState(false);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);

  // Catálogos (serviços + peças): carrega uma vez quando o modal abre.
  useEffect(() => {
    if (!aberto) return;
    Promise.all([api.servicos(), api.pecas(), api.categoriasServico().catch(() => [])])
      .then(([s, p, c]) => { setServicos(s); setPecasCatalogo(p); setCategorias(c); })
      .catch((e) => setErro(`Erro ao carregar catálogo: ${e.message}`));
  }, [aberto]);

  // Clientes: recarrega ao digitar na busca (com debounce), sem derrubar o resto.
  useEffect(() => {
    if (!aberto) return;
    const t = setTimeout(() => {
      api.clientes({ por_pagina: 100, busca: buscaCliente })
        .then((c) => setClientes(c.dados))
        .catch((e) => setErro(`Erro ao buscar clientes: ${e.message}`));
    }, buscaCliente ? 300 : 0);
    return () => clearTimeout(t);
  }, [aberto, buscaCliente]);

  useEffect(() => {
    if (modoCliente !== 'existente' || !clienteId) { setCarros([]); setCarroId(''); return; }
    api.cliente(clienteId)
      .then((c) => {
        setCarros(c.carros || []);
        setCarroId(c.carros?.length === 1 ? c.carros[0].id : '');
        setModoCarro(c.carros?.length ? 'existente' : 'novo');
      })
      .catch((e) => setErro(e.message));
  }, [clienteId, modoCliente]);

  function limpar() {
    setModoCliente('existente'); setBuscaCliente('');
    setClienteId(''); setCarroId(''); setKm(''); setObs('');
    setItens([]); setPecas([]); setNotificar(false); setErro(''); setCategoriaIds([]);
    setNovoCliente({ nome: '', telefone: '', cpf_cnpj: '', email: '' });
    setNovoCarro({ placa: '', marca: '', modelo: '', ano: '', cor: '', km_atual: '' });
    setModoCarro('existente');
  }

  function addServico() {
    setItens((v) => [...v, {
      servico_id: null, nome_servico: '', quantidade: 1, valor_unit: '',
    }]);
  }
  /** Quando o usuário digita/escolhe o nome do serviço.
   * Se bater case-insensitive com um do catálogo, herda o valor_padrão. */
  function atualizarNomeServico(idx, nome) {
    setItens((v) => v.map((it, i) => {
      if (i !== idx) return it;
      const hit = servicos.find((s) => s.nome.toLowerCase() === nome.trim().toLowerCase());
      return {
        ...it,
        servico_id: hit ? hit.id : null,
        nome_servico: nome,
        valor_unit: (it.valor_unit === '' || it.valor_unit === null) && hit
          ? Number(hit.valor_padrao)
          : it.valor_unit,
      };
    }));
  }

  const totalServicos = itens.reduce((s, i) => s + (Number(i.valor_unit) || 0) * (Number(i.quantidade) || 0), 0);
  const totalPecas = pecas.reduce((s, p) => s + (Number(p.valor_unit) || 0) * (Number(p.quantidade) || 0), 0);

  async function salvar(e) {
    e.preventDefault();
    setErro(''); setSalvando(true);
    try {
      const body = {
        km_entrada: km ? Number(km) : null,
        observacoes: obs || null,
        // Cada item envia servico_id se existir (do datalist) OU nome_servico
        // (livre — backend cria no catálogo automático).
        servicos: itens.map((i) => ({
          servico_id: i.servico_id || undefined,
          nome_servico: i.nome_servico,
          quantidade: Number(i.quantidade),
          valor_unit: Number(i.valor_unit),
        })),
        pecas: pecas.map((p) => ({
          descricao: p.descricao, quantidade: Number(p.quantidade), valor_unit: Number(p.valor_unit),
          custo_unit: custoParaApi(p.custo_unit),
        })),
        categoria_ids: categoriaIds,
        notificar_whatsapp: notificar,
      };
      if (modoCliente === 'existente') body.cliente_id = clienteId;
      else body.novo_cliente = novoCliente;

      if (modoCliente === 'novo' || modoCarro === 'novo') body.novo_carro = novoCarro;
      else body.carro_id = carroId;

      const os = await api.criarOS(body);
      limpar();
      onCriada(os);
    } catch (err) {
      setErro(err.message);
    } finally {
      setSalvando(false);
    }
  }

  const clientePronto = modoCliente === 'existente' ? !!clienteId
    : !!(novoCliente.nome && novoCliente.telefone);
  const carroPronto = (modoCliente === 'novo' || modoCarro === 'novo')
    ? !!(novoCarro.placa && novoCarro.marca && novoCarro.modelo)
    : !!carroId;

  return (
    <Modal aberto={aberto} titulo="Nova ordem de serviço" largura="max-w-3xl"
      onFechar={() => { limpar(); onFechar(); }}>
      <form onSubmit={salvar} className="space-y-4">
        {erro && <Alerta tipo="erro" onFechar={() => setErro('')}>{erro}</Alerta>}

        {/* Cliente: toggle existente/novo */}
        <div className="rounded-md border border-slate-200 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="label">Cliente</span>
            <div className="flex rounded border border-slate-300 p-0.5">
              {[['existente', 'Existente'], ['novo', 'Cadastrar novo']].map(([k, t]) => (
                <button key={k} type="button" onClick={() => setModoCliente(k)}
                  className={`rounded px-2.5 py-1 text-xs font-semibold transition
                    ${modoCliente === k ? 'bg-maninho-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                  {t}
                </button>
              ))}
            </div>
          </div>

          {modoCliente === 'existente' ? (
            <div className="space-y-2">
              <input className="input" placeholder="Buscar por nome, telefone, CPF ou nº…"
                value={buscaCliente} onChange={(e) => setBuscaCliente(e.target.value)} />
              <select className="input" value={clienteId} required
                onChange={(e) => setClienteId(e.target.value)}>
                <option value="">Selecione…</option>
                {clientes.map((c) => (
                  <option key={c.id} value={c.id}>#{c.numero_cliente} — {c.nome}</option>
                ))}
              </select>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Campo label="Nome" obrigatorio>
                <input className="input" value={novoCliente.nome} required
                  onChange={(e) => setNovoCliente({ ...novoCliente, nome: e.target.value })} />
              </Campo>
              <Campo label="Telefone" obrigatorio>
                <input className="input" value={novoCliente.telefone} required
                  placeholder="(51) 99888-7777"
                  onChange={(e) => setNovoCliente({ ...novoCliente, telefone: e.target.value })} />
              </Campo>
              <Campo label="CPF / CNPJ">
                <input className="input" value={novoCliente.cpf_cnpj}
                  onChange={(e) => setNovoCliente({ ...novoCliente, cpf_cnpj: e.target.value })} />
              </Campo>
              <Campo label="E-mail">
                <input type="email" className="input" value={novoCliente.email}
                  onChange={(e) => setNovoCliente({ ...novoCliente, email: e.target.value })} />
              </Campo>
            </div>
          )}
        </div>

        {/* Veículo */}
        <div className="rounded-md border border-slate-200 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="label">Veículo</span>
            {modoCliente === 'existente' && carros.length > 0 && (
              <div className="flex rounded border border-slate-300 p-0.5">
                {[['existente', 'Existente'], ['novo', 'Cadastrar novo']].map(([k, t]) => (
                  <button key={k} type="button" onClick={() => setModoCarro(k)}
                    className={`rounded px-2.5 py-1 text-xs font-semibold transition
                      ${modoCarro === k ? 'bg-maninho-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                    {t}
                  </button>
                ))}
              </div>
            )}
          </div>

          {(modoCliente === 'novo' || modoCarro === 'novo') ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <CampoPlaca obrigatorio valor={novoCarro.placa}
                onChange={(placa) => setNovoCarro((c) => ({ ...c, placa }))}
                onDados={(d) => setNovoCarro((c) => mesclarDadosPlaca(c, d))} />
              <SeletorMarcaModelo marca={novoCarro.marca} modelo={novoCarro.modelo} obrigatorio
                onChange={({ marca, modelo }) => setNovoCarro({ ...novoCarro, marca, modelo })} />
              <Campo label="Ano">
                <input type="number" min="1900" max="2100" className="input"
                  value={novoCarro.ano}
                  onChange={(e) => setNovoCarro({ ...novoCarro, ano: e.target.value })} />
              </Campo>
              <Campo label="Cor">
                <input className="input" value={novoCarro.cor}
                  onChange={(e) => setNovoCarro({ ...novoCarro, cor: e.target.value })} />
              </Campo>
              <Campo label="KM atual">
                <input type="number" min="0" className="input" value={novoCarro.km_atual}
                  onChange={(e) => setNovoCarro({ ...novoCarro, km_atual: e.target.value })} />
              </Campo>
            </div>
          ) : (
            <select className="input" value={carroId} required
              disabled={modoCliente === 'existente' && !clienteId}
              onChange={(e) => setCarroId(e.target.value)}>
              <option value="">
                {modoCliente === 'existente' && !clienteId ? 'Escolha o cliente antes' : 'Selecione…'}
              </option>
              {carros.map((c) => (
                <option key={c.id} value={c.id}>{c.placa} — {c.marca} {c.modelo}</option>
              ))}
            </select>
          )}
        </div>

        {categorias.length > 0 && (
          <div>
            <span className="label mb-1.5 block">O que trouxe o carro</span>
            <SeletorCategorias categorias={categorias} valor={categoriaIds} onChange={setCategoriaIds} />
            <span className="mt-1 block text-[11px] text-slate-500">Pode marcar mais de uma.</span>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Campo label="KM de entrada">
            <input type="number" min="0" className="input" value={km}
              onChange={(e) => setKm(e.target.value)} placeholder="150000" />
          </Campo>
          <Campo label="Observações">
            <input className="input" value={obs} onChange={(e) => setObs(e.target.value)}
              placeholder="Cliente relatou falha ao dar partida" />
          </Campo>
        </div>

        {/* Serviços */}
        <div className="rounded-md border border-slate-200 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="label">Serviços</span>
            <button type="button" onClick={addServico} className="btn-ghost px-2.5 py-1 text-xs">
              + Adicionar
            </button>
          </div>
          {itens.length === 0 ? (
            <p className="py-3 text-center text-xs text-slate-400">Nenhum serviço adicionado</p>
          ) : (
            <div className="space-y-2">
              <datalist id="datalist-servicos">
                {servicos.map((s) => (
                  <option key={s.id} value={s.nome}>{`R$ ${Number(s.valor_padrao).toFixed(2)}`}</option>
                ))}
              </datalist>
              {itens.map((it, idx) => (
                <div key={idx} className="flex flex-wrap items-center gap-2">
                  <input list="datalist-servicos"
                    className="input flex-1 min-w-[180px] py-1.5 text-xs"
                    placeholder="Ex: Troca de bateria (do catálogo ou novo)"
                    value={it.nome_servico}
                    onChange={(e) => atualizarNomeServico(idx, e.target.value)} />
                  <input type="number" min="1" className="input w-16 py-1.5 text-xs" value={it.quantidade}
                    onChange={(e) => setItens((v) => v.map((x, i) => (i === idx ? { ...x, quantidade: e.target.value } : x)))} />
                  <input type="number" step="0.01" min="0" className="input w-28 py-1.5 text-xs tnum"
                    placeholder="valor"
                    value={it.valor_unit}
                    onChange={(e) => setItens((v) => v.map((x, i) => (i === idx ? { ...x, valor_unit: e.target.value } : x)))} />
                  <HorasMaoDeObra onUsar={(valor) => setItens((v) => v.map((x, i) => (i === idx ? { ...x, quantidade: 1, valor_unit: valor } : x)))} />
                  <button type="button" onClick={() => setItens((v) => v.filter((_, i) => i !== idx))}
                    className="px-1.5 text-slate-400 transition hover:text-rose-600" title="Remover">✕</button>
                </div>
              ))}
              <p className="text-[11px] text-slate-500">
                Ao lançar um serviço novo (fora do catálogo), ele é cadastrado automaticamente.
              </p>
            </div>
          )}
        </div>

        {/* Peças */}
        <div className="rounded-md border border-slate-200 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="label">Peças</span>
            <button type="button"
              onClick={() => setPecas((v) => [...v, { descricao: '', quantidade: 1, valor_unit: '', custo_unit: '' }])}
              className="btn-ghost px-2.5 py-1 text-xs">+ Adicionar</button>
          </div>
          {pecas.length === 0 ? (
            <p className="py-3 text-center text-xs text-slate-400">Nenhuma peça adicionada</p>
          ) : (
            <div className="space-y-2">
              <datalist id="datalist-pecas">
                {pecasCatalogo.map((p) => (
                  <option key={p.id} value={p.nome}>{`R$ ${Number(p.valor_padrao).toFixed(2)}`}</option>
                ))}
              </datalist>
              {pecas.map((p, idx) => (
                <div key={idx} className="flex flex-wrap items-center gap-2">
                  <input list="datalist-pecas"
                    className="input flex-1 min-w-[180px] py-1.5 text-xs"
                    placeholder="Descrição da peça (do catálogo ou nova)"
                    value={p.descricao}
                    onChange={(e) => {
                      const nome = e.target.value;
                      const hit = pecasCatalogo.find(
                        (x) => x.nome.toLowerCase() === nome.trim().toLowerCase());
                      setPecas((v) => v.map((x, i) => (i === idx
                        ? { ...x, descricao: nome,
                            valor_unit: (x.valor_unit === '' || x.valor_unit == null) && hit
                              ? Number(hit.valor_padrao) : x.valor_unit }
                        : x)));
                    }} />
                  <input type="number" min="0.01" step="0.01" className="input w-16 py-1.5 text-xs" value={p.quantidade}
                    onChange={(e) => setPecas((v) => v.map((x, i) => (i === idx ? { ...x, quantidade: e.target.value } : x)))} />
                  <input type="number" step="0.01" min="0" className="input w-28 py-1.5 text-xs tnum" placeholder="venda"
                    title="Preço de venda (unitário)"
                    value={p.valor_unit}
                    onChange={(e) => setPecas((v) => v.map((x, i) => (i === idx ? { ...x, valor_unit: e.target.value } : x)))} />
                  <input type="number" step="0.01" min="0" className="input w-24 py-1.5 text-xs tnum" placeholder="custo"
                    title="Quanto a oficina pagou (unitário). Não aparece para o cliente."
                    value={p.custo_unit ?? ''}
                    onChange={(e) => setPecas((v) => v.map((x, i) => (i === idx ? { ...x, custo_unit: e.target.value } : x)))} />
                  <SugestaoPeca custo={p.custo_unit} venda={p.valor_unit}
                    onUsar={(preco) => setPecas((v) => v.map((x, i) => (i === idx ? { ...x, valor_unit: preco } : x)))} />
                  <button type="button" onClick={() => setPecas((v) => v.filter((_, i) => i !== idx))}
                    className="px-1.5 text-slate-400 transition hover:text-rose-600" title="Remover">✕</button>
                  <DicaPecaParecida nome={p.descricao} catalogo={pecasCatalogo}
                    onUsar={(hit) => setPecas((v) => v.map((x, i) => (i === idx
                      ? { ...x, descricao: hit.nome,
                          valor_unit: x.valor_unit === '' || x.valor_unit == null ? Number(hit.valor_padrao) : x.valor_unit }
                      : x)))} />
                </div>
              ))}
              <p className="text-[11px] text-slate-500">
                Ao lançar uma peça nova (fora do catálogo), ela é cadastrada automaticamente.
                O custo é opcional e só aparece aqui dentro, nunca para o cliente.
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-maninho-50 px-4 py-3">
          <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={notificar} onChange={(e) => setNotificar(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-maninho-600 focus:ring-maninho-600/30" />
            Avisar cliente pelo WhatsApp
          </label>
          <p className="tnum text-sm">
            <span className="text-slate-500">Total </span>
            <span className="font-display text-xl font-bold text-maninho-700">
              {brl(totalServicos + totalPecas)}
            </span>
          </p>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
          <button type="button" className="btn-ghost" onClick={() => { limpar(); onFechar(); }}>Cancelar</button>
          <button type="submit" className="btn-primary" disabled={salvando || !clientePronto || !carroPronto}>
            {salvando ? <><Spinner className="h-4 w-4" /> Salvando…</> : 'Abrir ordem'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------
// Modal marcar como paga
// ---------------------------------------------------------------------
function PagarOS({ os, onFechar, onPago, etapaId = null }) {
  // Cada linha é uma forma de pagamento. 1 linha = fluxo simples;
  // 2+ linhas = split (parte no PIX, parte no cartão, etc.).
  const [linhas, setLinhas] = useState([{ forma: 'dinheiro', valor: '' }]);
  const [pagoEm, setPagoEm] = useState(hojeISO());
  const [notificarRecibo, setNotificarRecibo] = useState(false);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [salvando, setSalvando] = useState(false);
  // Sinais já recebidos: o fechamento cobra só o restante (total − adiantado).
  const [adiantado, setAdiantado] = useState(0);

  useEffect(() => {
    if (!os) return;
    const total = Number(os.valor_total || 0);
    setLinhas([{ forma: 'dinheiro', valor: total ? String(total) : '' }]);
    setAdiantado(0);
    setPagoEm(hojeISO()); setNotificarRecibo(false);
    setErro(''); setAviso('');
    api.adiantamentosOS(os.id).then((lista) => {
      const soma = lista.reduce((s, a) => s + Number(a.valor), 0);
      setAdiantado(soma);
      const resta = Math.max(0, Number((total - soma).toFixed(2)));
      setLinhas([{ forma: 'dinheiro', valor: resta ? String(resta) : '' }]);
    }).catch(() => {});
  }, [os?.id]);

  if (!os) return null;

  const total = Number(os.valor_total || 0);
  const restante = Math.max(0, Number((total - adiantado).toFixed(2)));
  const quitadaPeloSinal = adiantado > 0 && restante === 0;
  const split = linhas.length > 1;
  const totalPago = linhas.reduce((s, l) => s + (Number(l.valor) || 0), 0);
  const diferenca = totalPago - restante;

  // Com exatamente 2 formas, mexer no valor da primeira preenche a segunda
  // com o que falta — o caso comum "parte no PIX, resto no cartão".
  const setLinha = (i, campo, val) =>
    setLinhas((ls) => {
      const novas = ls.map((l, j) => (j === i ? { ...l, [campo]: val } : l));
      if (campo === 'valor' && i === 0 && novas.length === 2) {
        const resto = Number((restante - (Number(val) || 0)).toFixed(2));
        novas[1] = { ...novas[1], valor: resto > 0 ? String(resto) : '' };
      }
      return novas;
    });
  const addLinha = () =>
    setLinhas((ls) => {
      if (ls.length >= 5) return ls;
      const jaLancado = ls.reduce((s, l) => s + (Number(l.valor) || 0), 0);
      const resto = Number((restante - jaLancado).toFixed(2));
      return [...ls, { forma: 'pix', valor: resto > 0 ? String(resto) : '' }];
    });
  // Atalho "dividir em 2": metade em cada forma, ajustável depois.
  const dividirEmDois = () => {
    const metade = Math.round((restante / 2) * 100) / 100;
    setLinhas((ls) => [
      { ...ls[0], valor: String(metade) },
      { forma: ls[0].forma === 'pix' ? 'cartao_credito' : 'pix', valor: String(Number((restante - metade).toFixed(2))) },
    ]);
  };
  const removeLinha = (i) =>
    setLinhas((ls) => (ls.length <= 1 ? ls : ls.filter((_, j) => j !== i)));

  async function salvar(e) {
    e.preventDefault();
    setErro(''); setAviso('');

    if (!quitadaPeloSinal) {
      for (const l of linhas) {
        if (!(Number(l.valor) > 0)) {
          setErro('Cada forma de pagamento precisa de um valor maior que zero.');
          return;
        }
      }
    }

    setSalvando(true);
    // Quitada pelo sinal → fecha com valor 0 (nada novo entra no caixa).
    // 1 forma → mantém o payload antigo (forma_pagamento + valor_pago).
    // 2+ formas → manda o array `pagamentos` (o backend prioriza ele).
    const payload = quitadaPeloSinal
      ? { forma_pagamento: linhas[0].forma, valor_pago: 0, pago_em: pagoEm }
      : split
        ? { pagamentos: linhas.map((l) => ({ forma: l.forma, valor: Number(l.valor) })), pago_em: pagoEm }
        : { forma_pagamento: linhas[0].forma, valor_pago: Number(linhas[0].valor), pago_em: pagoEm };
    try {
      // Vindo do Kanban (etapaId), move pra etapa E dá baixa; senão só muda
      // o status. Nos dois casos o backend registra o pagamento igual.
      const atualizada = etapaId
        ? await api.mudarEtapaOS(os.id, etapaId, { ...payload, notificar_whatsapp: notificarRecibo })
        : await api.mudarStatus(os.id, 'paga', notificarRecibo, payload);
      if (notificarRecibo && atualizada.whatsapp && !atualizada.whatsapp.enviado) {
        setAviso(`Pagamento registrado. Recibo por WhatsApp não foi enviado: ${atualizada.whatsapp.motivo}`);
        // não fecha — dá tempo do usuário ler o aviso
        return;
      }
      onPago(atualizada);
    } catch (err) {
      setErro(err.message);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal aberto={!!os} titulo={`Baixar pagamento — OS nº ${os.numero_os}`}
      largura="max-w-md" onFechar={onFechar}>
      <form onSubmit={salvar} className="space-y-4">
        {erro && <Alerta tipo="erro" onFechar={() => setErro('')}>{erro}</Alerta>}
        {aviso && <Alerta tipo="aviso" onFechar={() => { setAviso(''); onPago(os); }}>{aviso}</Alerta>}

        {adiantado > 0 ? (
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-md bg-slate-50 p-2">
              <p className="text-[11px] text-slate-500">Total da OS</p>
              <p className="tnum text-sm font-semibold text-slate-700">{brl(total)}</p>
            </div>
            <div className="rounded-md bg-emerald-50 p-2">
              <p className="text-[11px] text-slate-500">Adiantado</p>
              <p className="tnum text-sm font-semibold text-emerald-700">− {brl(adiantado)}</p>
            </div>
            <div className="rounded-md bg-maninho-50 p-2">
              <p className="text-[11px] text-slate-500">A receber</p>
              <p className="numero text-lg text-maninho-700">{brl(restante)}</p>
            </div>
          </div>
        ) : (
          <div className="rounded-md bg-maninho-50 p-3 text-center">
            <p className="text-xs text-slate-500">Total da OS</p>
            <p className="numero text-2xl text-maninho-700">{brl(total)}</p>
          </div>
        )}

        {quitadaPeloSinal ? (
          <Alerta tipo="sucesso">
            O adiantamento já cobre o total da OS. Confirme para dar baixa sem novo recebimento.
          </Alerta>
        ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="label">{split ? 'Formas de pagamento' : 'Forma de pagamento'}</p>
            {!split && restante > 0 && (
              <button type="button" onClick={dividirEmDois}
                className="text-xs font-semibold text-maninho-600 hover:underline">
                Dividir em 2 formas
              </button>
            )}
          </div>
          {linhas.map((l, i) => (
            <div key={i} className="flex items-center gap-2">
              <select className="input flex-1" value={l.forma}
                onChange={(e) => setLinha(i, 'forma', e.target.value)}>
                {FORMAS_PAGAMENTO.map((f) => (
                  <option key={f.valor} value={f.valor}>{f.rotulo}</option>
                ))}
              </select>
              <input type="number" step="0.01" min="0" required
                className="input tnum w-32" placeholder="0,00" value={l.valor}
                onChange={(e) => setLinha(i, 'valor', e.target.value)} />
              {linhas.length > 1 && (
                <button type="button" onClick={() => removeLinha(i)}
                  className="rounded px-2 py-1 text-rose-600 hover:bg-rose-50" title="Remover forma">
                  ✕
                </button>
              )}
            </div>
          ))}
          {split && linhas.length < 5 && (
            <button type="button" onClick={addLinha}
              className="text-xs font-semibold text-maninho-600 hover:underline">
              + Adicionar outra forma de pagamento
            </button>
          )}
        </div>
        )}

        {split && (
          <div className="flex items-center justify-between rounded-md bg-slate-50 px-3 py-2 text-sm">
            <span className="text-slate-500">Total recebido</span>
            <span className={`tnum font-bold ${Math.abs(diferenca) < 0.005 ? 'text-emerald-700' : 'text-slate-800'}`}>
              {brl(totalPago)}
            </span>
          </div>
        )}
        {split && Math.abs(diferenca) > 0.005 && (
          <Alerta tipo="aviso">
            {diferenca > 0
              ? `Recebido ${brl(diferenca)} a mais que o valor a receber.`
              : `Pagamento parcial: faltam ${brl(Math.abs(diferenca))}. O saldo fica em aberto.`}
          </Alerta>
        )}

        <Campo label="Data" obrigatorio>
          <input type="date" className="input" value={pagoEm} required
            onChange={(e) => setPagoEm(e.target.value)} />
        </Campo>

        <label className="flex cursor-pointer items-center gap-2 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          <input type="checkbox" checked={notificarRecibo}
            onChange={(e) => setNotificarRecibo(e.target.checked)}
            className="h-4 w-4 rounded border-emerald-300 text-emerald-600 focus:ring-emerald-600/30" />
          Enviar recibo por WhatsApp ao cliente
        </label>

        {!split && !quitadaPeloSinal && (
          <p className="text-xs text-slate-500">
            Valor menor que o total é aceito (pagamento parcial). O saldo fica em aberto na OS.
          </p>
        )}

        <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
          <button type="button" className="btn-ghost" onClick={onFechar}>Cancelar</button>
          <button type="submit" className="btn-ouro" disabled={salvando}>
            {salvando ? <><Spinner className="h-4 w-4" /> Salvando…</> : 'Confirmar pagamento'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------
// Kanban: colunas = etapas (por oficina), cards arrastáveis
// ---------------------------------------------------------------------

/**
 * Dias que a OS está parada na etapa atual (pro SLA visual).
 * OS finalizada ou paga já saiu da oficina: não conta como parada.
 */
function diasNaEtapa(o) {
  if (o.status === 'finalizada' || o.status === 'paga' || o.status === 'negada') return 0;
  if (!o.etapa_entrou_em) return 0;
  const ms = Date.now() - new Date(o.etapa_entrou_em).getTime();
  return Math.max(0, Math.floor(ms / 86400000));
}

// Faixas de SLA: 3+ dias amarelo, 7+ dias vermelho. Só sinal visual.
function slaCard(dias) {
  if (dias >= 7) return { borda: 'border-l-rose-500',   badge: 'bg-rose-100 text-rose-700' };
  if (dias >= 3) return { borda: 'border-l-amber-500',  badge: 'bg-amber-100 text-amber-700' };
  return { borda: 'border-l-transparent', badge: '' };
}

function CardKanban({ o, onCard, onDragStart, onDragEnd }) {
  const dias = diasNaEtapa(o);
  const sla = slaCard(dias);
  return (
    <div draggable
      onDragStart={(e) => onDragStart(e, o)}
      onDragEnd={onDragEnd}
      onClick={() => onCard(o)}
      className={`group cursor-grab overflow-hidden rounded-md border border-slate-200 border-l-[3px] bg-white text-left shadow-sm transition hover:-translate-y-px hover:border-maninho-400 hover:shadow-md active:cursor-grabbing ${sla.borda}`}>
      {o.foto_id && (
        <AnexoImg id={o.foto_id} alt={`Foto OS ${o.numero_os}`}
          className="h-28 w-full object-cover" />
      )}
      <div className="p-2.5">
        <div className="flex items-center justify-between">
          <span className="tnum text-[11px] font-bold text-maninho-600">#{o.numero_os}</span>
          <span className="tnum text-xs font-semibold text-slate-700">{brl(o.valor_total)}</span>
        </div>
        <p className="mt-1 truncate text-xs font-semibold text-slate-800">{o.cliente_nome}</p>
        <p className="truncate font-mono text-[11px] text-slate-500">{o.placa}</p>
        <p className="truncate text-[10px] text-slate-400">{o.marca} {o.modelo}</p>
        <ChipsCategorias categorias={o.categorias} className="mt-1" />
        {(o.checklist_incompleto || dias >= 3) && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {dias >= 3 && (
              <span className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide ${sla.badge}`}>
                {dias}d parado
              </span>
            )}
            {o.checklist_incompleto && (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-slate-500"
                title="Checklist de inspeção não finalizado">
                ✓ checklist
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Kanban com drag-and-drop nativo (mesmo padrão do Followup). Colunas
 * vêm das etapas da oficina. Soltar numa etapa que mapeia 'paga' abre o
 * modal de pagamento; 'finalizada' abre o de finalizar (opt-in WhatsApp);
 * as demais só movem o card.
 */
// Larguras das colunas do Kanban (classes Tailwind fixas p/ o JIT compilar).
const LARGURA_COLUNA = {
  compacto: 'w-48',   // 192px
  normal:   'w-64',   // 256px
  largo:    'w-80',   // 320px
};

function KanbanOS({ etapas, ordens, carregando, largura = 'normal', onCard,
  onPagarEtapa, onFinalizarEtapa, onRecarregar, onErro }) {
  const [arrastando, setArrastando] = useState(null);
  const [colunaAlvo, setColunaAlvo] = useState(null);
  const larguraCol = LARGURA_COLUNA[largura] || LARGURA_COLUNA.normal;

  function onDragStart(e, o) {
    setArrastando(o);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', o.id); // Firefox exige setData
  }
  function onDragEnd() { setArrastando(null); setColunaAlvo(null); }
  function onDragOverColuna(e, etapaId) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (colunaAlvo !== etapaId) setColunaAlvo(etapaId);
  }
  async function onDropColuna(e, etapa) {
    e.preventDefault();
    setColunaAlvo(null);
    const o = arrastando;
    setArrastando(null);
    if (!o || o.etapa_id === etapa.id) return;

    // Etapa que muda o status financeiro pede confirmação/dados no front.
    if (etapa.status_ao_entrar === 'paga' && o.status !== 'paga') {
      onPagarEtapa(o, etapa.id); return;
    }
    if (etapa.status_ao_entrar === 'finalizada' && o.status !== 'finalizada') {
      onFinalizarEtapa(o, etapa.id); return;
    }
    try {
      await api.mudarEtapaOS(o.id, etapa.id);
      onRecarregar();
    } catch (err) { onErro(err.message); }
  }

  if (carregando || !ordens) {
    return (
      <div className="flex gap-3 overflow-x-auto pb-2">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className={`h-64 flex-shrink-0 ${larguraCol}`} />)}
      </div>
    );
  }
  if (!etapas.length) {
    return (
      <div className="card p-6">
        <Vazio titulo="Nenhuma etapa configurada"
          descricao="Crie as colunas do Kanban em Configurações → Etapas do Kanban." />
      </div>
    );
  }

  return (
    <div className="flex gap-3 overflow-x-auto pb-2">
      {etapas.map((etapa) => {
        const osDaEtapa = ordens.filter((o) => o.etapa_id === etapa.id);
        const alvo = colunaAlvo === etapa.id;
        return (
          <div key={etapa.id}
            onDragOver={(e) => onDragOverColuna(e, etapa.id)}
            onDragLeave={() => colunaAlvo === etapa.id && setColunaAlvo(null)}
            onDrop={(e) => onDropColuna(e, etapa)}
            style={{ borderTopColor: etapa.cor || '#cbd5e1' }}
            className={`flex-shrink-0 ${larguraCol} rounded-md border-t-4 bg-slate-50/60 p-2 transition
              ${alvo ? 'ring-2 ring-maninho-500 bg-maninho-50' : ''}`}>
            <div className="mb-2 flex items-center justify-between px-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                {etapa.nome}
              </p>
              <span className="tnum rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 shadow-sm">
                {osDaEtapa.length}
              </span>
            </div>
            {osDaEtapa.length === 0 ? (
              <p className="rounded border border-dashed border-slate-300 py-6 text-center text-[10px] text-slate-400">
                {alvo ? 'soltar aqui' : 'vazio'}
              </p>
            ) : (
              <div className="space-y-2">
                {osDaEtapa.map((o) => (
                  <CardKanban key={o.id} o={o} onCard={onCard}
                    onDragStart={onDragStart} onDragEnd={onDragEnd} />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// Modal de finalizar via Kanban: pergunta se avisa o cliente (opt-in).
function FinalizarEtapaModal({ dados, onFechar, onFeito, onErro }) {
  const [avisar, setAvisar] = useState(false);
  const [salvando, setSalvando] = useState(false);
  useEffect(() => { setAvisar(false); }, [dados?.os?.id]);
  if (!dados) return null;
  const { os, etapaId } = dados;

  async function confirmar() {
    setSalvando(true);
    try {
      const atualizada = await api.mudarEtapaOS(os.id, etapaId, { notificar_whatsapp: avisar });
      onFeito(atualizada);
    } catch (e) { onErro(e.message); onFechar(); }
    finally { setSalvando(false); }
  }

  return (
    <Modal aberto={!!dados} titulo={`Finalizar OS nº ${os.numero_os}`}
      largura="max-w-md" onFechar={onFechar}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          O veículo {os.marca} {os.modelo} ({os.placa}) será marcado como pronto.
        </p>
        <label className="flex cursor-pointer items-center gap-2 rounded-md bg-marca-100/40 px-3 py-2 text-sm text-slate-700">
          <input type="checkbox" checked={avisar} onChange={(e) => setAvisar(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-maninho-600 focus:ring-maninho-600/30" />
          Avisar o cliente pelo WhatsApp que está pronto
        </label>
        <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
          <button type="button" className="btn-ghost" onClick={onFechar}>Cancelar</button>
          <button type="button" className="btn-primary" onClick={confirmar} disabled={salvando}>
            {salvando ? <><Spinner className="h-4 w-4" /> Finalizando…</> : 'Finalizar'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------
// Modal detalhe da OS
// ---------------------------------------------------------------------
function DetalheOS({ os, onFechar, onMudou, onPagar, onExcluida }) {
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [servicos, setServicos] = useState([]);
  const [novoSvc, setNovoSvc] = useState({ servico_id: '', nome_servico: '', quantidade: 1, valor_unit: '' });
  const [novaPeca, setNovaPeca] = useState({ descricao: '', quantidade: 1, valor_unit: '', custo_unit: '' });
  const [addAberto, setAddAberto] = useState(null); // 'servico' | 'peca' | null
  // Edição inline de um item já lançado (serviço ou peça).
  // Guarda tipo + id + valores em edição — só uma linha por vez.
  const [editandoItem, setEditandoItem] = useState(null);
  const [fotos, setFotos] = useState([]);
  const [enviandoFoto, setEnviandoFoto] = useState(false);
  const [previewFoto, setPreviewFoto] = useState(null);
  const inputFileRef = useRef(null);

  // OS pagas continuam editáveis pra corrigir mistake de digitação —
  // se o dono cobrou/lançou errado, poder ajustar depois é mais útil
  // do que travar "por ser fiscal". O botão de excluir OS paga
  // continua bloqueado (registro histórico não some).
  const editavel = !!os;
  const foiPaga = os && os.status === 'paga';

  const [pecasCatalogo, setPecasCatalogo] = useState([]);
  const [editPag, setEditPag] = useState(false);
  const [pagEdit, setPagEdit] = useState(null);
  // Finalizar OS: pergunta se avisa o cliente pelo WhatsApp. Padrão NÃO —
  // nenhuma mensagem sai sem o dono marcar explicitamente.
  const [finalizarAberto, setFinalizarAberto] = useState(false);
  const [avisarFinal, setAvisarFinal] = useState(false);
  // Edição inline do cliente e do carro vinculados à OS.
  // Carrega sob demanda pra ter todos os campos (o SELECT_OS só expõe alguns).
  const [clienteEditando, setClienteEditando] = useState(null);
  const [carroEditando, setCarroEditando] = useState(null);
  // Sinais/adiantamentos dessa OS. Entram no fluxo de caixa na data
  // que foram recebidos, sem esperar a OS virar 'paga'.
  const [adiantamentos, setAdiantamentos] = useState([]);
  const [novoAdiant, setNovoAdiant] = useState({ valor: '', forma: 'pix', recebido_em: hojeISO() });
  const [addAdiantAberto, setAddAdiantAberto] = useState(false);
  // Modal pra editar km/observações/desconto da OS.
  const [dadosOSAberto, setDadosOSAberto] = useState(false);
  const [dadosOS, setDadosOS] = useState({ km_entrada: '', observacoes: '', desconto: '' });

  function abrirEditarDados() {
    setDadosOS({
      km_entrada: os.km_entrada != null ? String(os.km_entrada) : '',
      observacoes: os.observacoes || '',
      desconto: os.desconto != null ? String(os.desconto) : '',
    });
    setDadosOSAberto(true);
  }
  async function salvarDadosOS() {
    setErro('');
    try {
      const atualizada = await api.atualizarOS(os.id, {
        km_entrada: dadosOS.km_entrada === '' ? null : Number(dadosOS.km_entrada),
        observacoes: dadosOS.observacoes || null,
        desconto: dadosOS.desconto === '' ? null : Number(dadosOS.desconto),
      });
      setDadosOSAberto(false);
      onMudou(atualizada);
    } catch (e) { setErro(e.message); }
  }

  // Reabrir OS paga → volta pra 'finalizada' pra permitir ajustes e
  // depois refechar. Backend agora aceita esse fluxo.
  async function reabrirOS() {
    if (!confirm(`Reabrir a OS nº ${os.numero_os}?\nElá volta pra "Finalizada" e o pagamento fica preservado. Você pode ajustar itens/valores e marcar como paga de novo depois.`)) return;
    setCarregando(true); setErro('');
    try {
      const atualizada = await api.mudarStatus(os.id, 'finalizada', false);
      onMudou(atualizada);
    } catch (e) { setErro(e.message); }
    finally { setCarregando(false); }
  }

  useEffect(() => {
    if (!os) { setAdiantamentos([]); return; }
    api.adiantamentosOS(os.id).then(setAdiantamentos).catch(() => setAdiantamentos([]));
  }, [os?.id]);

  const totalAdiantado = adiantamentos.reduce((s, a) => s + Number(a.valor), 0);

  async function adicionarAdiantamento() {
    if (!novoAdiant.valor || Number(novoAdiant.valor) <= 0) return;
    setCarregando(true); setErro('');
    try {
      await api.darAdiantamento(os.id, {
        valor: Number(novoAdiant.valor),
        forma: novoAdiant.forma,
        recebido_em: novoAdiant.recebido_em || undefined,
      });
      setNovoAdiant({ valor: '', forma: 'pix', recebido_em: hojeISO() });
      setAddAdiantAberto(false);
      const nova = await api.adiantamentosOS(os.id);
      setAdiantamentos(nova);
    } catch (e) { setErro(e.message); }
    finally { setCarregando(false); }
  }

  async function removerAdiantamento(aid) {
    if (!confirm('Remover este adiantamento?')) return;
    setCarregando(true); setErro('');
    try {
      await api.removerAdiantamento(os.id, aid);
      setAdiantamentos((l) => l.filter((x) => x.id !== aid));
    } catch (e) { setErro(e.message); }
    finally { setCarregando(false); }
  }

  async function abrirEditarCliente() {
    setErro('');
    try { setClienteEditando(await api.cliente(os.cliente_id)); }
    catch (e) { setErro(e.message); }
  }
  async function abrirEditarCarro() {
    setErro('');
    try { setCarroEditando(await api.carro(os.carro_id)); }
    catch (e) { setErro(e.message); }
  }

  useEffect(() => {
    if (!os || !editavel) return;
    Promise.all([api.servicos(), api.pecas()])
      .then(([s, p]) => { setServicos(s); setPecasCatalogo(p); })
      .catch(() => {});
  }, [os?.id, editavel]);

  useEffect(() => {
    if (!editPag || !os) return;
    setPagEdit({
      valor_pago: os.valor_pago != null ? String(os.valor_pago) : String(os.valor_total || ''),
      pago_em: os.paga_em ? String(os.paga_em).slice(0, 10) : hojeISO(),
      forma_pagamento: os.forma_pagamento || 'dinheiro',
    });
  }, [editPag, os?.id]);

  async function salvarPagamento() {
    setCarregando(true); setErro('');
    try {
      const atualizada = await api.atualizarOS(os.id, {
        valor_pago: pagEdit.valor_pago === '' ? null : Number(pagEdit.valor_pago),
        pago_em: pagEdit.pago_em || null,
        forma_pagamento: pagEdit.forma_pagamento || null,
      });
      setEditPag(false);
      onMudou(atualizada);
    } catch (e) { setErro(e.message); }
    finally { setCarregando(false); }
  }

  useEffect(() => {
    if (!os) return;
    api.anexosDaOS(os.id).then(setFotos).catch(() => setFotos([]));
  }, [os?.id]);

  async function enviarFoto(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErro(''); setEnviandoFoto(true);
    try {
      await api.enviarAnexoOS(os.id, file);
      const atualizada = await api.anexosDaOS(os.id);
      setFotos(atualizada);
    } catch (err) {
      setErro(`Foto não enviada: ${err.message}`);
    } finally {
      setEnviandoFoto(false);
      if (inputFileRef.current) inputFileRef.current.value = '';
    }
  }

  async function removerFoto(anexoId) {
    if (!confirm('Remover esta foto?')) return;
    try {
      await api.removerAnexo(anexoId);
      setFotos((f) => f.filter((x) => x.id !== anexoId));
    } catch (err) { setErro(err.message); }
  }

  if (!os) return null;

  async function mudar(status) {
    if (status === 'paga') { onPagar(os); return; }
    // Finalizar abre o modal com o checkbox de aviso ao cliente.
    if (status === 'finalizada') { setAvisarFinal(false); setFinalizarAberto(true); return; }
    setCarregando(true); setErro(''); setAviso('');
    try {
      // Nenhuma mudança de status envia WhatsApp automaticamente.
      const atualizada = await api.mudarStatus(os.id, status, false);
      onMudou(atualizada);
    } catch (e) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }

  async function confirmarFinalizar() {
    setCarregando(true); setErro(''); setAviso('');
    try {
      const atualizada = await api.mudarStatus(os.id, 'finalizada', avisarFinal);
      if (avisarFinal && atualizada.whatsapp && !atualizada.whatsapp.enviado) {
        setAviso(`OS finalizada, mas o aviso por WhatsApp não foi enviado: ${atualizada.whatsapp.motivo}`);
      }
      setFinalizarAberto(false);
      onMudou(atualizada);
    } catch (e) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }

  async function abrirOrcamento() {
    setErro(''); setAviso('');
    // A aba precisa abrir no clique; depois do fetch o navegador bloqueia.
    const aba = window.open('', '_blank');
    try {
      await api.abrirOrcamento(os.id, aba);
    } catch (e) {
      aba?.close();
      setErro(e.message);
    }
  }

  async function enviarOrcamento() {
    if (!confirm(`Enviar o orçamento de ${brl(os.valor_total)} no WhatsApp de ${os.cliente_nome} (${telefone(os.cliente_telefone)})?`)) return;
    setCarregando(true); setErro(''); setAviso('');
    try {
      await api.enviarOrcamento(os.id);
      setAviso(`Orçamento enviado no WhatsApp de ${os.cliente_nome}.`);
    } catch (e) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }

  async function adicionarServico() {
    if (!novoSvc.servico_id && !novoSvc.nome_servico) return;
    setCarregando(true); setErro('');
    try {
      const atualizada = await api.addServicoOS(os.id, {
        servico_id: novoSvc.servico_id || undefined,
        nome_servico: novoSvc.nome_servico,
        quantidade: Number(novoSvc.quantidade) || 1,
        valor_unit: novoSvc.valor_unit === '' ? undefined : Number(novoSvc.valor_unit),
      });
      setNovoSvc({ servico_id: '', nome_servico: '', quantidade: 1, valor_unit: '' });
      setAddAberto(null);
      onMudou(atualizada);
    } catch (e) { setErro(e.message); }
    finally { setCarregando(false); }
  }

  async function adicionarPeca() {
    if (!novaPeca.descricao) return;
    setCarregando(true); setErro('');
    try {
      const atualizada = await api.addPecaOS(os.id, {
        descricao: novaPeca.descricao,
        quantidade: Number(novaPeca.quantidade) || 1,
        valor_unit: Number(novaPeca.valor_unit) || 0,
        custo_unit: custoParaApi(novaPeca.custo_unit),
      });
      setNovaPeca({ descricao: '', quantidade: 1, valor_unit: '', custo_unit: '' });
      setAddAberto(null);
      onMudou(atualizada);
    } catch (e) { setErro(e.message); }
    finally { setCarregando(false); }
  }

  function iniciarEdicaoServico(s) {
    setEditandoItem({
      tipo: 'servico', id: s.id,
      nome_servico: s.nome_servico,
      quantidade: String(s.quantidade),
      valor_unit: String(s.valor_unit),
    });
  }
  function iniciarEdicaoPeca(p) {
    setEditandoItem({
      tipo: 'peca', id: p.id,
      descricao: p.descricao,
      quantidade: String(p.quantidade),
      valor_unit: String(p.valor_unit),
      custo_unit: p.custo_unit == null ? '' : String(p.custo_unit),
    });
  }

  async function salvarEdicaoItem() {
    if (!editandoItem) return;
    setCarregando(true); setErro('');
    try {
      const patch = {
        quantidade: Number(editandoItem.quantidade),
        valor_unit: Number(editandoItem.valor_unit),
      };
      let atualizada;
      if (editandoItem.tipo === 'servico') {
        patch.nome_servico = editandoItem.nome_servico;
        atualizada = await api.atualizarServicoOS(os.id, editandoItem.id, patch);
      } else {
        patch.descricao = editandoItem.descricao;
        patch.custo_unit = custoParaApi(editandoItem.custo_unit);
        atualizada = await api.atualizarPecaOS(os.id, editandoItem.id, patch);
      }
      setEditandoItem(null);
      onMudou(atualizada);
    } catch (e) { setErro(e.message); }
    finally { setCarregando(false); }
  }

  async function removerItem(tipo, itemId) {
    if (!confirm('Remover este item?')) return;
    setCarregando(true); setErro('');
    try {
      const atualizada = tipo === 'servico'
        ? await api.removerServicoOS(os.id, itemId)
        : await api.removerPecaOS(os.id, itemId);
      onMudou(atualizada);
    } catch (e) { setErro(e.message); }
    finally { setCarregando(false); }
  }

  function atualizarNomeNovoSvc(nome) {
    const hit = servicos.find((x) => x.nome.toLowerCase() === nome.trim().toLowerCase());
    setNovoSvc((v) => ({
      ...v,
      servico_id: hit ? hit.id : '',
      nome_servico: nome,
      valor_unit: (v.valor_unit === '' || v.valor_unit == null) && hit
        ? String(hit.valor_padrao) : v.valor_unit,
    }));
  }

  return (
    <Modal aberto={!!os} largura="max-w-2xl" onFechar={onFechar}
      titulo={`Ordem nº ${os.numero_os}`}>
      <div className="space-y-4">
        {erro && <Alerta tipo="erro" onFechar={() => setErro('')}>{erro}</Alerta>}
        {aviso && <Alerta tipo="aviso" onFechar={() => setAviso('')}>{aviso}</Alerta>}

        <div className="flex flex-wrap items-center gap-3">
          <Badge status={os.status} />
          <span className="text-xs text-slate-500">
            Aberta em {dataHora(os.aberta_em)}
            {os.criado_por_nome && <> · por <b className="text-slate-700">{os.criado_por_nome}</b></>}
          </span>
          <button type="button" onClick={abrirEditarDados}
            className="ml-auto rounded bg-maninho-50 px-2.5 py-1 text-[11px] font-semibold text-maninho-700 hover:bg-maninho-100"
            title="Editar KM, observações e desconto">
            ✎ Editar dados
          </button>
          {foiPaga && (
            <button type="button" onClick={reabrirOS} disabled={carregando}
              className="rounded bg-ouro-100 px-2.5 py-1 text-[11px] font-semibold text-ouro-800 hover:bg-ouro-200 disabled:opacity-50"
              title="Voltar OS pra 'Finalizada' pra ajustar itens e refechar depois">
              ↶ Reabrir OS
            </button>
          )}
          <a href={`#/os/${os.id}/imprimir`} target="_blank" rel="noopener"
            className="rounded bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
            title={os.status === 'paga' ? 'Imprimir recibo' : 'Imprimir OS para o cliente assinar'}>
            🖨 {os.status === 'paga' ? 'Recibo' : 'Imprimir'}
          </a>
          {['aberta', 'em_andamento'].includes(os.status) && (
            <>
              <button type="button" onClick={abrirOrcamento} disabled={carregando}
                className="rounded bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-50"
                title="Abrir o orçamento em PDF">
                📄 Orçamento
              </button>
              <button type="button" onClick={enviarOrcamento} disabled={carregando}
                className="rounded bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                title="Mandar o PDF do orçamento no WhatsApp do cliente">
                📲 Enviar orçamento
              </button>
            </>
          )}
          {os.paga_em && (
            <span className="text-xs text-emerald-700">
              · Paga em {data(os.paga_em)} ·{' '}
              {os.pagamentos && os.pagamentos.length > 1
                ? os.pagamentos.map((p) => `${rotuloForma(p.forma)} ${brl(p.valor)}`).join(' + ')
                : <>
                    {rotuloForma(os.forma_pagamento)}
                    {os.valor_pago && Number(os.valor_pago) !== Number(os.valor_total)
                      ? ` (${brl(os.valor_pago)})` : ''}
                  </>}
              <button type="button" onClick={() => setEditPag((v) => !v)}
                className="ml-2 text-[11px] font-semibold text-maninho-600 hover:underline">
                {editPag ? 'cancelar edição' : 'editar pagamento'}
              </button>
            </span>
          )}
        </div>

        <div className="grid gap-4 rounded-md bg-slate-50 p-4 sm:grid-cols-2">
          <div>
            <div className="flex items-center justify-between">
              <p className="label">Cliente</p>
              <button type="button" onClick={abrirEditarCliente}
                className="text-[11px] font-semibold text-maninho-600 hover:underline"
                title="Corrigir dados do cliente">
                ✎ Editar
              </button>
            </div>
            <p className="text-sm font-semibold text-slate-800">{os.cliente_nome}</p>
            <p className="text-xs text-slate-500">{telefone(os.cliente_telefone)}</p>
          </div>
          <div>
            <div className="flex items-center justify-between">
              <p className="label">Veículo</p>
              <button type="button" onClick={abrirEditarCarro}
                className="text-[11px] font-semibold text-maninho-600 hover:underline"
                title="Corrigir dados do veículo">
                ✎ Editar
              </button>
            </div>
            <p className="text-sm font-semibold text-slate-800">
              {os.marca} {os.modelo} {os.ano ? `· ${os.ano}` : ''}
            </p>
            <p className="font-mono text-xs text-slate-500">
              {os.placa}{os.km_entrada ? ` · ${Number(os.km_entrada).toLocaleString('pt-BR')} km` : ''}
            </p>
            {os.cambio && (
              <span className="mt-1 inline-flex rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-700">
                Câmbio {os.cambio}
              </span>
            )}
          </div>
        </div>

        <CategoriasDaOS os={os} onMudou={onMudou} />

        {os.observacoes && (
          <div className="rounded-md border-l-2 border-ouro-500 bg-ouro-100/40 px-3 py-2">
            <p className="label mb-0.5">Observações</p>
            <p className="text-sm text-slate-700">{os.observacoes}</p>
          </div>
        )}

        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="label">Serviços</p>
            {editavel && addAberto !== 'servico' && (
              <button onClick={() => setAddAberto('servico')} className="btn-ghost px-2.5 py-1 text-xs">
                + Adicionar
              </button>
            )}
          </div>
          {os.servicos?.length ? (
            <table className="w-full">
              <tbody className="divide-y divide-slate-100">
                {os.servicos.map((s) => {
                  const emEdicao = editandoItem?.tipo === 'servico' && editandoItem.id === s.id;
                  if (emEdicao) {
                    return (
                      <tr key={s.id} className="bg-maninho-50/60">
                        <td className="py-2 pr-2">
                          <input className="input w-full py-1 text-xs"
                            value={editandoItem.nome_servico}
                            onChange={(e) => setEditandoItem((v) => ({ ...v, nome_servico: e.target.value }))} />
                        </td>
                        <td className="py-2 text-right">
                          <div className="inline-flex items-center gap-1">
                            <input type="number" min="1" className="input w-14 py-1 text-xs"
                              value={editandoItem.quantidade}
                              onChange={(e) => setEditandoItem((v) => ({ ...v, quantidade: e.target.value }))} />
                            <span className="text-xs text-slate-500">×</span>
                            <input type="number" step="0.01" min="0" className="input w-24 py-1 text-xs tnum"
                              value={editandoItem.valor_unit}
                              onChange={(e) => setEditandoItem((v) => ({ ...v, valor_unit: e.target.value }))} />
                            <HorasMaoDeObra onUsar={(valor) => setEditandoItem((v) => ({ ...v, quantidade: 1, valor_unit: String(valor) }))} />
                          </div>
                        </td>
                        <td className="w-auto py-2 pl-2 text-right" colSpan={2}>
                          <button onClick={salvarEdicaoItem} disabled={carregando}
                            className="btn-primary px-2 py-1 text-xs">Salvar</button>
                          <button onClick={() => setEditandoItem(null)}
                            className="btn-ghost ml-1 px-2 py-1 text-xs">Cancelar</button>
                        </td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={s.id}>
                      <td className="py-2 text-sm text-slate-700">{s.nome_servico}</td>
                      <td className="py-2 text-right text-xs text-slate-500">
                        {s.quantidade}× {brl(s.valor_unit)}
                      </td>
                      <td className="tnum w-24 py-2 text-right text-sm font-semibold">{brl(s.valor_total)}</td>
                      {editavel && (
                        <td className="w-16 py-2 text-right">
                          <button onClick={() => iniciarEdicaoServico(s)} disabled={carregando}
                            className="px-1.5 text-slate-400 hover:text-maninho-700" title="Editar">✎</button>
                          <button onClick={() => removerItem('servico', s.id)} disabled={carregando}
                            className="px-1.5 text-slate-400 hover:text-rose-600" title="Remover">✕</button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : <p className="text-sm text-slate-400">{os.servicos ? 'Nenhum serviço lançado' : 'Carregando…'}</p>}

          {editavel && addAberto === 'servico' && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-slate-200 bg-slate-50 p-2">
              <datalist id="datalist-servicos-detalhe">
                {servicos.map((s) => (
                  <option key={s.id} value={s.nome}>{`R$ ${Number(s.valor_padrao).toFixed(2)}`}</option>
                ))}
              </datalist>
              <input list="datalist-servicos-detalhe"
                className="input flex-1 min-w-[180px] py-1.5 text-xs"
                placeholder="Nome do serviço (catálogo ou novo)"
                value={novoSvc.nome_servico}
                onChange={(e) => atualizarNomeNovoSvc(e.target.value)} />
              <input type="number" min="1" className="input w-16 py-1.5 text-xs" value={novoSvc.quantidade}
                onChange={(e) => setNovoSvc((v) => ({ ...v, quantidade: e.target.value }))} />
              <input type="number" step="0.01" min="0" className="input w-28 py-1.5 text-xs tnum"
                value={novoSvc.valor_unit} placeholder="valor"
                onChange={(e) => setNovoSvc((v) => ({ ...v, valor_unit: e.target.value }))} />
              <HorasMaoDeObra onUsar={(valor) => setNovoSvc((v) => ({ ...v, quantidade: 1, valor_unit: String(valor) }))} />
              <button onClick={adicionarServico}
                disabled={(!novoSvc.servico_id && !novoSvc.nome_servico) || carregando}
                className="btn-primary px-3 py-1 text-xs">Adicionar</button>
              <button onClick={() => setAddAberto(null)} className="btn-ghost px-2 py-1 text-xs">Cancelar</button>
            </div>
          )}
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="label">Peças</p>
            {editavel && addAberto !== 'peca' && (
              <button onClick={() => setAddAberto('peca')} className="btn-ghost px-2.5 py-1 text-xs">
                + Adicionar
              </button>
            )}
          </div>
          {os.pecas?.length ? (
            <table className="w-full">
              <tbody className="divide-y divide-slate-100">
                {os.pecas.map((p) => {
                  const emEdicao = editandoItem?.tipo === 'peca' && editandoItem.id === p.id;
                  if (emEdicao) {
                    return (
                      <tr key={p.id} className="bg-maninho-50/60">
                        <td className="py-2 pr-2">
                          <input className="input w-full py-1 text-xs"
                            value={editandoItem.descricao}
                            onChange={(e) => setEditandoItem((v) => ({ ...v, descricao: e.target.value }))} />
                        </td>
                        <td className="py-2 text-right">
                          <div className="inline-flex items-center gap-1">
                            <input type="number" min="0.01" step="0.01" className="input w-14 py-1 text-xs"
                              value={editandoItem.quantidade}
                              onChange={(e) => setEditandoItem((v) => ({ ...v, quantidade: e.target.value }))} />
                            <span className="text-xs text-slate-500">×</span>
                            <input type="number" step="0.01" min="0" className="input w-24 py-1 text-xs tnum"
                              title="Preço de venda (unitário)"
                              value={editandoItem.valor_unit}
                              onChange={(e) => setEditandoItem((v) => ({ ...v, valor_unit: e.target.value }))} />
                            <input type="number" step="0.01" min="0" className="input w-20 py-1 text-xs tnum"
                              placeholder="custo" title="Quanto a oficina pagou (unitário)"
                              value={editandoItem.custo_unit}
                              onChange={(e) => setEditandoItem((v) => ({ ...v, custo_unit: e.target.value }))} />
                          </div>
                          <div className="mt-1 text-right">
                            <SugestaoPeca custo={editandoItem.custo_unit} venda={editandoItem.valor_unit}
                              onUsar={(preco) => setEditandoItem((v) => ({ ...v, valor_unit: String(preco) }))} />
                          </div>
                        </td>
                        <td className="w-auto py-2 pl-2 text-right" colSpan={2}>
                          <button onClick={salvarEdicaoItem} disabled={carregando}
                            className="btn-primary px-2 py-1 text-xs">Salvar</button>
                          <button onClick={() => setEditandoItem(null)}
                            className="btn-ghost ml-1 px-2 py-1 text-xs">Cancelar</button>
                        </td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={p.id}>
                      <td className="py-2 text-sm text-slate-700">{p.descricao}</td>
                      <td className="py-2 text-right text-xs text-slate-500">
                        {Number(p.quantidade)}× {brl(p.valor_unit)}
                        {p.custo_unit != null && (
                          <span className="block text-[11px] text-slate-400">custo {brl(p.custo_unit)}</span>
                        )}
                      </td>
                      <td className="tnum w-24 py-2 text-right text-sm font-semibold">{brl(p.valor_total)}</td>
                      {editavel && (
                        <td className="w-16 py-2 text-right">
                          <button onClick={() => iniciarEdicaoPeca(p)} disabled={carregando}
                            className="px-1.5 text-slate-400 hover:text-maninho-700" title="Editar">✎</button>
                          <button onClick={() => removerItem('peca', p.id)} disabled={carregando}
                            className="px-1.5 text-slate-400 hover:text-rose-600" title="Remover">✕</button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-slate-400">{os.pecas ? 'Nenhuma peça lançada' : 'Carregando…'}</p>
          )}
          <LucroPecas pecas={os.pecas} />

          {editavel && addAberto === 'peca' && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-slate-200 bg-slate-50 p-2">
              <datalist id="datalist-pecas-detalhe">
                {pecasCatalogo.map((p) => (
                  <option key={p.id} value={p.nome}>{`R$ ${Number(p.valor_padrao).toFixed(2)}`}</option>
                ))}
              </datalist>
              <input list="datalist-pecas-detalhe"
                className="input flex-1 min-w-[180px] py-1.5 text-xs"
                placeholder="Peça (catálogo ou nova)"
                value={novaPeca.descricao}
                onChange={(e) => {
                  const nome = e.target.value;
                  const hit = pecasCatalogo.find(
                    (x) => x.nome.toLowerCase() === nome.trim().toLowerCase());
                  setNovaPeca((v) => ({
                    ...v, descricao: nome,
                    valor_unit: (v.valor_unit === '' || v.valor_unit == null) && hit
                      ? String(hit.valor_padrao) : v.valor_unit,
                  }));
                }} />
              <input type="number" min="0.01" step="0.01" className="input w-16 py-1.5 text-xs" value={novaPeca.quantidade}
                onChange={(e) => setNovaPeca((v) => ({ ...v, quantidade: e.target.value }))} />
              <input type="number" step="0.01" min="0" className="input w-28 py-1.5 text-xs tnum" placeholder="venda"
                title="Preço de venda (unitário)"
                value={novaPeca.valor_unit}
                onChange={(e) => setNovaPeca((v) => ({ ...v, valor_unit: e.target.value }))} />
              <input type="number" step="0.01" min="0" className="input w-24 py-1.5 text-xs tnum" placeholder="custo"
                title="Quanto a oficina pagou (unitário). Não aparece para o cliente."
                value={novaPeca.custo_unit}
                onChange={(e) => setNovaPeca((v) => ({ ...v, custo_unit: e.target.value }))} />
              <SugestaoPeca custo={novaPeca.custo_unit} venda={novaPeca.valor_unit}
                onUsar={(preco) => setNovaPeca((v) => ({ ...v, valor_unit: String(preco) }))} />
              <button onClick={adicionarPeca}
                disabled={!novaPeca.descricao || !novaPeca.valor_unit || carregando}
                className="btn-primary px-3 py-1 text-xs">Adicionar</button>
              <button onClick={() => setAddAberto(null)} className="btn-ghost px-2 py-1 text-xs">Cancelar</button>
              <DicaPecaParecida nome={novaPeca.descricao} catalogo={pecasCatalogo}
                onUsar={(hit) => setNovaPeca((v) => ({
                  ...v, descricao: hit.nome,
                  valor_unit: v.valor_unit === '' || v.valor_unit == null ? String(hit.valor_padrao) : v.valor_unit,
                }))} />
            </div>
          )}
        </div>

        {/* Adiantamentos / sinais do cliente. Entram no fluxo de caixa
            na data que foram recebidos. */}
        {!foiPaga && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50/40 p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
                  Adiantamentos recebidos
                </p>
                {adiantamentos.length === 0 && !(Number(novoAdiant.valor) > 0) && (
                  <p className="text-[11px] text-slate-500">
                    Nenhum sinal recebido ainda. Ao fechar, o valor a receber será o total da OS.
                  </p>
                )}
              </div>
              <button type="button" onClick={() => setAddAdiantAberto(!addAdiantAberto)}
                className="btn-primary px-3 py-1 text-xs">
                {addAdiantAberto ? 'Cancelar' : '+ Adiantamento'}
              </button>
            </div>

            {(adiantamentos.length > 0 || Number(novoAdiant.valor) > 0) && (() => {
              // Prévia ao vivo: inclui o valor que está sendo digitado.
              const digitado = addAdiantAberto ? Number(novoAdiant.valor) || 0 : 0;
              const adiant = totalAdiantado + digitado;
              const falta = Math.max(0, Number(os.valor_total || 0) - adiant);
              return (
                <div className="mb-3 grid grid-cols-3 gap-2 text-center">
                  <div className="rounded bg-white p-2">
                    <p className="text-[11px] text-slate-500">Total da OS</p>
                    <p className="tnum text-sm font-semibold text-slate-700">{brl(os.valor_total)}</p>
                  </div>
                  <div className="rounded bg-white p-2">
                    <p className="text-[11px] text-slate-500">Adiantado{digitado > 0 ? ' (com este)' : ''}</p>
                    <p className="tnum text-sm font-semibold text-emerald-700">− {brl(adiant)}</p>
                  </div>
                  <div className="rounded bg-white p-2 ring-1 ring-maninho-200">
                    <p className="text-[11px] text-slate-500">Falta receber</p>
                    <p className="tnum text-sm font-bold text-maninho-700">{brl(falta)}</p>
                  </div>
                </div>
              );
            })()}

            {addAdiantAberto && (
              <div className="mb-3 grid gap-2 rounded bg-white p-3 sm:grid-cols-[110px_140px_140px_auto]">
                <input type="number" step="0.01" min="0.01" placeholder="R$"
                  className="input py-1.5 text-sm tnum" value={novoAdiant.valor}
                  onChange={(e) => setNovoAdiant((v) => ({ ...v, valor: e.target.value }))} />
                <select className="input py-1.5 text-sm" value={novoAdiant.forma}
                  onChange={(e) => setNovoAdiant((v) => ({ ...v, forma: e.target.value }))}>
                  {FORMAS_PAGAMENTO.map((f) => (
                    <option key={f.valor} value={f.valor}>{f.rotulo}</option>
                  ))}
                </select>
                <input type="date" className="input py-1.5 text-sm" value={novoAdiant.recebido_em}
                  onChange={(e) => setNovoAdiant((v) => ({ ...v, recebido_em: e.target.value }))} />
                <button type="button" onClick={adicionarAdiantamento}
                  disabled={carregando || !novoAdiant.valor}
                  className="btn-ouro text-xs">
                  {carregando ? '…' : 'Registrar'}
                </button>
              </div>
            )}

            {adiantamentos.length > 0 && (
              <ul className="divide-y divide-emerald-200/60 rounded bg-white">
                {adiantamentos.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 px-3 py-2">
                    <span className="tnum font-semibold text-emerald-700">{brl(a.valor)}</span>
                    <span className="text-xs text-slate-600">{rotuloForma(a.forma)}</span>
                    <span className="ml-auto text-xs text-slate-500">{data(a.recebido_em)}</span>
                    {podeExcluir() && (
                      <button onClick={() => removerAdiantamento(a.id)}
                        className="rounded px-1.5 text-xs text-rose-600 hover:bg-rose-50"
                        title="Remover">✕</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Checklist de inspeção visual */}
        <details className="group rounded-md border border-slate-200 bg-slate-50/50">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 rounded-md">
            <span>Checklist de inspeção visual</span>
            <span className="text-xs text-slate-500 group-open:hidden">
              (27 itens em 4 seções)
            </span>
            <span className="ml-auto text-xs text-slate-400 group-open:rotate-180 transition">▼</span>
          </summary>
          <div className="border-t border-slate-200 p-3">
            <ChecklistOS os={os} />
          </div>
        </details>

        {/* Histórico do veículo (o que já foi feito antes) */}
        <details className="group rounded-md border border-slate-200 bg-slate-50/50">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 rounded-md">
            <span>Histórico deste veículo</span>
            <span className="text-xs text-slate-500 group-open:hidden">
              (o que já foi feito neste carro antes)
            </span>
            <span className="ml-auto text-xs text-slate-400 group-open:rotate-180 transition">▼</span>
          </summary>
          <div className="border-t border-slate-200 p-3">
            <HistoricoCarro carroId={os.carro_id} excluirOsId={os.id} compacto />
          </div>
        </details>

        {/* Fotos */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="label">Fotos ({fotos.length})</p>
            <label className="btn-ghost cursor-pointer px-2.5 py-1 text-xs">
              {enviandoFoto ? '…enviando' : '+ Adicionar foto'}
              <input ref={inputFileRef} type="file" accept="image/*" capture="environment"
                className="hidden" onChange={enviarFoto} disabled={enviandoFoto} />
            </label>
          </div>
          {fotos.length === 0 ? (
            <p className="py-3 text-center text-xs text-slate-400">
              Nenhuma foto anexada. Tira do painel, do hodômetro ou de um dano existente.
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {fotos.map((f) => (
                <div key={f.id} className="group relative aspect-square overflow-hidden rounded-md border border-slate-200 bg-slate-50">
                  <AnexoImg id={f.id} alt={f.descricao || 'foto da OS'}
                    onClick={() => setPreviewFoto(f)}
                    className="h-full w-full cursor-pointer object-cover transition group-hover:opacity-80" />
                  {podeExcluir() && (
                    <button onClick={() => removerFoto(f.id)}
                      className="absolute right-1 top-1 rounded bg-white/90 px-1.5 py-0.5 text-[10px] font-bold text-rose-600 opacity-0 shadow transition group-hover:opacity-100"
                      title="Remover">✕</button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <NotasDaOS os={os} podeEmitir={temPermissao('fiscal')} />

        <div className="space-y-1 rounded-md bg-maninho-50 px-4 py-3 text-sm">
          <div className="flex justify-between text-slate-600">
            <span>Serviços</span><span className="tnum">{brl(os.valor_servicos)}</span>
          </div>
          <div className="flex justify-between text-slate-600">
            <span>Peças</span><span className="tnum">{brl(os.valor_pecas)}</span>
          </div>
          {Number(os.desconto) > 0 && (
            <div className="flex justify-between text-rose-600">
              <span>Desconto</span><span className="tnum">− {brl(os.desconto)}</span>
            </div>
          )}
          <div className="flex items-baseline justify-between border-t border-maninho-200 pt-2">
            <span className="font-semibold text-maninho-800">Total</span>
            <span className="numero text-2xl text-maninho-700">{brl(os.valor_total)}</span>
          </div>
        </div>

        {(PROXIMOS[os.status].length > 0 || podeExcluir()) && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4">
            {PROXIMOS[os.status].length > 0 && (
              <>
                <span className="self-center text-xs text-slate-500">Mudar para:</span>
                {PROXIMOS[os.status].map((s) => (
                  <button key={s} onClick={() => mudar(s)} disabled={carregando}
                    className={s === 'paga' ? 'btn-ouro' : 'btn-ghost'}>
                    {carregando ? <Spinner className="h-4 w-4" /> : STATUS[s].texto}
                  </button>
                ))}
              </>
            )}
            {podeExcluir() && (
              <button onClick={async () => {
                const aviso = os.status === 'paga'
                  ? `Excluir a OS nº ${os.numero_os}? Ela já foi PAGA — o registro do pagamento vai sumir junto com serviços, peças e fotos.`
                  : `Excluir a OS nº ${os.numero_os}? Serviços, peças e fotos vão junto.`;
                if (!confirm(aviso)) return;
                setCarregando(true); setErro('');
                try {
                  await api.excluirOS(os.id);
                  onExcluida?.(os);
                } catch (e) { setErro(e.message); }
                finally { setCarregando(false); }
              }}
              disabled={carregando}
              className="ml-auto rounded bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50">
                🗑 Excluir OS
              </button>
            )}
          </div>
        )}
        {foiPaga && !editPag && (
          <p className="border-t border-slate-200 pt-4 text-center text-xs text-slate-500">
            Ordem paga. Itens e valor do pagamento ainda podem ser corrigidos —
            use "editar pagamento" acima ou adicione/remova itens direto.
          </p>
        )}

        {foiPaga && editPag && pagEdit && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50/40 p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-emerald-800">
              Corrigir pagamento
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              <Campo label="Forma">
                <select className="input" value={pagEdit.forma_pagamento}
                  onChange={(e) => setPagEdit((p) => ({ ...p, forma_pagamento: e.target.value }))}>
                  {FORMAS_PAGAMENTO.map((f) => (
                    <option key={f.valor} value={f.valor}>{f.rotulo}</option>
                  ))}
                </select>
              </Campo>
              <Campo label="Data">
                <input type="date" className="input" value={pagEdit.pago_em}
                  onChange={(e) => setPagEdit((p) => ({ ...p, pago_em: e.target.value }))} />
              </Campo>
              <Campo label="Valor pago (R$)">
                <input type="number" step="0.01" min="0" className="input tnum"
                  value={pagEdit.valor_pago}
                  onChange={(e) => setPagEdit((p) => ({ ...p, valor_pago: e.target.value }))} />
              </Campo>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setEditPag(false)}>
                Cancelar
              </button>
              <button type="button" className="btn-ouro" onClick={salvarPagamento}
                disabled={carregando}>
                {carregando ? <><Spinner className="h-4 w-4" /> Salvando…</> : 'Salvar correção'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Preview grande da foto */}
      <Modal aberto={!!previewFoto} titulo={previewFoto?.descricao || 'Foto da OS'}
        largura="max-w-3xl" onFechar={() => setPreviewFoto(null)}>
        {previewFoto && (
          <div className="flex justify-center">
            <AnexoImg id={previewFoto.id} alt="foto"
              className="max-h-[70vh] w-auto object-contain" />
          </div>
        )}
      </Modal>

      {/* Finalizar OS: escolhe se avisa o cliente pelo WhatsApp */}
      <Modal aberto={finalizarAberto} titulo="Finalizar OS"
        largura="max-w-md" onFechar={() => setFinalizarAberto(false)}>
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Marcar a OS nº {os.numero_os} como <strong>finalizada</strong>
            {os.cliente_nome ? ` (${os.cliente_nome})` : ''}.
          </p>

          <label className="flex cursor-pointer items-center gap-2 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            <input type="checkbox" checked={avisarFinal}
              onChange={(e) => setAvisarFinal(e.target.checked)}
              className="h-4 w-4 rounded border-emerald-300 text-emerald-600 focus:ring-emerald-600/30" />
            Avisar o cliente pelo WhatsApp que o carro está pronto
          </label>
          {!avisarFinal && (
            <p className="text-xs text-slate-500">
              Deixe desmarcado pra finalizar sem enviar nenhuma mensagem ao cliente.
            </p>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button type="button" className="btn-ghost"
              onClick={() => setFinalizarAberto(false)}>Cancelar</button>
            <button type="button" className="btn-primary"
              onClick={confirmarFinalizar} disabled={carregando}>
              {carregando ? <><Spinner className="h-4 w-4" /> Finalizando…</>
                : (avisarFinal ? 'Finalizar e avisar' : 'Finalizar')}
            </button>
          </div>
        </div>
      </Modal>

      {/* Edição inline de cliente e carro vinculados à OS */}
      <FormCliente aberto={!!clienteEditando} cliente={clienteEditando}
        onFechar={() => setClienteEditando(null)}
        onSalvo={async () => {
          setClienteEditando(null);
          try { onMudou(await api.ordem(os.id)); } catch (e) { setErro(e.message); }
        }} />

      <FormCarro aberto={!!carroEditando} carro={carroEditando}
        onFechar={() => setCarroEditando(null)}
        onSalvo={async () => {
          setCarroEditando(null);
          try { onMudou(await api.ordem(os.id)); } catch (e) { setErro(e.message); }
        }} />

      {/* Edição dos campos "gerais" da OS: km, observações, desconto */}
      <Modal aberto={dadosOSAberto} titulo="Editar dados da OS"
        onFechar={() => setDadosOSAberto(false)}>
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo label="KM de entrada">
              <input type="number" min="0" className="input tnum" value={dadosOS.km_entrada}
                onChange={(e) => setDadosOS((d) => ({ ...d, km_entrada: e.target.value }))}
                placeholder="120000" />
            </Campo>
            <Campo label="Desconto (R$)" ajuda="Desconto dado no valor total.">
              <input type="number" step="0.01" min="0" className="input tnum" value={dadosOS.desconto}
                onChange={(e) => setDadosOS((d) => ({ ...d, desconto: e.target.value }))}
                placeholder="50.00" />
            </Campo>
          </div>
          <Campo label="Observações">
            <textarea className="input min-h-[80px] resize-y" value={dadosOS.observacoes}
              onChange={(e) => setDadosOS((d) => ({ ...d, observacoes: e.target.value }))}
              placeholder="Detalhes internos, orientações pro mecânico, etc." />
          </Campo>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button type="button" className="btn-ghost" onClick={() => setDadosOSAberto(false)}>
              Cancelar
            </button>
            <button type="button" className="btn-primary" onClick={salvarDadosOS}>
              Salvar
            </button>
          </div>
        </div>
      </Modal>
    </Modal>
  );
}

// ---------------------------------------------------------------------
// Painel inline mostrado quando o atendente clica numa OS na lista.
// Mostra peças e serviços da OS e atalhos pra abrir o detalhe completo
// ou criar um retorno manual pré-preenchido com essa OS.
// ---------------------------------------------------------------------
function PreviewOS({ os, carregando, onAbrirModal, onNovoRetorno }) {
  if (carregando || !os) {
    return <div className="p-2"><Skeleton className="h-16" /></div>;
  }
  const totalServicos = (os.servicos || []).reduce(
    (s, i) => s + (Number(i.valor_unit) || 0) * (Number(i.quantidade) || 0), 0);
  const totalPecas = (os.pecas || []).reduce(
    (s, i) => s + (Number(i.valor_unit) || 0) * (Number(i.quantidade) || 0), 0);

  return (
    <div className="space-y-3">
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <div className="flex items-center justify-between">
            <p className="label">Serviços</p>
            <p className="tnum text-xs font-semibold text-slate-600">{brl(totalServicos)}</p>
          </div>
          {os.servicos?.length ? (
            <ul className="mt-1 divide-y divide-slate-100 rounded-md border border-slate-200 bg-white">
              {os.servicos.map((s) => (
                <li key={s.id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                  <span className="flex-1 truncate text-slate-800">{s.nome_servico}</span>
                  <span className="text-[11px] text-slate-500">{s.quantidade}×</span>
                  <span className="tnum w-20 text-right font-semibold">{brl(Number(s.valor_unit) * Number(s.quantidade))}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 rounded-md border border-dashed border-slate-200 bg-white px-3 py-2 text-xs italic text-slate-400">
              nenhum serviço lançado
            </p>
          )}
        </div>
        <div>
          <div className="flex items-center justify-between">
            <p className="label">Peças</p>
            <p className="tnum text-xs font-semibold text-slate-600">{brl(totalPecas)}</p>
          </div>
          {os.pecas?.length ? (
            <ul className="mt-1 divide-y divide-slate-100 rounded-md border border-slate-200 bg-white">
              {os.pecas.map((p) => (
                <li key={p.id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                  <span className="flex-1 truncate text-slate-800">{p.descricao}</span>
                  <span className="text-[11px] text-slate-500">{p.quantidade}×</span>
                  <span className="tnum w-20 text-right font-semibold">{brl(Number(p.valor_unit) * Number(p.quantidade))}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 rounded-md border border-dashed border-slate-200 bg-white px-3 py-2 text-xs italic text-slate-400">
              nenhuma peça lançada
            </p>
          )}
        </div>
      </div>

      {os.observacoes && (
        <div className="rounded-md bg-white/70 px-3 py-2 text-sm text-slate-700">
          <p className="label mb-0.5">Observações</p>
          {os.observacoes}
        </div>
      )}

      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <button onClick={onNovoRetorno}
          className="rounded bg-maninho-50 px-3 py-1 text-xs font-semibold text-maninho-700 hover:bg-maninho-100">
          + Retorno manual
        </button>
        <button onClick={onAbrirModal}
          className="rounded bg-maninho-600 px-3 py-1 text-xs font-semibold text-white hover:bg-maninho-700">
          Abrir / editar OS
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// Modal — cria retorno manual pré-preenchido a partir de uma OS.
// ---------------------------------------------------------------------
function NovoRetornoDaOS({ os, onFechar, onCriado }) {
  const daquiSeisMeses = () => {
    const d = new Date();
    d.setMonth(d.getMonth() + 6);
    return d.toISOString().slice(0, 10);
  };
  const [agendado, setAgendado] = useState(daquiSeisMeses);
  const [motivo, setMotivo] = useState('');
  const [obs, setObs] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (!os) return;
    setAgendado(daquiSeisMeses());
    setMotivo(os.servicos?.[0]?.nome_servico || '');
    setObs('');
    setErro('');
  }, [os?.id]);

  async function salvar(e) {
    e.preventDefault();
    setErro(''); setSalvando(true);
    try {
      await api.criarRetorno({
        cliente_id: os.cliente_id,
        carro_id: os.carro_id || null,
        os_id: os.id,
        agendado_para: agendado,
        motivo: motivo || null,
        nome_servico: motivo || null,
        observacao: obs || null,
      });
      onCriado();
    } catch (err) {
      setErro(err.message);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal aberto={!!os} onFechar={onFechar}
      titulo={os ? `Novo retorno — OS nº ${os.numero_os}` : ''} largura="max-w-md">
      {os && (
        <form onSubmit={salvar} className="space-y-3">
          {erro && <Alerta tipo="erro" onFechar={() => setErro('')}>{erro}</Alerta>}
          <p className="text-xs text-slate-500">
            Cliente: <span className="font-semibold text-slate-700">{os.cliente_nome}</span>
            {os.placa && <> · Veículo: <span className="font-mono font-semibold">{os.placa}</span></>}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Campo label="Agendado para" obrigatorio>
              <input type="date" className="input" value={agendado}
                onChange={(e) => setAgendado(e.target.value)} required />
            </Campo>
            <Campo label="Motivo / serviço">
              <input className="input" value={motivo}
                placeholder="Ex.: troca de óleo"
                onChange={(e) => setMotivo(e.target.value)} />
            </Campo>
          </div>
          <Campo label="Observação">
            <textarea className="input" rows={3} value={obs}
              placeholder="Anotação livre pro atendente"
              onChange={(e) => setObs(e.target.value)} />
          </Campo>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onFechar}
              className="btn-ghost px-3 py-1.5 text-sm">Cancelar</button>
            <button type="submit" className="btn-primary px-4 py-1.5 text-sm"
              disabled={salvando || !agendado}>
              {salvando ? <Spinner className="h-4 w-4" /> : 'Criar retorno'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------
// Página principal
// ---------------------------------------------------------------------
export default function Ordens() {
  const hoje = new Date();
  const [ref, setRef] = useState({ ano: hoje.getFullYear(), mes: hoje.getMonth() + 1, todos: false });
  const [lista, setLista] = useState(null);
  const [pagina, setPagina] = useState(1);
  const [porPagina, setPorPagina] = useState(20);
  const [status, setStatus] = useState('');
  const [busca, setBusca] = useState('');
  const [marca, setMarca] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [formaPag, setFormaPag] = useState('');
  const [clientes, setClientes] = useState([]);
  const [erro, setErro] = useState('');
  const [novaAberta, setNovaAberta] = useState(false);
  const [detalhe, setDetalhe] = useState(null);
  const [pagando, setPagando] = useState(null);
  const [sp, setSp] = useSearchParams();

  // Kanban e lista só trazem o resumo da OS: serviços e peças vêm do detalhe.
  function abrirDetalhe(o) {
    setDetalhe(o);
    api.ordem(o.id)
      .then((completa) => setDetalhe((atual) => (atual?.id === o.id ? completa : atual)))
      .catch((e) => setErro(e.message));
  }

  // ?os=<id> abre o detalhe direto (link vindo da aba Notas Fiscais).
  useEffect(() => {
    const id = sp.get('os');
    if (!id) return;
    api.ordem(id).then(setDetalhe).catch(() => {});
    setSp((prev) => { const n = new URLSearchParams(prev); n.delete('os'); return n; }, { replace: true });
  }, [sp, setSp]);
  const [expandidaId, setExpandidaId] = useState(null);
  const [expandida, setExpandida] = useState(null); // OS completa (com peças/serviços)
  const [carregandoExpansao, setCarregandoExpansao] = useState(false);
  const [novoRetorno, setNovoRetorno] = useState(null); // OS-alvo para criar retorno manual
  // Preferência de visualização persistida localmente
  const [vista, setVista] = useState(() => localStorage.getItem('ordens_vista') || 'lista');
  useEffect(() => { localStorage.setItem('ordens_vista', vista); }, [vista]);
  // Kanban: etapas (colunas) + ordens do board (fonte de dados própria,
  // ignora o filtro de mês).
  const [etapas, setEtapas] = useState([]);
  const [kanbanOrdens, setKanbanOrdens] = useState(null);
  const [pagandoEtapaId, setPagandoEtapaId] = useState(null);
  const [finalizando, setFinalizando] = useState(null); // { os, etapaId }
  // Largura das colunas do Kanban (compacto/normal/largo), persistida.
  const [larguraKanban, setLarguraKanban] = useState(() => localStorage.getItem('kanban_largura') || 'normal');
  useEffect(() => { localStorage.setItem('kanban_largura', larguraKanban); }, [larguraKanban]);

  function abrirPagar(o, etapaId = null) { setPagandoEtapaId(etapaId); setPagando(o); }

  // Carrega clientes uma vez pra alimentar o filtro
  useEffect(() => {
    api.clientes({ por_pagina: 200 }).then((c) => setClientes(c.dados)).catch(() => {});
  }, []);

  const carregar = useCallback(() => {
    setErro('');
    const params = { status, busca, pagina, por_pagina: porPagina };
    if (marca)     params.marca = marca;
    if (clienteId) params.cliente_id = clienteId;
    if (formaPag)  params.forma_pagamento = formaPag;
    if (!ref.todos) { params.ano = ref.ano; params.mes = ref.mes; }
    api.ordens(params).then(setLista).catch((e) => setErro(e.message));
  }, [status, busca, marca, clienteId, formaPag, ref.ano, ref.mes, ref.todos, pagina, porPagina]);

  // Qualquer mudança de filtro volta pra página 1.
  useEffect(() => { setPagina(1); },
    [status, busca, marca, clienteId, formaPag, ref.ano, ref.mes, ref.todos]);

  function limparFiltros() {
    setStatus(''); setBusca(''); setMarca(''); setClienteId(''); setFormaPag('');
  }
  const temFiltroAtivo = status || busca || marca || clienteId || formaPag;

  useEffect(() => {
    const t = setTimeout(carregar, busca ? 350 : 0);
    return () => clearTimeout(t);
  }, [carregar, busca]);

  // Etapas do Kanban: carrega uma vez.
  useEffect(() => { api.etapas().then(setEtapas).catch(() => {}); }, []);

  // Ordens do Kanban: só quando a vista é kanban. Reage aos filtros que
  // fazem sentido no board (busca/cliente/marca) — sem mês, sem status.
  const carregarKanban = useCallback(() => {
    const params = {};
    if (busca) params.busca = busca;
    if (marca) params.marca = marca;
    if (clienteId) params.cliente_id = clienteId;
    api.ordensKanban(params).then(setKanbanOrdens).catch((e) => setErro(e.message));
  }, [busca, marca, clienteId]);

  useEffect(() => {
    if (vista !== 'kanban') return undefined;
    const t = setTimeout(carregarKanban, busca ? 350 : 0);
    return () => clearTimeout(t);
  }, [vista, carregarKanban, busca]);

  useEffect(() => {
    if (!expandidaId) { setExpandida(null); return; }
    let vivo = true;
    setCarregandoExpansao(true); setExpandida(null);
    api.ordem(expandidaId)
      .then((o) => { if (vivo) setExpandida(o); })
      .catch((e) => { if (vivo) setErro(e.message); })
      .finally(() => { if (vivo) setCarregandoExpansao(false); });
    return () => { vivo = false; };
  }, [expandidaId]);

  function mudarMes(delta) {
    setRef((r) => {
      let m = r.mes + delta, a = r.ano;
      if (m > 12) { m = 1; a += 1; }
      if (m < 1)  { m = 12; a -= 1; }
      return { ano: a, mes: m, todos: false };
    });
  }
  const eMesAtual = !ref.todos && ref.ano === hoje.getFullYear() && ref.mes === hoje.getMonth() + 1;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[26px] font-semibold uppercase tracking-wide text-maninho-800">
            Ordens de serviço {eMesAtual && '— mês atual'}
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {vista === 'kanban'
              ? (kanbanOrdens ? `${kanbanOrdens.length} no quadro` : 'Carregando…')
              : (lista ? `${lista.paginacao.total} no período` : 'Carregando…')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-md border border-slate-300 bg-white p-0.5 shadow-sm">
            {[['lista', '☰ Lista'], ['kanban', '▦ Kanban']].map(([k, t]) => (
              <button key={k} onClick={() => setVista(k)}
                className={`rounded px-3 py-1.5 text-xs font-semibold transition
                  ${vista === k ? 'bg-maninho-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                {t}
              </button>
            ))}
          </div>
          <button className="btn-primary" onClick={() => setNovaAberta(true)}>+ Nova ordem</button>
        </div>
      </div>

      {/* Seletor de mês — não se aplica ao Kanban (board mostra tudo o que está ativo) */}
      {vista !== 'kanban' && (
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 rounded-md border border-slate-300 bg-white p-1 shadow-sm">
            <button onClick={() => mudarMes(-1)} disabled={ref.todos}
              className="rounded px-2 py-1 text-slate-600 hover:bg-slate-100 disabled:text-slate-300">◀</button>
            <span className="tnum px-3 text-sm font-semibold text-slate-800">
              {ref.todos ? 'Todos os meses' : `${nomeMes(ref.mes)}/${ref.ano}`}
            </span>
            <button onClick={() => mudarMes(1)} disabled={ref.todos || eMesAtual}
              className="rounded px-2 py-1 text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-300">▶</button>
          </div>
          <button onClick={() => setRef({ ano: hoje.getFullYear(), mes: hoje.getMonth() + 1, todos: false })}
            className="btn-ghost px-3 py-1.5 text-xs" disabled={eMesAtual}>Mês atual</button>
          <button onClick={() => setRef((r) => ({ ...r, todos: !r.todos }))}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md
              ${ref.todos ? 'bg-maninho-600 text-white' : 'btn-ghost'}`}>
            {ref.todos ? '✓ Todos' : 'Ver todos os meses'}
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {/* Filtro por status: só na lista (no Kanban a coluna já é a etapa) */}
        {vista !== 'kanban' && (
          <div className="flex rounded-md border border-slate-300 bg-white p-0.5 shadow-sm">
            {FILTROS.map((f) => (
              <button key={f.chave} onClick={() => setStatus(f.chave)}
                className={`rounded px-3 py-1.5 text-xs font-semibold transition
                  ${status === f.chave ? 'bg-maninho-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                {f.texto}
              </button>
            ))}
          </div>
        )}
        <input className="input max-w-xs" placeholder="Buscar por cliente, placa ou nº"
          value={busca} onChange={(e) => setBusca(e.target.value)} />
        {/* Largura das colunas — só no Kanban */}
        {vista === 'kanban' && (
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-slate-500">Colunas:</span>
            <div className="flex rounded-md border border-slate-300 bg-white p-0.5 shadow-sm">
              {[['compacto', 'Compacto'], ['normal', 'Normal'], ['largo', 'Largo']].map(([k, t]) => (
                <button key={k} onClick={() => setLarguraKanban(k)}
                  className={`rounded px-2.5 py-1.5 text-xs font-semibold transition
                    ${larguraKanban === k ? 'bg-maninho-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                  {t}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Filtros extras */}
      <div className="flex flex-wrap items-center gap-2">
        <select className="input w-auto min-w-[140px] max-w-[220px] py-1.5 text-xs"
          value={clienteId} onChange={(e) => setClienteId(e.target.value)}>
          <option value="">Todos os clientes</option>
          {clientes.map((c) => (
            <option key={c.id} value={c.id}>#{c.numero_cliente} — {c.nome}</option>
          ))}
        </select>
        <select className="input w-auto min-w-[120px] py-1.5 text-xs"
          value={marca} onChange={(e) => setMarca(e.target.value)}>
          <option value="">Todas as marcas</option>
          {MARCAS.map((m) => <option key={m.nome} value={m.nome}>{m.nome}</option>)}
        </select>
        <select className="input w-auto min-w-[140px] py-1.5 text-xs"
          value={formaPag} onChange={(e) => setFormaPag(e.target.value)}>
          <option value="">Qualquer forma de pagto.</option>
          {FORMAS_PAGAMENTO.map((f) => (
            <option key={f.valor} value={f.valor}>{f.rotulo}</option>
          ))}
        </select>
        {temFiltroAtivo && (
          <button onClick={limparFiltros}
            className="rounded bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100">
            ✕ Limpar filtros
          </button>
        )}
      </div>

      {erro && <Alerta tipo="erro">{erro}</Alerta>}

      {vista === 'kanban' ? (
        <KanbanOS etapas={etapas} ordens={kanbanOrdens} carregando={!kanbanOrdens}
          largura={larguraKanban}
          onCard={abrirDetalhe}
          onPagarEtapa={(o, etapaId) => abrirPagar(o, etapaId)}
          onFinalizarEtapa={(o, etapaId) => setFinalizando({ os: o, etapaId })}
          onRecarregar={carregarKanban}
          onErro={setErro} />
      ) : !lista ? (
        <div className="card space-y-2 p-4">
          {[0,1,2,3,4].map((i) => <Skeleton key={i} className="h-12" />)}
        </div>
      ) : lista.dados.length === 0 ? (
        <div className="card p-6">
          <Vazio titulo="Nenhuma ordem encontrada"
            descricao={busca || status ? 'Tente mudar o filtro ou a busca.' : 'Nenhuma ordem neste mês.'}
            acao={<button className="btn-primary mt-3" onClick={() => setNovaAberta(true)}>+ Nova ordem</button>} />
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-b border-slate-200 bg-slate-50/80">
                <tr>
                  <th className="th w-8"></th>
                  <th className="th w-16">Nº</th>
                  <th className="th">Cliente</th>
                  <th className="th">Veículo</th>
                  <th className="th w-28">Aberta</th>
                  <th className="th w-32">Status</th>
                  <th className="th w-28 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lista.dados.map((o) => {
                  const aberto = expandidaId === o.id;
                  return (
                    <React.Fragment key={o.id}>
                      <tr onClick={() => setExpandidaId(aberto ? null : o.id)}
                        className={`cursor-pointer transition
                          ${aberto ? 'bg-maninho-50/70' : 'hover:bg-maninho-50/40'}`}>
                        <td className="td text-center text-slate-400">{aberto ? '▾' : '▸'}</td>
                        <td className="td tnum font-semibold text-maninho-600">{o.numero_os}</td>
                        <td className="td">
                          <p className="font-medium text-slate-800">{o.cliente_nome}</p>
                          <p className="text-xs text-slate-500">{telefone(o.cliente_telefone)}</p>
                        </td>
                        <td className="td">
                          <p className="font-mono text-xs font-semibold text-slate-700">{o.placa}</p>
                          <p className="text-xs text-slate-500">{o.marca} {o.modelo}</p>
                        </td>
                        <td className="td text-xs text-slate-500">
                          <p>{data(o.aberta_em)}</p>
                          {o.criado_por_nome && (
                            <p className="text-[10px] text-slate-400">por {o.criado_por_nome.split(' ')[0]}</p>
                          )}
                        </td>
                        <td className="td">
                          <StatusInline os={o}
                            onMudar={async (osAlvo, novoStatus) => {
                              try {
                                await api.mudarStatus(osAlvo.id, novoStatus, false);
                                carregar();
                              } catch (e) { setErro(e.message); }
                            }}
                            onPagar={(osAlvo) => abrirPagar(osAlvo)} />
                        </td>
                        <td className="td tnum text-right font-semibold text-slate-800">{brl(o.valor_total)}</td>
                      </tr>
                      {aberto && (
                        <tr className="bg-maninho-50/30">
                          <td colSpan={7} className="px-4 py-3">
                            <PreviewOS os={expandida} carregando={carregandoExpansao}
                              onAbrirModal={() => abrirDetalhe(o)}
                              onNovoRetorno={() => setNovoRetorno(expandida || o)} />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Paginacao paginacao={lista.paginacao}
            onPagina={setPagina}
            onPorPagina={(n) => { setPorPagina(n); setPagina(1); }} />
        </div>
      )}

      <NovaOS aberto={novaAberta} onFechar={() => setNovaAberta(false)}
        onCriada={(os) => {
          setNovaAberta(false);
          carregar(); carregarKanban();
          if (os.whatsapp && !os.whatsapp.enviado) {
            setErro(`Ordem nº ${os.numero_os} criada. WhatsApp não enviado: ${os.whatsapp.motivo}`);
          }
        }} />

      <DetalheOS os={detalhe} onFechar={() => setDetalhe(null)}
        onMudou={(nova) => { setDetalhe(nova); carregar(); carregarKanban(); }}
        onPagar={(o) => { setDetalhe(null); abrirPagar(o); }}
        onExcluida={() => { setDetalhe(null); carregar(); carregarKanban(); }} />

      <PagarOS os={pagando} etapaId={pagandoEtapaId}
        onFechar={() => { setPagando(null); setPagandoEtapaId(null); }}
        onPago={() => { setPagando(null); setPagandoEtapaId(null); carregar(); carregarKanban(); }} />

      <FinalizarEtapaModal dados={finalizando}
        onFechar={() => setFinalizando(null)}
        onFeito={() => { setFinalizando(null); carregarKanban(); carregar(); }}
        onErro={setErro} />

      <NovoRetornoDaOS os={novoRetorno} onFechar={() => setNovoRetorno(null)}
        onCriado={() => { setNovoRetorno(null); }} />
    </div>
  );
}
