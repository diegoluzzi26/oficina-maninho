import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Alerta, Modal, Spinner } from './ui';

/**
 * Categorias de atendimento (Mecânica, Ar condicionado, Injeção, Elétrica…).
 * Ficam na OS: dizem o que trouxe o carro, e o Painel conta por elas.
 */

/** Botões liga/desliga. `valor` é a lista de ids marcados. */
export function SeletorCategorias({ categorias, valor, onChange, desabilitado = false }) {
  if (!categorias?.length) return null;
  function alternar(id) {
    onChange(valor.includes(id) ? valor.filter((x) => x !== id) : [...valor, id]);
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {categorias.map((c) => {
        const ligado = valor.includes(c.id);
        return (
          <button key={c.id} type="button" disabled={desabilitado}
            onClick={() => alternar(c.id)}
            aria-pressed={ligado}
            className={`rounded-full border px-3 py-1 text-xs font-semibold transition disabled:opacity-60
              ${ligado ? 'text-white shadow-sm' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}
            style={ligado ? { backgroundColor: c.cor, borderColor: c.cor } : undefined}>
            {c.nome}
          </button>
        );
      })}
    </div>
  );
}

/** Etiquetas só de leitura (lista, Kanban). */
export function ChipsCategorias({ categorias, className = '' }) {
  if (!categorias?.length) return null;
  return (
    <span className={`inline-flex flex-wrap gap-1 ${className}`}>
      {categorias.map((c) => (
        <span key={c.id}
          className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white"
          style={{ backgroundColor: c.cor }}>
          {c.nome}
        </span>
      ))}
    </span>
  );
}

/**
 * Categorias da OS aberta no detalhe: salva a cada clique.
 * Recebe a OS e devolve a OS atualizada por onMudou.
 */
export function CategoriasDaOS({ os, onMudou }) {
  const [categorias, setCategorias] = useState(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const marcadas = (os.categorias || []).map((c) => c.id);

  useEffect(() => {
    api.categoriasServico().then(setCategorias).catch((e) => setErro(e.message));
  }, []);

  async function mudar(ids) {
    setSalvando(true); setErro('');
    try {
      onMudou(await api.definirCategoriasOS(os.id, ids));
    } catch (e) { setErro(e.message); } finally { setSalvando(false); }
  }

  // Categoria desativada que ainda está marcada nesta OS continua visível.
  const lista = categorias
    ? [...categorias, ...(os.categorias || []).filter((c) => !categorias.some((x) => x.id === c.id))]
    : null;

  return (
    <div>
      <div className="mb-1.5 flex items-center gap-2">
        <p className="label mb-0">O que trouxe o carro</p>
        {salvando && <Spinner className="h-3 w-3" />}
      </div>
      {erro && <p className="mb-1 text-xs text-rose-600">{erro}</p>}
      {lista === null
        ? <p className="text-xs text-slate-400">Carregando…</p>
        : <SeletorCategorias categorias={lista} valor={marcadas} onChange={mudar} desabilitado={salvando} />}
    </div>
  );
}

const CORES = ['#2B3D8F', '#0891b2', '#D4A843', '#dc2626', '#059669', '#7c3aed', '#db2777', '#ea580c', '#64748b'];

/** Admin: cria, renomeia, troca a cor e remove categorias. */
export function ModalCategoriasServico({ aberto, onFechar }) {
  const [lista, setLista] = useState(null);
  const [nova, setNova] = useState({ nome: '', cor: CORES[4] });
  const [erro, setErro] = useState('');

  function carregar() {
    api.categoriasServico().then(setLista).catch((e) => setErro(e.message));
  }
  useEffect(() => { if (aberto) { setErro(''); carregar(); } }, [aberto]);

  async function criar(e) {
    e.preventDefault();
    if (!nova.nome.trim()) return;
    setErro('');
    try {
      await api.criarCategoriaServico(nova);
      setNova({ nome: '', cor: CORES[(lista?.length + 1) % CORES.length] || CORES[0] });
      carregar();
    } catch (err) { setErro(err.message); }
  }

  async function atualizar(id, body) {
    setErro('');
    try { await api.atualizarCategoriaServico(id, body); carregar(); } catch (err) { setErro(err.message); }
  }

  async function remover(c) {
    if (!window.confirm(`Remover a categoria "${c.nome}"? As OS que já têm ela continuam marcadas.`)) return;
    setErro('');
    try { await api.removerCategoriaServico(c.id); carregar(); } catch (err) { setErro(err.message); }
  }

  return (
    <Modal aberto={aberto} titulo="Categorias de atendimento" onFechar={onFechar}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          Marque na OS o que trouxe o carro. O Painel mostra quantas ordens entraram em cada categoria
          e quanto cada uma faturou.
        </p>
        {erro && <Alerta tipo="erro" onFechar={() => setErro('')}>{erro}</Alerta>}

        {lista === null ? <Spinner /> : (
          <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
            {lista.length === 0 && <li className="p-3 text-sm text-slate-500">Nenhuma categoria.</li>}
            {lista.map((c) => (
              <li key={c.id} className="flex items-center gap-2 px-3 py-2">
                <input type="color" value={c.cor} aria-label={`Cor de ${c.nome}`}
                  className="h-7 w-7 shrink-0 cursor-pointer rounded border border-slate-200 bg-white p-0.5"
                  onChange={(e) => atualizar(c.id, { cor: e.target.value })} />
                <input className="input flex-1 py-1 text-sm" defaultValue={c.nome}
                  onBlur={(e) => {
                    const nome = e.target.value.trim();
                    if (nome && nome !== c.nome) atualizar(c.id, { nome });
                    else e.target.value = c.nome;
                  }} />
                <button type="button" onClick={() => remover(c)}
                  className="text-xs font-semibold text-rose-600 hover:underline">
                  Remover
                </button>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={criar} className="flex items-center gap-2">
          <input type="color" value={nova.cor} aria-label="Cor da nova categoria"
            className="h-9 w-9 shrink-0 cursor-pointer rounded border border-slate-200 bg-white p-0.5"
            onChange={(e) => setNova((n) => ({ ...n, cor: e.target.value }))} />
          <input className="input flex-1" placeholder="Nova categoria (ex.: Suspensão)" maxLength={40}
            value={nova.nome} onChange={(e) => setNova((n) => ({ ...n, nome: e.target.value }))} />
          <button className="btn-primary" disabled={!nova.nome.trim()}>Adicionar</button>
        </form>
      </div>
    </Modal>
  );
}
