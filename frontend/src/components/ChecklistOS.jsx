import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { CAMBIOS, CAMPOS, agrupar, pedeLancamento, rotuloEixo } from '../lib/checklist';
import { Alerta, Spinner } from './ui';

/**
 * Checklist da OS. Seções, itens e respostas vêm da API: a revisão geral nos
 * novos, as quatro seções antigas nos que já existiam. O que for marcado como
 * Trocar/Realizar pode ser lançado na OS. Só editável se OS != paga.
 */

const TOM = {
  ok:       'border-emerald-600 bg-emerald-600 text-white',
  atencao:  'border-amber-500 bg-amber-500 text-white',
  problema: 'border-rose-600 bg-rose-600 text-white',
  neutro:   'border-slate-500 bg-slate-500 text-white',
};

function Linha({ linha, editavel, onSalvar }) {
  const [obsAberta, setObsAberta] = useState(false);
  const [obs, setObs] = useState(linha.observacao || '');
  const [detalhes, setDetalhes] = useState(linha.detalhes);
  const mostrarObs = obsAberta || Boolean(linha.observacao);

  function salvarDetalhe(campo, valor) {
    const novo = valor.trim() || null;
    if (novo !== (linha.detalhes[campo] || null)) onSalvar(linha, { detalhes: { [campo]: novo } });
  }

  return (
    <div className="mt-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {linha.eixo && (
          <span className="w-12 text-xs font-medium text-slate-500">{rotuloEixo(linha.eixo)}</span>
        )}
        {linha.opcoes.map((o) => {
          const ativo = linha.estado === o.valor;
          return (
            <button key={o.valor} type="button" disabled={!editavel} aria-pressed={ativo}
              // Clicar na resposta marcada desmarca
              onClick={() => onSalvar(linha, { estado: ativo ? null : o.valor })}
              className={`min-h-[36px] rounded-md border px-2 text-xs font-semibold transition
                ${ativo ? TOM[o.tom] : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'}
                ${editavel ? '' : 'cursor-not-allowed opacity-70'}`}>
              {o.texto}
            </button>
          );
        })}
        {editavel && !mostrarObs && (
          <button type="button" onClick={() => setObsAberta(true)}
            className="min-h-[36px] px-1 text-xs font-medium text-slate-500 underline decoration-dotted hover:text-slate-800">
            + Obs.
          </button>
        )}
        {linha.lancado && (
          <span className="rounded bg-maninho-100 px-1.5 py-0.5 text-[11px] font-semibold text-maninho-800">
            na OS
          </span>
        )}
      </div>

      {linha.campos.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-2">
          {linha.campos.map((c) => (c === 'cambio' ? (
            <select key={c} className="input w-44 py-1 text-xs" disabled={!editavel}
              aria-label={`Tipo de câmbio de ${linha.nome}`}
              value={detalhes.cambio || ''}
              onChange={(e) => {
                setDetalhes((d) => ({ ...d, cambio: e.target.value }));
                salvarDetalhe('cambio', e.target.value);
              }}>
              <option value="">Tipo de câmbio…</option>
              {CAMBIOS.map((x) => <option key={x.valor} value={x.valor}>{x.texto}</option>)}
            </select>
          ) : (
            <label key={c} className="flex items-center gap-1 text-xs text-slate-500">
              {CAMPOS[c].rotulo}
              <input className="input w-[88px] px-2 py-1 text-xs" disabled={!editavel} maxLength={60}
                placeholder={CAMPOS[c].exemplo}
                value={detalhes[c] || ''}
                onChange={(e) => setDetalhes((d) => ({ ...d, [c]: e.target.value }))}
                onBlur={(e) => salvarDetalhe(c, e.target.value)} />
            </label>
          )))}
        </div>
      )}

      {mostrarObs && (
        <input className="input mt-1.5 w-full py-1 text-xs" placeholder="Observação"
          aria-label={`Observação de ${linha.nome}`}
          autoFocus={obsAberta} disabled={!editavel} value={obs}
          onChange={(e) => setObs(e.target.value)}
          onBlur={() => {
            if (obs !== (linha.observacao || '')) onSalvar(linha, { observacao: obs || null });
          }} />
      )}
    </div>
  );
}

export function ChecklistOS({ os, onMudou }) {
  const [checklist, setChecklist] = useState(null);
  const [cabecalho, setCabecalho] = useState({});
  const [abertas, setAbertas] = useState({});
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const editavel = os && os.status !== 'paga';

  function receber(cl) {
    setChecklist(cl);
    setCabecalho({
      tecnico: cl?.tecnico || '', dtcs: cl?.dtcs || '', observacao_geral: cl?.observacao_geral || '',
    });
  }

  async function carregar() {
    try {
      receber(await api.checklistOS(os.id));
    } catch (e) {
      if (e.status === 404) setChecklist(null);
      else setErro(e.message);
    }
  }
  useEffect(() => {
    setErro(''); setAviso('');
    if (os) carregar();
  }, [os?.id]);

  // Apagar a peça/serviço na OS devolve o item pra "lançar": recarrega.
  const linhasNaOS = (os?.pecas?.length || 0) + (os?.servicos?.length || 0);
  useEffect(() => {
    if (checklist?.itens.some((i) => i.lancado)) carregar();
  }, [linhasNaOS]);

  async function iniciar() {
    setOcupado(true); setErro('');
    try { receber(await api.criarChecklistOS(os.id)); }
    catch (e) { setErro(e.message); }
    finally { setOcupado(false); }
  }

  async function salvarItem(linha, mudanca) {
    setErro(''); setAviso('');
    // Update otimista; se a API recusar, volta ao que está salvo
    setChecklist((c) => ({
      ...c,
      itens: c.itens.map((i) => (i.id === linha.id
        ? { ...i, ...mudanca, detalhes: { ...i.detalhes, ...mudanca.detalhes } } : i)),
    }));
    try { await api.atualizarItemChecklist(os.id, linha.id, mudanca); }
    catch (e) { await carregar(); setErro(e.message); }
  }

  async function salvarCabecalho(campo) {
    const valor = cabecalho[campo] || null;
    if (valor === (checklist[campo] || null)) return;
    setErro('');
    try {
      await api.atualizarCabecalhoChecklist(os.id, { [campo]: valor });
      setChecklist((c) => ({ ...c, [campo]: valor }));
    } catch (e) { setErro(e.message); }
  }

  async function lancar() {
    setOcupado(true); setErro(''); setAviso('');
    try {
      const r = await api.lancarChecklistOS(os.id);
      receber(r.checklist);
      setAviso(`${r.lancados} ${r.lancados === 1 ? 'item lançado' : 'itens lançados'} na OS.`
        + (r.sem_preco ? ` ${r.sem_preco} sem preço: complete em Peças e Serviços antes de enviar o orçamento.` : ''));
      onMudou?.(r.os);
    } catch (e) { setErro(e.message); }
    finally { setOcupado(false); }
  }

  if (!os) return null;
  if (erro && !checklist) return <Alerta tipo="erro">{erro}</Alerta>;

  if (!checklist) {
    return (
      <div className="rounded-md border border-dashed border-slate-300 p-4 text-center text-sm text-slate-500">
        <p className="mb-2">Nenhum checklist iniciado para esta OS.</p>
        {editavel && (
          <button onClick={iniciar} className="btn-primary" disabled={ocupado}>
            {ocupado ? <><Spinner className="h-4 w-4" /> Iniciando…</> : 'Iniciar checklist'}
          </button>
        )}
      </div>
    );
  }

  const secoes = agrupar(checklist);
  const revisao = checklist.modelo === 'revisao';
  const pendentes = checklist.itens.filter((i) => pedeLancamento(i) && !i.lancado);

  const campoCabecalho = (campo) => ({
    disabled: !editavel,
    value: cabecalho[campo] || '',
    onChange: (e) => setCabecalho((c) => ({ ...c, [campo]: e.target.value })),
    onBlur: () => salvarCabecalho(campo),
  });

  return (
    <div className="space-y-3">
      {erro && <Alerta tipo="erro" onFechar={() => setErro('')}>{erro}</Alerta>}

      <div className="flex flex-wrap items-end justify-between gap-2">
        {revisao ? (
          <label className="min-w-[180px] flex-1">
            <span className="label mb-1 block">Técnico</span>
            <input className="input py-1.5 text-sm" maxLength={120}
              placeholder="Quem fez a revisão" {...campoCabecalho('tecnico')} />
          </label>
        ) : <span />}
        <a href={`#/os/${os.id}/checklist/imprimir`} target="_blank" rel="noreferrer"
          className="btn-ghost px-3 py-1.5 text-xs" title="Abre em nova aba pra impressão ou PDF">
          🖨 Imprimir checklist
        </a>
      </div>

      {secoes.map((s, i) => {
        const aberta = abertas[s.chave] ?? i === 0;
        return (
          <section key={s.chave} className="rounded-md border border-slate-200 bg-white">
            <button type="button" aria-expanded={aberta}
              onClick={() => setAbertas((a) => ({ ...a, [s.chave]: !aberta }))}
              className="flex w-full items-center gap-2 rounded-md bg-slate-100 px-3 py-2.5 text-left text-sm font-semibold text-slate-800">
              {s.titulo}
              <span className={`tnum ml-auto text-xs ${s.feitos === s.total ? 'text-emerald-700' : 'text-slate-500'}`}>
                {s.feitos} de {s.total}
              </span>
              <span className={`text-xs text-slate-400 transition ${aberta ? 'rotate-180' : ''}`}>▼</span>
            </button>
            {aberta && (
              <ul className="divide-y divide-slate-100">
                {s.grupos.map((g) => (
                  <li key={g.numero} className="px-3 py-2.5">
                    <p className="text-sm font-medium text-slate-800">{g.numero}. {g.nome}</p>
                    {g.linhas.map((l) => (
                      <Linha key={l.id} linha={l} editavel={editavel} onSalvar={salvarItem} />
                    ))}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}

      {revisao && (
        <div>
          <p className="label mb-1">DTCs presentes (códigos)</p>
          <textarea className="input min-h-[56px] resize-y font-mono text-sm" maxLength={2000}
            placeholder="ex.: P0300, P0171" {...campoCabecalho('dtcs')} />
        </div>
      )}
      <div>
        <p className="label mb-1">Observações gerais</p>
        <textarea className="input min-h-[70px] resize-y"
          placeholder="Conclusão da inspeção, recomendações…" {...campoCabecalho('observacao_geral')} />
      </div>

      {editavel && pendentes.length > 0 && (
        <button type="button" onClick={lancar} disabled={ocupado} className="btn-primary w-full">
          {ocupado ? 'Lançando…'
            : `Lançar ${pendentes.length} ${pendentes.length === 1 ? 'item' : 'itens'} na OS`}
        </button>
      )}
      {aviso && <Alerta tipo="ok" onFechar={() => setAviso('')}>{aviso}</Alerta>}

      {!editavel && (
        <p className="text-center text-xs text-slate-500">
          OS paga: checklist bloqueado para alteração.
        </p>
      )}
    </div>
  );
}
