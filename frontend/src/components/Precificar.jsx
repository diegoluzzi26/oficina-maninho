import { useEffect, useRef, useState } from 'react';
import { Clock } from 'lucide-react';
import { api } from '../lib/api';
import { brl } from '../lib/format';
import { precoPeca, markupPeca, maoDeObra } from '../lib/precificacao';

/**
 * Ajudas de preço na OS e no catálogo, a partir da tela Precificação.
 * Sem precificação salva, não mostram nada (a OS segue como antes).
 *
 * As taxas são buscadas uma vez por carga da página e compartilhadas.
 */
let cache = null;
let pendente = null;
const ouvintes = new Set();

export function recarregarTaxas() {
  cache = null; pendente = null;
  return carregar();
}

function carregar() {
  if (cache) return Promise.resolve(cache);
  if (!pendente) {
    pendente = api.taxasPrecificacao()
      .then((t) => { cache = t; ouvintes.forEach((f) => f(t)); return t; })
      .catch(() => { cache = { configurada: false }; return cache; });
  }
  return pendente;
}

export function useTaxas() {
  const [t, setT] = useState(cache);
  useEffect(() => {
    ouvintes.add(setT);
    carregar().then(setT);
    return () => ouvintes.delete(setT);
  }, []);
  return t?.configurada ? t : null;
}

/**
 * Preço de venda sugerido pela regra de peças, a partir do custo digitado.
 * No modo por origem, a pessoa escolhe Loja/Distribuidora ali mesmo.
 */
export function SugestaoPeca({ custo, venda, onUsar }) {
  const t = useTaxas();
  const [origem, setOrigem] = useState('loja');
  const c = Number(custo);
  if (!t || !(c > 0)) return null;
  const cfg = { pecas: t.pecas };
  const preco = precoPeca(cfg, c, origem, t.imposto_pct);
  const mk = markupPeca(cfg, c, origem);
  const igual = Number(venda) === preco;
  return (
    <span className="inline-flex items-center gap-1 text-[11px]">
      {t.pecas.modo === 'origem' && (
        <span className="inline-flex overflow-hidden rounded border border-slate-200">
          {[['loja', 'Loja'], ['distribuidora', 'Dist.']].map(([k, r]) => (
            <button key={k} type="button" onClick={() => setOrigem(k)}
              className={`px-1.5 py-0.5 ${origem === k ? 'bg-maninho-600 text-white' : 'bg-white text-slate-500'}`}>{r}</button>
          ))}
        </span>
      )}
      <button type="button" onClick={() => onUsar(preco)} disabled={igual}
        title={`Custo × (1 + ${mk}%) ÷ (1 − ${t.imposto_pct}% de imposto)`}
        className="rounded border border-ouro-300 bg-ouro-100 px-1.5 py-0.5 font-semibold text-ouro-700 hover:bg-ouro-200 disabled:opacity-60">
        {igual ? `✓ ${brl(preco)}` : `Usar ${brl(preco)}`} <span className="font-normal">(+{mk}%)</span>
      </button>
    </span>
  );
}

/**
 * Botão de relógio ao lado do valor do serviço: digita as horas, escolhe
 * geral ou diagnóstico e o valor vira horas × hora técnica.
 */
export function HorasMaoDeObra({ onUsar }) {
  const t = useTaxas();
  const [aberto, setAberto] = useState(false);
  const [horas, setHoras] = useState('1');
  const [tipo, setTipo] = useState('geral');
  const ref = useRef(null);

  useEffect(() => {
    if (!aberto) return undefined;
    const fora = (e) => { if (ref.current && !ref.current.contains(e.target)) setAberto(false); };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [aberto]);

  if (!t) return null;
  const hora = tipo === 'diagnostico' ? t.hora_diagnostico : t.hora_geral;
  const valor = maoDeObra(horas, hora);

  return (
    <span ref={ref} className="relative inline-flex">
      <button type="button" onClick={() => setAberto((a) => !a)}
        className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:border-maninho-400 hover:text-maninho-700"
        title="Calcular pela hora técnica" aria-label="Calcular pela hora técnica">
        <Clock className="h-3.5 w-3.5" />
      </button>
      {aberto && (
        <div className="absolute right-0 top-full z-30 mt-1 w-64 rounded-lg border border-slate-200 bg-white p-3 shadow-lg">
          <p className="label mb-2">Mão de obra por horas</p>
          <div className="mb-2 flex overflow-hidden rounded-md border border-slate-200 text-xs">
            {[['geral', `Geral ${brl(t.hora_geral)}`], ['diagnostico', `Diagnóstico ${brl(t.hora_diagnostico)}`]].map(([k, r]) => (
              <button key={k} type="button" onClick={() => setTipo(k)}
                className={`flex-1 px-2 py-1.5 ${tipo === k ? 'bg-maninho-600 text-white' : 'text-slate-600'}`}>{r}</button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input type="number" min="0" step="0.25" autoFocus className="input w-20 py-1.5 text-xs tnum"
              value={horas} onChange={(e) => setHoras(e.target.value)} aria-label="Horas" />
            <span className="text-xs text-slate-500">h × {brl(hora)}</span>
          </div>
          <button type="button" className="btn-primary mt-3 w-full px-3 py-1.5 text-xs"
            disabled={!(Number(horas) > 0)}
            onClick={() => { onUsar(valor, Number(horas)); setAberto(false); }}>
            Usar {brl(valor)}
          </button>
        </div>
      )}
    </span>
  );
}

/**
 * Preço sugerido de um serviço do catálogo pelo tempo estimado.
 * Com `onUsar`, vira dois botões (geral / diagnóstico) que preenchem o valor.
 */
export function PrecoSugeridoServico({ minutos, onUsar }) {
  const t = useTaxas();
  const m = Number(minutos);
  if (!t || !(m > 0)) return null;
  const h = m / 60;
  const geral = maoDeObra(h, t.hora_geral);
  const diag = maoDeObra(h, t.hora_diagnostico);
  if (onUsar) {
    return (
      <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
        Pela hora técnica:
        {[['Geral', geral], ['Diagnóstico', diag]].map(([r, v]) => (
          <button key={r} type="button" onClick={() => onUsar(v)}
            className="rounded border border-ouro-300 bg-ouro-100 px-1.5 py-0.5 font-semibold text-ouro-700 hover:bg-ouro-200">
            {r} {brl(v)}
          </button>
        ))}
      </span>
    );
  }
  return (
    <span className="text-[11px] text-slate-400 tnum" title="Tempo estimado × hora técnica">
      pela hora: {brl(geral)} · diag. {brl(diag)}
    </span>
  );
}
