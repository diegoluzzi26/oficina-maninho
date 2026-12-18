import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Users, Save } from 'lucide-react';
import { api } from '../lib/api';
import { brl } from '../lib/format';
import { Skeleton, Alerta } from '../components/ui';
import { recarregarTaxas } from '../components/Precificar';
import { calcular, normalizar, precoPeca, markupPeca, impostoPct } from '../lib/precificacao';

/**
 * Precificação da oficina (só admin): hora técnica e markup das peças.
 *
 * As despesas vêm do sistema (média dos últimos meses fechados, sem peças e
 * impostos); a folha é digitada aqui. A conta roda ao vivo com a mesma regra
 * do backend (lib/precificacao.js) e só vale pra OS e catálogo depois de Salvar.
 */

// Na primeira vez, as categorias de salário ficam fora: a folha já entra
// digitada aqui e contaria duas vezes.
const PARECE_FOLHA = /sal[aá]rio|pr[oó].?labore|folha/i;

const n = (v) => (v === '' || v === null || v === undefined ? '' : v);

function Num({ valor, onChange, passo = 'any', min = 0, sufixo, className = '', ...rest }) {
  return (
    <div className={`relative ${className}`}>
      <input type="number" inputMode="decimal" step={passo} min={min} className="input pr-10 text-right tnum"
        value={n(valor)} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} {...rest} />
      {sufixo && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">{sufixo}</span>}
    </div>
  );
}

function Linha({ rotulo, ajuda, children }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_9.5rem] items-center gap-3 border-b border-slate-100 py-2.5 last:border-0 dark:border-slate-700/50">
      <div>
        <p className="text-sm text-slate-700 dark:text-slate-200">{rotulo}</p>
        {ajuda && <p className="text-xs text-slate-400">{ajuda}</p>}
      </div>
      {children}
    </div>
  );
}

function Kpi({ rotulo, valor, destaque, sub }) {
  return (
    <div className={`card p-4 ${destaque ? 'ring-2 ring-ouro-500/60' : ''}`}>
      <p className="label">{rotulo}</p>
      <p className={`numero mt-2 text-3xl ${destaque ? 'text-ouro-600' : 'text-slate-800 dark:text-slate-100'}`}>{valor}</p>
      {sub && <p className="mt-1.5 text-xs text-slate-400">{sub}</p>}
    </div>
  );
}

export default function Precificacao() {
  const [dados, setDados] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [sujo, setSujo] = useState(false);
  const [teste, setTeste] = useState({ custo: 100, origem: 'loja' });

  function carregar() {
    setErro('');
    api.precificacao().then((d) => {
      setDados(d);
      const c = normalizar(d.config);
      if (!d.configurada) {
        c.categorias_excluidas = d.sistema.despesas.map((x) => x.categoria).filter((x) => PARECE_FOLHA.test(x));
        c.folha = d.sistema.funcionarios.map((f) => ({ ...f, produtivo: true }));
        c.mecanicos = Math.max(1, d.sistema.funcionarios.length);
      }
      setCfg(c);
      setSujo(!d.configurada);
    }).catch((e) => setErro(e.message));
  }
  useEffect(carregar, []);

  const r = useMemo(() => (cfg && dados
    ? calcular(cfg, { despesas: dados.sistema.despesas, aliquota_simples: dados.sistema.aliquota_simples })
    : null), [cfg, dados]);

  const set = (k) => (v) => { setCfg((c) => ({ ...c, [k]: v })); setSujo(true); setOk(''); };
  const setPecas = (k) => (v) => { setCfg((c) => ({ ...c, pecas: { ...c.pecas, [k]: v } })); setSujo(true); setOk(''); };
  const setLista = (k, i, campo, v) => {
    setCfg((c) => ({ ...c, [k]: c[k].map((x, j) => (j === i ? { ...x, [campo]: v } : x)) }));
    setSujo(true); setOk('');
  };
  const addLista = (k, item) => { setCfg((c) => ({ ...c, [k]: [...c[k], item] })); setSujo(true); };
  const delLista = (k, i) => { setCfg((c) => ({ ...c, [k]: c[k].filter((_, j) => j !== i) })); setSujo(true); };
  const toggleCat = (cat) => {
    setCfg((c) => {
      const s = new Set(c.categorias_excluidas);
      s.has(cat) ? s.delete(cat) : s.add(cat);
      return { ...c, categorias_excluidas: [...s] };
    });
    setSujo(true); setOk('');
  };
  const setFaixa = (i, campo, v) => {
    setCfg((c) => ({ ...c, pecas: { ...c.pecas, faixas: c.pecas.faixas.map((f, j) => (j === i ? { ...f, [campo]: v } : f)) } }));
    setSujo(true); setOk('');
  };

  async function salvar() {
    setSalvando(true); setErro(''); setOk('');
    try {
      const limpo = {
        ...cfg,
        imposto_pct: cfg.imposto_pct === '' || cfg.imposto_pct === null ? null : Number(cfg.imposto_pct),
        folha: cfg.folha.filter((f) => f.nome || Number(f.valor)).map((f) => ({ nome: f.nome || 'Sem nome', valor: Number(f.valor) || 0, produtivo: !!f.produtivo })),
        custos_extras: cfg.custos_extras.filter((f) => f.nome || Number(f.valor)).map((f) => ({ nome: f.nome || 'Outro custo', valor: Number(f.valor) || 0 })),
        pecas: { ...cfg.pecas, faixas: cfg.pecas.faixas.map((f) => ({ ate: Number(f.ate) || 0, pct: Number(f.pct) || 0 })) },
      };
      const d = await api.salvarPrecificacao(limpo);
      setDados(d); setCfg(normalizar(d.config)); setSujo(false); recarregarTaxas();
      setOk('Salvo. A OS e o catálogo já usam os novos valores.');
    } catch (e) { setErro(e.message); } finally { setSalvando(false); }
  }

  if (erro && !cfg) return <div className="mx-auto max-w-5xl"><Alerta tipo="erro">{erro}</Alerta></div>;
  if (!cfg || !r) return <div className="mx-auto max-w-5xl space-y-4"><Skeleton className="h-28" /><Skeleton className="h-96" /></div>;

  const sis = dados.sistema;
  const excl = new Set(cfg.categorias_excluidas.map((x) => x.toLowerCase()));
  const lucroBrutoHoje = sis.receita_media - sis.pecas_media;
  const rendeHoje = r.horas_vendaveis ? lucroBrutoHoje / r.horas_vendaveis : 0;
  const impostoAuto = sis.aliquota_simples ?? 8;
  const imp = impostoPct(cfg, sis.aliquota_simples);

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-20">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-800 dark:text-slate-100">Precificação</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Hora técnica da oficina e markup das peças. A OS e o catálogo usam o que estiver salvo aqui.
          </p>
        </div>
        <button className="btn-primary" onClick={salvar} disabled={salvando || !sujo || !r.divisor_valido}>
          <Save className="h-4 w-4" />{salvando ? 'Salvando…' : sujo ? 'Salvar' : 'Salvo'}
        </button>
      </div>

      {erro && <Alerta tipo="erro" onFechar={() => setErro('')}>{erro}</Alerta>}
      {ok && <Alerta tipo="ok" onFechar={() => setOk('')}>{ok}</Alerta>}
      {!dados.configurada && (
        <Alerta tipo="aviso">
          Primeira vez aqui: puxei os funcionários e deixei as categorias de salário fora das despesas.
          Confira a folha (inclua o pró-labore) e salve.
        </Alerta>
      )}
      {!r.divisor_valido && <Alerta tipo="erro">Imposto + margem chegam a 100% ou mais. Diminua um dos dois.</Alerta>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi rotulo="Hora geral" valor={brl(r.hora_geral)} destaque sub={`calculada ${brl(r.hora_calculada)}`} />
        <Kpi rotulo="Hora diagnóstico" valor={brl(r.hora_diagnostico)} sub={`elétrica, injeção · × ${cfg.mult_diagnostico}`} />
        <Kpi rotulo="Custo por hora" valor={brl(r.custo_hora)} sub="ponto de equilíbrio" />
        <Kpi rotulo="Horas vendáveis" valor={`${r.horas_vendaveis} h`} sub="por mês" />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="titulo-secao mb-2">Horas</h2>
          <p className="mb-2 text-xs text-slate-400">Método Oficina Brasil: horas pagas menos a perda aceitável (manobra, espera de peça, aprovação).</p>
          <Linha rotulo="Mecânicos produtivos" ajuda="Quem passa meio dia nos carros conta 0,5"><Num valor={cfg.mecanicos} onChange={set('mecanicos')} passo="0.5" /></Linha>
          <Linha rotulo="Horas por semana"><Num valor={cfg.horas_semana} onChange={set('horas_semana')} sufixo="h" /></Linha>
          <Linha rotulo="Semanas por mês"><Num valor={cfg.semanas_mes} onChange={set('semanas_mes')} /></Linha>
          <Linha rotulo="Perda aceitável"><Num valor={cfg.perda_pct} onChange={set('perda_pct')} sufixo="%" /></Linha>
          <p className="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-500 dark:bg-slate-900/40 tnum">
            {r.horas_pagas_mecanico} h pagas − {cfg.perda_pct}% = {r.horas_por_mecanico} h por mecânico × {cfg.mecanicos} = <b>{r.horas_vendaveis} h/mês</b>
          </p>
        </section>

        <section className="card p-5">
          <h2 className="titulo-secao mb-2">Imposto e margem</h2>
          <Linha rotulo="Imposto sobre o faturamento" ajuda={cfg.imposto_pct === null || cfg.imposto_pct === '' ? `Vazio: usa ${impostoAuto}% ${sis.aliquota_simples != null ? '(alíquota do Simples na config fiscal)' : '(padrão)'}` : 'Apague para usar a alíquota da config fiscal'}>
            <Num valor={cfg.imposto_pct} onChange={set('imposto_pct')} sufixo="%" placeholder={String(impostoAuto)} />
          </Linha>
          <Linha rotulo="Margem de lucro" ajuda="Além do pró-labore, que já está no custo"><Num valor={cfg.margem_pct} onChange={set('margem_pct')} sufixo="%" /></Linha>
          <Linha rotulo="Multiplicador da hora de diagnóstico"><Num valor={cfg.mult_diagnostico} onChange={set('mult_diagnostico')} passo="0.05" min={1} sufixo="×" /></Linha>
          <Linha rotulo="Arredondar para cima de"><Num valor={cfg.arredondar} onChange={set('arredondar')} sufixo="R$" /></Linha>
          <p className="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-500 dark:bg-slate-900/40 tnum">
            {brl(r.custo_hora)} ÷ (1 − {imp}% − {cfg.margem_pct}%) = {brl(r.hora_calculada)} → <b>{brl(r.hora_geral)}</b>
          </p>
        </section>
      </div>

      <section className="card p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="titulo-secao">Folha e pró-labore</h2>
          <div className="flex gap-2">
            {sis.funcionarios.length > 0 && (
              <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => { set('folha')([...cfg.folha, ...sis.funcionarios.filter((f) => !cfg.folha.some((x) => x.nome === f.nome)).map((f) => ({ ...f, produtivo: true }))]); }}>
                <Users className="h-3.5 w-3.5" />Puxar funcionários
              </button>
            )}
            <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => addLista('folha', { nome: '', valor: '', produtivo: true })}>
              <Plus className="h-3.5 w-3.5" />Pessoa
            </button>
          </div>
        </div>
        <p className="mb-2 text-xs text-slate-400">Marque "Vende hora" para quem trabalha nos carros. Pró-labore dividido (parte mecânico, parte gestão) entra em duas linhas.</p>
        <div className="space-y-2">
          {cfg.folha.map((f, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 border-b border-slate-100 pb-2 last:border-0 sm:grid-cols-[minmax(0,1fr)_8.5rem_auto_auto] sm:border-0 sm:pb-0 dark:border-slate-700/50">
              <input className="input col-span-3 sm:col-span-1" placeholder="Nome / função" value={f.nome} onChange={(e) => setLista('folha', i, 'nome', e.target.value)} />
              <Num valor={f.valor} onChange={(v) => setLista('folha', i, 'valor', v)} sufixo="R$" />
              <label className="flex items-center gap-1.5 whitespace-nowrap text-xs text-slate-600 dark:text-slate-300">
                <input type="checkbox" checked={!!f.produtivo} onChange={(e) => setLista('folha', i, 'produtivo', e.target.checked)} />Vende hora
              </label>
              <button className="rounded p-2 text-slate-400 hover:text-rose-600" onClick={() => delLista('folha', i)} aria-label="Remover"><Trash2 className="h-4 w-4" /></button>
            </div>
          ))}
          {!cfg.folha.length && <p className="text-sm text-slate-400">Nenhuma pessoa na folha.</p>}
        </div>
        <div className="mt-3 flex flex-wrap justify-end gap-x-6 gap-y-1 text-sm tnum">
          <span className="text-slate-500">Produtiva <b className="text-slate-800 dark:text-slate-100">{brl(r.folha_produtiva)}</b></span>
          <span className="text-slate-500">Gestão <b className="text-slate-800 dark:text-slate-100">{brl(r.folha_gestao)}</b></span>
        </div>
      </section>

      <section className="card p-5">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <h2 className="titulo-secao">Despesas do sistema</h2>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            Média dos últimos
            <Num valor={cfg.meses_media} onChange={set('meses_media')} className="w-20" min={1} />
            meses fechados
          </div>
        </div>
        <p className="mb-3 text-xs text-slate-400">
          Despesas pagas de {sis.periodo.de} a {sis.periodo.ate}, por mês. Peças e impostos ficam fora (peça tem markup próprio).
          Desmarque o que não deve entrar. Mudou os meses? Salve para recalcular as médias.
        </p>
        <div className="divide-y divide-slate-100 dark:divide-slate-700/50">
          {sis.despesas.map((d) => {
            const fora = excl.has(d.categoria.toLowerCase());
            return (
              <label key={d.categoria} className={`flex cursor-pointer items-center justify-between gap-3 py-2 text-sm ${fora ? 'text-slate-400 line-through' : 'text-slate-700 dark:text-slate-200'}`}>
                <span className="flex items-center gap-2"><input type="checkbox" checked={!fora} onChange={() => toggleCat(d.categoria)} />{d.categoria}</span>
                <span className="tnum">{brl(d.media)}</span>
              </label>
            );
          })}
          {!sis.despesas.length && <p className="py-2 text-sm text-slate-400">Nenhuma despesa paga no período.</p>}
        </div>
        <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-700/50">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Outros custos mensais</p>
            <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => addLista('custos_extras', { nome: '', valor: '' })}><Plus className="h-3.5 w-3.5" />Custo</button>
          </div>
          {cfg.custos_extras.map((f, i) => (
            <div key={i} className="mb-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_8.5rem_auto]">
              <input className="input col-span-2 sm:col-span-1" placeholder="Ex.: aluguel ajustado, depreciação" value={f.nome} onChange={(e) => setLista('custos_extras', i, 'nome', e.target.value)} />
              <Num valor={f.valor} onChange={(v) => setLista('custos_extras', i, 'valor', v)} sufixo="R$" />
              <button className="rounded p-2 text-slate-400 hover:text-rose-600" onClick={() => delLista('custos_extras', i)} aria-label="Remover"><Trash2 className="h-4 w-4" /></button>
            </div>
          ))}
        </div>
        <div className="mt-3 flex items-center justify-between rounded-lg bg-maninho-700 px-4 py-3 text-white">
          <span className="text-sm">Custo mensal total</span>
          <span className="numero text-2xl">{brl(r.custo_mensal)}</span>
        </div>
      </section>

      <section className="card p-5">
        <h2 className="titulo-secao mb-3">Peças</h2>
        <div className="mb-4 flex rounded-lg border border-slate-200 p-1 dark:border-slate-700">
          {[['origem', 'Por origem (loja / distribuidora)'], ['faixa', 'Por faixa de valor']].map(([k, t]) => (
            <button key={k} onClick={() => setPecas('modo')(k)}
              className={`flex-1 rounded-md px-3 py-2 text-sm font-semibold ${cfg.pecas.modo === k ? 'bg-maninho-600 text-white' : 'text-slate-600 dark:text-slate-300'}`}>{t}</button>
          ))}
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <div>
            {cfg.pecas.modo === 'origem' ? (
              <>
                <Linha rotulo="Markup peça de loja"><Num valor={cfg.pecas.loja_pct} onChange={setPecas('loja_pct')} sufixo="%" /></Linha>
                <Linha rotulo="Markup peça de distribuidora"><Num valor={cfg.pecas.distribuidora_pct} onChange={setPecas('distribuidora_pct')} sufixo="%" /></Linha>
              </>
            ) : (
              <>
                <p className="mb-1 text-xs text-slate-400">Pelo custo unitário: peça mais barata, margem maior.</p>
                {cfg.pecas.faixas.map((f, i) => (
                  <div key={i} className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2 py-1.5">
                    <span className="text-sm text-slate-500">Até</span>
                    <Num valor={f.ate} onChange={(v) => setFaixa(i, 'ate', v)} sufixo="R$" />
                    <Num valor={f.pct} onChange={(v) => setFaixa(i, 'pct', v)} sufixo="%" />
                    <button className="rounded p-2 text-slate-400 hover:text-rose-600 disabled:opacity-30" disabled={cfg.pecas.faixas.length < 2}
                      onClick={() => setPecas('faixas')(cfg.pecas.faixas.filter((_, j) => j !== i))} aria-label="Remover faixa"><Trash2 className="h-4 w-4" /></button>
                  </div>
                ))}
                <div className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2 py-1.5">
                  <span className="text-sm text-slate-500">Acima</span><span />
                  <Num valor={cfg.pecas.acima_pct} onChange={setPecas('acima_pct')} sufixo="%" /><span className="w-8" />
                </div>
                <button className="btn-ghost mt-2 px-3 py-1.5 text-xs" onClick={() => {
                  const ult = cfg.pecas.faixas[cfg.pecas.faixas.length - 1];
                  setPecas('faixas')([...cfg.pecas.faixas, { ate: (Number(ult?.ate) || 0) * 2 || 100, pct: cfg.pecas.acima_pct }]);
                }}><Plus className="h-3.5 w-3.5" />Faixa</button>
              </>
            )}
            <p className="mt-3 text-xs text-slate-400">Preço = custo × (1 + markup) ÷ (1 − {imp}% de imposto). O markup fica inteiro depois do imposto.</p>
          </div>
          <div className="rounded-xl bg-slate-50 p-4 dark:bg-slate-900/40">
            <p className="label mb-3">Testar uma peça</p>
            <div className="grid grid-cols-2 gap-2">
              <Num valor={teste.custo} onChange={(v) => setTeste((t) => ({ ...t, custo: v }))} sufixo="R$" aria-label="Custo da peça" />
              <select className="input" value={teste.origem} onChange={(e) => setTeste((t) => ({ ...t, origem: e.target.value }))} disabled={cfg.pecas.modo === 'faixa'}>
                <option value="loja">Loja</option><option value="distribuidora">Distribuidora</option>
              </select>
            </div>
            <p className="mt-4 text-xs text-slate-500">Cobrar do cliente (+{markupPeca(cfg, teste.custo, teste.origem)}%)</p>
            <p className="numero mt-1 text-3xl text-ouro-600">{brl(precoPeca(cfg, teste.custo, teste.origem, imp))}</p>
          </div>
        </div>
      </section>

      {sis.receita_media > 0 && (
        <section className="card p-5">
          <h2 className="titulo-secao mb-3">Hoje x hora técnica</h2>
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <div className="space-y-1.5">
              <p className="flex justify-between"><span className="text-slate-500">Faturamento médio</span><b className="tnum">{brl(sis.receita_media)}</b></p>
              <p className="flex justify-between"><span className="text-slate-500">Peças e materiais pagos</span><b className="tnum">− {brl(sis.pecas_media)}</b></p>
              <p className="flex justify-between border-t border-slate-100 pt-1.5 dark:border-slate-700/50"><span className="text-slate-500">Mão de obra + margem de peças</span><b className="tnum">{brl(lucroBrutoHoje)}</b></p>
            </div>
            <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900/40">
              <p>Hoje cada hora vendável rende <b className="tnum">{brl(rendeHoje)}</b> e custa <b className="tnum">{brl(r.custo_hora)}</b>.</p>
              <p className="mt-1">Vendendo as {r.horas_vendaveis} h a {brl(r.hora_geral)}, a mão de obra sozinha traz <b className="tnum text-ouro-600">{brl(r.horas_vendaveis * r.hora_geral)}</b> por mês.</p>
            </div>
          </div>
          <p className="mt-2 text-xs text-slate-400">Média de {sis.os_media} OS pagas por mês no mesmo período.</p>
        </section>
      )}
    </div>
  );
}
