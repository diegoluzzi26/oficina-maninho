import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell,
  PieChart, Pie,
} from 'recharts';
import { api, getUser } from '../lib/api';
import { brl, brlCurto, nomeMes, telefone, rotuloForma, data } from '../lib/format';
import { Skeleton, Alerta, Vazio, Modal, Spinner } from '../components/ui';
import { useDensidade, ToggleDensidade } from '../lib/densidade';

const AZUL = '#0f2e4d';
const OURO = '#f97316';
const VERDE = '#059669';
const VERMELHO = '#DC2626';

const CORES_FORMA = ['#0f2e4d', '#f97316', '#059669', '#0EA5E9', '#EC4899', '#8B5CF6', '#14b8a6', '#64748B'];

function Kpi({ titulo, valor, sub, tomValor = 'normal', atraso = 0, preset, onClick }) {
  const cor = {
    normal: 'text-slate-800',
    marca: 'text-maninho-600',
    verde: 'text-emerald-600',
    vermelho: 'text-rose-600',
  }[tomValor];
  const clicavel = typeof onClick === 'function';
  const Tag = clicavel ? 'button' : 'div';
  return (
    <Tag onClick={onClick}
      className={`card anima block w-full text-left ${preset?.kpiPad || 'p-5'}
        ${clicavel ? 'cursor-pointer transition hover:border-maninho-400 hover:shadow-md'
          + ' focus:outline-none focus:ring-2 focus:ring-maninho-600/30' : ''}`}
      style={{ animationDelay: `${atraso}ms` }}>
      <p className="label flex items-center gap-1">
        {titulo}
        {clicavel && <span className="text-maninho-500" aria-hidden>›</span>}
      </p>
      <p className={`numero mt-2 ${preset?.kpiValor || 'text-[30px]'} ${cor}`}>{valor}</p>
      {sub && <p className="mt-2 text-xs text-slate-500">{sub}</p>}
    </Tag>
  );
}

function TooltipMoeda({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-slate-200 bg-white px-3 py-2 shadow-lift">
      {label && <p className="mb-1 text-xs font-semibold text-slate-500">{label}</p>}
      {payload.map((p) => (
        <p key={p.dataKey || p.name} className="tnum text-sm font-semibold text-maninho-700">
          {p.name && `${p.name}: `}{brl(p.value)}
        </p>
      ))}
    </div>
  );
}

function BotoesResumo() {
  const usuario = getUser();
  const [enviando, setEnviando] = useState('');
  if (usuario?.role !== 'admin') return null;

  async function enviar(tipo) {
    const label = tipo === 'mensal' ? 'do mês passado' : 'da semana passada';
    if (!confirm(`Enviar resumo ${label} pro WhatsApp cadastrado em Configurações?`)) return;
    setEnviando(tipo);
    try {
      const fn = tipo === 'mensal' ? api.enviarResumoMensal : api.enviarResumoSemanal;
      const r = await fn();
      if (r.enviado) alert(`✓ Enviado pra ${r.para}`);
      else if (r.motivo === 'sem-destinatario') {
        alert('Nenhum número configurado. Vai em Configurações → "Meu WhatsApp" e cadastra.');
      } else alert(`Não enviado: ${r.motivo}`);
    } catch (e) {
      alert(`Erro: ${e.message}`);
    } finally { setEnviando(''); }
  }

  return (
    <div className="flex flex-wrap gap-2">
      <button onClick={() => enviar('mensal')} disabled={!!enviando}
        className="btn-ghost text-xs">
        {enviando === 'mensal' ? '…' : '📊 Enviar resumo do mês'}
      </button>
      <button onClick={() => enviar('semanal')} disabled={!!enviando}
        className="btn-ghost text-xs">
        {enviando === 'semanal' ? '…' : '📅 Enviar resumo da semana'}
      </button>
    </div>
  );
}

// Converte markdown básico do parecer (## título, **negrito**) em HTML enxuto.
// Não usa dangerouslySetInnerHTML — quebra em elementos React.
function renderMarkdown(texto) {
  const linhas = texto.split('\n');
  return linhas.map((l, i) => {
    if (l.startsWith('## ')) {
      return <h3 key={i} className="mt-4 mb-1.5 font-display text-[15px] font-bold uppercase tracking-wide text-maninho-700">
        {l.replace(/^##\s+/, '')}
      </h3>;
    }
    if (l.trim() === '') return null;
    // Substitui **texto** por <strong>
    const partes = l.split(/(\*\*[^*]+\*\*)/g).map((p, j) => {
      if (p.startsWith('**') && p.endsWith('**')) {
        return <strong key={j}>{p.slice(2, -2)}</strong>;
      }
      return p;
    });
    return <p key={i} className="mb-1 text-sm text-slate-700">{partes}</p>;
  });
}

function ParecerIA({ refMes, aberto, onFechar }) {
  const [parecer, setParecer] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [iaConfigurada, setIaConfigurada] = useState(true);

  useEffect(() => {
    if (!aberto) return;
    let cancelado = false;
    setParecer(''); setErro(''); setCarregando(true);
    (async () => {
      try {
        const s = await api.iaStatus();
        if (cancelado) return;
        setIaConfigurada(s.configurada);
        // Sem chave configurada: mostra só o aviso, não força o 422 do parecer.
        if (!s.configurada) return;
        const r = await api.iaParecer({ ano: refMes.ano, mes: refMes.mes });
        if (!cancelado) setParecer(r.parecer);
      } catch (e) {
        if (!cancelado) setErro(e.message);
      } finally {
        if (!cancelado) setCarregando(false);
      }
    })();
    return () => { cancelado = true; };
  }, [aberto, refMes.ano, refMes.mes]);

  async function regerar() {
    setCarregando(true); setErro(''); setParecer('');
    try {
      const r = await api.iaParecer({ ano: refMes.ano, mes: refMes.mes });
      setParecer(r.parecer);
    } catch (e) { setErro(e.message); }
    finally { setCarregando(false); }
  }

  return (
    <Modal aberto={aberto} largura="max-w-2xl" onFechar={onFechar}
      titulo={`🧠 Parecer da IA — ${nomeMes(refMes.mes)}/${refMes.ano}`}>
      {!iaConfigurada && !carregando && (
        <Alerta tipo="aviso">
          A IA não está configurada. Peça o admin pra adicionar <code>ANTHROPIC_API_KEY</code> no <code>.env</code> do servidor.
        </Alerta>
      )}
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      {carregando ? (
        <div className="flex flex-col items-center justify-center gap-3 py-10">
          <Spinner className="h-6 w-6" />
          <p className="text-sm text-slate-500">Analisando os números do mês…</p>
          <p className="text-[11px] text-slate-400">isso pode levar 10-30 segundos</p>
        </div>
      ) : parecer ? (
        <>
          <div className="rounded-md border border-slate-200 bg-slate-50/60 p-4">
            {renderMarkdown(parecer)}
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-3">
            <p className="text-[11px] text-slate-400">
              Gerado por Claude · custo aproximado: R$ 0,05
            </p>
            <button onClick={regerar} className="btn-ghost text-xs">↻ Gerar novo</button>
          </div>
        </>
      ) : null}
    </Modal>
  );
}

/** Lista as OSs por trás do KPI "Desconto dado" — abre ao clicar no card. */
function ModalDescontos({ refMes, aberto, onFechar }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');

  useEffect(() => {
    if (!aberto) return undefined;
    let cancelado = false;
    setDados(null); setErro('');
    api.descontosDoMes(refMes)
      .then((d) => !cancelado && setDados(d))
      .catch((e) => !cancelado && setErro(e.message));
    return () => { cancelado = true; };
  }, [aberto, refMes.ano, refMes.mes]);

  return (
    <Modal aberto={aberto} largura="max-w-2xl" onFechar={onFechar}
      titulo={`Descontos dados — ${nomeMes(refMes.mes)}/${refMes.ano}`}>
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      {!dados ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>
      ) : dados.dados.length === 0 ? (
        <Vazio titulo="Nenhum desconto neste mês"
          descricao="Aqui aparecem as OSs pagas por menos que o valor cobrado." />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-b border-slate-200 bg-slate-50/80">
                <tr>
                  <th className="th w-14">Nº</th>
                  <th className="th">Cliente</th>
                  <th className="th">Veículo</th>
                  <th className="th w-24 text-right">Cobrado</th>
                  <th className="th w-24 text-right">Pago</th>
                  <th className="th w-24 text-right">Desconto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dados.dados.map((o) => (
                  <tr key={o.id} className="transition hover:bg-maninho-50/60">
                    <td className="td tnum font-semibold text-maninho-600">{o.numero_os}</td>
                    <td className="td">
                      <p className="text-sm font-medium text-slate-800">{o.cliente_nome}</p>
                      <p className="text-[11px] text-slate-400">
                        {data(o.paga_em)} · {rotuloForma(o.forma_pagamento)}
                      </p>
                    </td>
                    <td className="td">
                      <p className="font-mono text-xs font-semibold text-slate-700">{o.placa}</p>
                      <p className="text-xs text-slate-500">{o.marca} {o.modelo}</p>
                    </td>
                    <td className="td tnum text-right text-slate-600">{brl(o.valor_cobrado)}</td>
                    <td className="td tnum text-right text-slate-800">{brl(o.valor_pago)}</td>
                    <td className="td tnum text-right font-semibold text-rose-600">
                      −{brl(o.desconto_dado)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-slate-200 pt-3">
            <span className="text-xs text-slate-500">
              {dados.dados.length} OS com desconto
            </span>
            <span className="tnum text-sm">
              <span className="text-slate-500">Total de desconto </span>
              <span className="font-display text-lg font-bold text-rose-600">−{brl(dados.total)}</span>
            </span>
          </div>
        </>
      )}
    </Modal>
  );
}

/**
 * OS abertas no mês por categoria de atendimento (barra = parte do total
 * de OS do mês com categoria) e receita das pagas no mês.
 */
function PorCategoria({ dados, mes }) {
  const { categorias, sem_categoria: semCategoria } = dados;
  const maior = Math.max(1, ...categorias.map((c) => c.qtd_os));
  const algum = categorias.some((c) => c.qtd_os > 0 || c.receita > 0);
  return (
    <div className="card anima p-5" style={{ animationDelay: '520ms' }}>
      <h2 className="titulo-secao">O que trouxe carro pra oficina</h2>
      <p className="mb-4 text-xs text-slate-500">
        Ordens abertas em {nomeMes(mes)} por categoria · receita das pagas no mês
      </p>
      {!algum ? (
        <Vazio titulo="Nenhuma OS com categoria neste mês"
          descricao="Marque o que trouxe o carro ao abrir a OS ou no detalhe dela." />
      ) : (
        <ul className="space-y-3">
          {categorias.map((c) => (
            <li key={c.id}>
              <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                <span className="font-semibold text-slate-800">{c.nome}</span>
                <span className="tnum text-xs text-slate-500">
                  <b className="text-sm text-maninho-700">{c.qtd_os}</b> {c.qtd_os === 1 ? 'ordem' : 'ordens'}
                  {' · '}{brl(c.receita)}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full transition-all"
                  style={{ width: `${(c.qtd_os / maior) * 100}%`, backgroundColor: c.cor }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {semCategoria > 0 && (
        <p className="mt-4 text-xs text-slate-500">
          {semCategoria} {semCategoria === 1 ? 'ordem aberta' : 'ordens abertas'} no mês sem categoria marcada.
        </p>
      )}
    </div>
  );
}

export default function Dashboard() {
  const hoje = new Date();
  const [ref, setRef] = useState({ ano: hoje.getFullYear(), mes: hoje.getMonth() + 1 });
  const [painel, setPainel] = useState(null);
  const [retornos, setRetornos] = useState([]);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);
  const { densidade, setDensidade, preset } = useDensidade();
  const [parecerAberto, setParecerAberto] = useState(false);
  const [descontosAberto, setDescontosAberto] = useState(false);
  const [baixando, setBaixando] = useState(false);

  async function baixarExcel() {
    setBaixando(true);
    try {
      await api.baixarExcelMes(ref.ano, ref.mes);
    } catch (e) {
      alert(`Erro ao baixar: ${e.message}`);
    } finally { setBaixando(false); }
  }

  useEffect(() => {
    let cancelado = false;
    setCarregando(true); setErro('');

    // Retornos só existem no plano com follow-up (403 nos demais → lista vazia).
    Promise.all([api.painelMes(ref), api.retornosDoMes(ref).catch(() => [])])
      .then(([p, r]) => {
        if (cancelado) return;
        setPainel(p); setRetornos(r);
      })
      .catch((e) => !cancelado && setErro(e.message))
      .finally(() => !cancelado && setCarregando(false));

    return () => { cancelado = true; };
  }, [ref.ano, ref.mes]);

  function mudarMes(delta) {
    setRef((r) => {
      let m = r.mes + delta;
      let a = r.ano;
      if (m > 12) { m = 1; a += 1; }
      if (m < 1)  { m = 12; a -= 1; }
      return { ano: a, mes: m };
    });
  }

  const eMesAtual = ref.ano === hoje.getFullYear() && ref.mes === hoje.getMonth() + 1;

  if (carregando && !painel) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-[68px]" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0,1,2,3].map((i) => <Skeleton key={i} className="h-[116px]" />)}
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <Skeleton className="h-[300px]" /><Skeleton className="h-[300px]" />
        </div>
      </div>
    );
  }
  if (erro) return <Alerta tipo="erro">{erro}</Alerta>;
  if (!painel) return null;

  const emAberto = painel.em_aberto.reduce((s, x) => s + x.qtd, 0);
  const valorEmAberto = painel.em_aberto.reduce((s, x) => s + x.valor, 0);
  const variacao = painel.comparativo.variacao_percentual;

  return (
    <div className="space-y-6">
      {/* Cabeçalho + seletor de mês */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[26px] font-semibold uppercase tracking-wide text-maninho-800">
            Painel {eMesAtual && '— mês atual'}
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Receita, despesa e retornos programados de {nomeMes(painel.referencia.mes)} de {painel.referencia.ano}.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <BotoesResumo />
            {getUser()?.role === 'admin' && (
              <button onClick={() => setParecerAberto(true)}
                className="btn-ghost text-xs">
                🧠 Parecer da IA
              </button>
            )}
            <button onClick={baixarExcel} disabled={baixando}
              className="btn-ghost text-xs">
              {baixando ? '⌛ Gerando…' : '📥 Baixar Excel'}
            </button>
            <ToggleDensidade densidade={densidade} setDensidade={setDensidade} />
          </div>
        </div>
        <div className="flex items-center gap-2 rounded-md border border-slate-300 bg-white p-1 shadow-sm">
          <button onClick={() => mudarMes(-1)}
            className="rounded px-2 py-1 text-slate-600 hover:bg-slate-100">◀</button>
          <span className="tnum px-3 text-sm font-semibold text-slate-800">
            {nomeMes(painel.referencia.mes)}/{painel.referencia.ano}
          </span>
          <button onClick={() => mudarMes(1)}
            disabled={eMesAtual}
            className="rounded px-2 py-1 text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-300">▶</button>
          {!eMesAtual && (
            <button onClick={() => setRef({ ano: hoje.getFullYear(), mes: hoje.getMonth() + 1 })}
              className="ml-1 rounded bg-maninho-50 px-2 py-1 text-xs font-semibold text-maninho-700 hover:bg-maninho-100">
              Voltar ao mês atual
            </button>
          )}
        </div>
      </div>

      {/* Meta mensal — só aparece se configurada */}
      {painel.meta && painel.meta > 0 && (() => {
        const pct = Math.min(100, (painel.receita / painel.meta) * 100);
        const pctReal = (painel.receita / painel.meta) * 100;
        const atingiu = painel.receita >= painel.meta;
        return (
          <div className="card anima p-5">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 className="titulo-secao">Meta do mês</h2>
                <p className="text-xs text-slate-500">
                  {atingiu
                    ? `🎯 Meta batida! ${(pctReal - 100).toFixed(1).replace('.', ',')}% acima.`
                    : painel.dias_restantes > 0
                      ? `Faltam ${brl(painel.meta - painel.receita)} em ${painel.dias_restantes} ${painel.dias_restantes === 1 ? 'dia' : 'dias'}`
                      : `Fechou em ${brl(painel.receita)} — ${brl(painel.meta - painel.receita)} abaixo da meta.`}
                </p>
              </div>
              <div className="text-right">
                <p className="tnum font-display text-2xl font-bold text-maninho-700">
                  {brl(painel.receita)} <span className="text-sm font-normal text-slate-500">de {brl(painel.meta)}</span>
                </p>
                <p className="text-[11px] text-slate-500">
                  {pctReal.toFixed(1).replace('.', ',')}%
                  {painel.projecao_fechamento && painel.dias_restantes > 0 && (
                    <> · projeção fecha em <b>{brl(painel.projecao_fechamento)}</b></>
                  )}
                </p>
              </div>
            </div>
            <div className="mt-3 h-3 overflow-hidden rounded-full bg-slate-100">
              <div className={`h-full rounded-full transition-all ${atingiu ? 'bg-emerald-500' : 'bg-maninho-600'}`}
                style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })()}

      {/* KPIs do mês */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi titulo="Receita" valor={brl(painel.receita)} preset={preset}
          tomValor="marca"
          sub={`${painel.qtd_os} ${painel.qtd_os === 1 ? 'ordem paga' : 'ordens pagas'}`}
          atraso={0} />
        <Kpi titulo="Despesa paga" valor={brl(painel.despesa)} preset={preset}
          tomValor="vermelho"
          sub="Contas quitadas neste mês" atraso={60} />
        <Kpi titulo="Lucro" valor={brl(painel.lucro)} preset={preset}
          tomValor={painel.lucro >= 0 ? 'verde' : 'vermelho'}
          sub={painel.lucro >= 0 ? 'Receita − despesa' : 'No vermelho'}
          atraso={120} />
        <Kpi titulo="Na oficina agora" valor={String(emAberto)} preset={preset}
          sub={emAberto ? `${brl(valorEmAberto)} a receber` : 'Nada em aberto'}
          atraso={180} />
      </div>

      {/* Ticket + descontos + comparativo + variação */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi titulo="Ticket médio" valor={brl(painel.ticket_medio)} preset={preset}
          sub={`${painel.clientes_atendidos} clientes atendidos`} atraso={240} />
        <Kpi titulo="Desconto dado" preset={preset}
          valor={brl(painel.desconto_total_mes || 0)}
          tomValor={painel.desconto_total_mes > 0 ? 'vermelho' : 'normal'}
          onClick={painel.desconto_total_mes > 0 ? () => setDescontosAberto(true) : undefined}
          sub={painel.desconto_total_mes > 0
            ? 'Clique para ver as OS com desconto'
            : 'Nenhum desconto no mês'}
          atraso={260} />
        <Kpi titulo="Mês anterior" valor={brl(painel.comparativo.mes_anterior)} preset={preset}
          sub={`${painel.comparativo.qtd_anterior} OS pagas`} atraso={280} />
        <Kpi titulo="Variação vs anterior" preset={preset}
          tomValor={variacao === null ? 'normal' : variacao >= 0 ? 'verde' : 'vermelho'}
          valor={variacao === null ? '—' :
            `${variacao >= 0 ? '▲' : '▼'} ${Math.abs(variacao).toFixed(1).replace('.', ',')}%`}
          sub={variacao === null ? 'Sem base de comparação' :
            variacao >= 0 ? 'Melhor que o mês anterior' : 'Pior que o mês anterior'}
          atraso={320} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Clientes para chamar */}
        <div className="card anima p-5" style={{ animationDelay: '360ms' }}>
          <div className="mb-3 flex items-baseline justify-between">
            <div>
              <h2 className="titulo-secao">Clientes para chamar este mês</h2>
              <p className="text-xs text-slate-500">
                Retornos agendados a partir de serviços com intervalo configurado no catálogo.
              </p>
            </div>
            <Link to="/followup?aba=revisoes" className="text-xs font-semibold text-maninho-600 hover:underline">
              Ver todos
            </Link>
          </div>
          {retornos.length === 0 ? (
            <Vazio titulo="Nenhum retorno programado"
              descricao="Configure o intervalo de retorno em serviços do catálogo (ex: troca de óleo → 6 meses) para começar a ver clientes aqui." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {retornos.slice(0, 6).map((r) => (
                <li key={r.id} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-800">{r.cliente_nome}</p>
                    <p className="text-xs text-slate-500">
                      {r.servico_nome} · {telefone(r.cliente_telefone)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="tnum text-xs font-semibold text-maninho-700">
                      {new Date(r.agendado_para).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      {r.dias_para < 0 ? `${-r.dias_para}d atrasado`
                        : r.dias_para === 0 ? 'hoje'
                        : `em ${r.dias_para}d`}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Recebimento por forma */}
        <div className="card anima p-5" style={{ animationDelay: '420ms' }}>
          <h2 className="titulo-secao">Recebimento por forma</h2>
          <p className="mb-4 text-xs text-slate-500">Total recebido em {nomeMes(painel.referencia.mes)}</p>

          {painel.por_forma.length === 0 ? (
            <Vazio titulo="Nenhum recebimento neste mês" />
          ) : (
            <div className="grid items-center gap-4 sm:grid-cols-[180px_1fr]">
              <ResponsiveContainer width="100%" height={preset.graficoMedio}>
                <PieChart>
                  <Pie data={painel.por_forma} dataKey="total" nameKey="forma"
                    innerRadius={44} outerRadius={72} paddingAngle={2}>
                    {painel.por_forma.map((_, i) => (
                      <Cell key={i} fill={CORES_FORMA[i % CORES_FORMA.length]} />
                    ))}
                  </Pie>
                  <Tooltip content={<TooltipMoeda />} />
                </PieChart>
              </ResponsiveContainer>
              <ul className="space-y-1.5">
                {painel.por_forma.map((f, i) => (
                  <li key={f.forma} className="flex items-center gap-2 text-sm">
                    <span className="h-2 w-2 rounded-sm"
                      style={{ background: CORES_FORMA[i % CORES_FORMA.length] }} />
                    <span className="flex-1 text-slate-700">{rotuloForma(f.forma)}</span>
                    <span className="tnum font-semibold text-slate-800">{brl(f.total)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {/* Frota atendida no mês */}
      {(painel.top_marcas.length > 0 || painel.top_modelos.length > 0) && (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Top marcas */}
          <div className="card anima p-5" style={{ animationDelay: '460ms' }}>
            <h2 className="titulo-secao">Marcas mais atendidas</h2>
            <p className="mb-4 text-xs text-slate-500">Por número de ordens em {nomeMes(painel.referencia.mes)}</p>

            {painel.top_marcas.length === 0 ? (
              <Vazio titulo="Nenhuma OS neste mês" />
            ) : (
              <ResponsiveContainer width="100%" height={Math.max(preset.graficoMedio, painel.top_marcas.length * 40)}>
                <BarChart data={painel.top_marcas} layout="vertical"
                  margin={{ top: 0, right: 16, bottom: 0, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                  <XAxis type="number" allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="marca" width={120}
                    tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
                  <Tooltip content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const d = payload[0].payload;
                    return (
                      <div className="rounded-md border border-slate-200 bg-white px-3 py-2 shadow-lift">
                        <p className="text-sm font-semibold text-maninho-700">{d.marca}</p>
                        <p className="text-xs text-slate-600">
                          {d.qtd_os} {d.qtd_os === 1 ? 'ordem' : 'ordens'} · {d.qtd_carros} {d.qtd_carros === 1 ? 'carro' : 'carros'}
                        </p>
                      </div>
                    );
                  }} cursor={{ fill: '#2B3D8F', fillOpacity: 0.05 }} />
                  <Bar dataKey="qtd_os" radius={[0, 4, 4, 0]} maxBarSize={24}>
                    {painel.top_marcas.map((_, i) => (
                      <Cell key={i} fill={i === 0 ? OURO : AZUL} fillOpacity={i === 0 ? 1 : 0.82} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          {/* Top modelos */}
          <div className="card anima p-5" style={{ animationDelay: '500ms' }}>
            <h2 className="titulo-secao">Modelos mais atendidos</h2>
            <p className="mb-4 text-xs text-slate-500">Top {painel.top_modelos.length} do mês</p>

            {painel.top_modelos.length === 0 ? (
              <Vazio titulo="Sem dados neste mês" />
            ) : (
              <ul className="divide-y divide-slate-100">
                {painel.top_modelos.map((m, i) => (
                  <li key={`${m.marca}-${m.modelo}-${i}`}
                    className="flex items-center gap-3 py-2">
                    <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full
                                      text-[11px] font-bold
                      ${i === 0 ? 'bg-ouro-500 text-maninho-800' : 'bg-maninho-50 text-maninho-600'}`}>
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-800">
                        {m.marca} <span className="font-normal text-slate-600">{m.modelo}</span>
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="tnum text-sm font-bold text-maninho-700">{m.qtd_os}</p>
                      <p className="text-[10px] text-slate-500">
                        {m.qtd_os === 1 ? 'ordem' : 'ordens'}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* O que trouxe carro pra oficina (categorias marcadas na OS) */}
      {painel.por_categoria && (
        <PorCategoria dados={painel.por_categoria} mes={painel.referencia.mes} />
      )}

      {/* Top serviços do mês */}
      <div className="card anima p-5" style={{ animationDelay: '540ms' }}>
        <h2 className="titulo-secao">Serviços que mais renderam</h2>
        <p className="mb-4 text-xs text-slate-500">Top 5 no mês por receita</p>

        {painel.top_servicos.length === 0 ? (
          <Vazio titulo="Nenhum serviço faturado" />
        ) : (
          <ResponsiveContainer width="100%" height={Math.max(preset.graficoMedio, painel.top_servicos.length * 40)}>
            <BarChart data={painel.top_servicos} layout="vertical"
              margin={{ top: 0, right: 16, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
              <XAxis type="number" tickFormatter={brlCurto}
                tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
              <YAxis type="category" dataKey="nome_servico" width={200}
                tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
              <Tooltip content={<TooltipMoeda />} cursor={{ fill: '#2B3D8F', fillOpacity: 0.05 }} />
              <Bar dataKey="receita" radius={[0, 4, 4, 0]} maxBarSize={24}>
                {painel.top_servicos.map((_, i) => (
                  <Cell key={i} fill={i === 0 ? OURO : AZUL} fillOpacity={i === 0 ? 1 : 0.82} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>

      {parecerAberto && (
        <ParecerIA refMes={ref} aberto onFechar={() => setParecerAberto(false)} />
      )}

      <ModalDescontos refMes={ref} aberto={descontosAberto}
        onFechar={() => setDescontosAberto(false)} />
    </div>
  );
}
