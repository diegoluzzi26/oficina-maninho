import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../lib/api';
import CabecalhoImpressao from '../components/CabecalhoImpressao';
import { CAMBIOS, CAMPOS, agrupar, rotuloEixo } from '../lib/checklist';
import { dataHora, telefone } from '../lib/format';

/** Resposta no papel: quadradinho marcado ou vazio (dá pra preencher à mão). */
function Opcao({ marcada, children }) {
  return (
    <span className={`mr-2 inline-flex items-center gap-1 whitespace-nowrap ${marcada ? 'font-bold text-slate-900' : 'text-slate-500'}`}>
      <span className="inline-grid h-3 w-3 place-items-center border border-slate-500 text-[9px] leading-none">
        {marcada ? '✕' : ''}
      </span>
      {children}
    </span>
  );
}

function LinhaPapel({ linha }) {
  return (
    <div className="text-[10.5px] leading-[1.5]">
      {linha.eixo && <span className="inline-block w-10 text-slate-600">{rotuloEixo(linha.eixo)}</span>}
      {linha.opcoes.map((o) => (
        <Opcao key={o.valor} marcada={linha.estado === o.valor}>{o.texto}</Opcao>
      ))}
      {linha.campos.filter((c) => c !== 'cambio').map((c) => (
        <span key={c} className="mr-2 whitespace-nowrap text-slate-600">
          {CAMPOS[c].rotulo}: {linha.detalhes[c]
            ? <b className="text-slate-900">{linha.detalhes[c]}</b> : '________'}
        </span>
      ))}
      {linha.campos.includes('cambio') && (
        <div>
          {CAMBIOS.map((c) => (
            <Opcao key={c.valor} marcada={linha.detalhes.cambio === c.valor}>{c.texto}</Opcao>
          ))}
        </div>
      )}
      {linha.observacao && <p className="text-slate-700">Obs.: {linha.observacao}</p>}
    </div>
  );
}

export default function ImprimirChecklist() {
  const { id } = useParams();
  const [os, setOS] = useState(null);
  const [checklist, setChecklist] = useState(null);
  const [erro, setErro] = useState('');

  useEffect(() => {
    Promise.all([api.ordem(id), api.checklistOS(id).catch((e) => {
      if (e.status === 404) return null;
      throw e;
    })])
      .then(([o, cl]) => { setOS(o); setChecklist(cl); })
      .catch((e) => setErro(e.message));
  }, [id]);

  if (erro) return <div className="p-10 text-rose-700">Erro: {erro}</div>;
  if (!os)  return <div className="p-10 text-slate-500">Carregando…</div>;

  return (
    <div className="mx-auto max-w-[210mm] bg-white p-8 text-slate-800 print:p-6">
      <CabecalhoImpressao />

      <div className="mb-5 flex items-baseline justify-between">
        <div>
          <p className="text-xs uppercase tracking-wide text-slate-500">
            Checklist de inspeção
          </p>
          <h1 className="tnum font-display text-3xl font-bold text-slate-900">
            OS Nº {os.numero_os}
          </h1>
        </div>
        <div className="text-right text-xs text-slate-500">
          <p>Aberta em <b className="text-slate-700">{dataHora(os.aberta_em)}</b></p>
          {os.criado_por_nome && <p>por {os.criado_por_nome}</p>}
        </div>
      </div>

      <div className="mb-5 grid grid-cols-2 gap-6 rounded border border-slate-200 p-4">
        <div>
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Cliente
          </p>
          <p className="text-sm font-semibold">{os.cliente_nome}</p>
          <p className="text-xs text-slate-600">Cliente nº {os.numero_cliente}</p>
          <p className="text-xs text-slate-600">{telefone(os.cliente_telefone)}</p>
        </div>
        <div>
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Veículo
          </p>
          <p className="text-sm font-semibold">
            {os.marca} {os.modelo} {os.ano ? `· ${os.ano}` : ''}
          </p>
          <p className="font-mono text-xs text-slate-600">Placa {os.placa}</p>
          {os.km_entrada && (
            <p className="text-xs text-slate-600">
              KM na entrada: {Number(os.km_entrada).toLocaleString('pt-BR')}
            </p>
          )}
        </div>
      </div>

      {os.observacoes && (
        <div className="mb-5 rounded border-l-2 border-slate-400 bg-slate-50 p-3 text-sm">
          <p className="mb-0.5 text-[10px] font-semibold uppercase text-slate-500">Observação do cliente</p>
          <p className="text-slate-700">{os.observacoes}</p>
        </div>
      )}

      {!checklist ? (
        <div className="my-8 rounded border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
          Nenhum checklist iniciado para esta OS.
        </div>
      ) : (
        <>
          {checklist.modelo === 'revisao' && (
            <p className="mb-4 text-sm">
              <span className="text-slate-500">Técnico: </span>
              <b>{checklist.tecnico || '______________________________'}</b>
            </p>
          )}

          {agrupar(checklist).map((s) => (
            <div key={s.chave} className="mb-4">
              <p className="mb-1.5 break-after-avoid border-b-2 border-slate-800 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-700">
                {s.titulo} <span className="font-normal text-slate-500">· {s.total} itens</span>
              </p>
              <div className="columns-2 gap-6">
                {s.grupos.map((g) => (
                  <div key={g.numero} className="break-inside-avoid border-b border-slate-100 py-1">
                    <p className="text-[11.5px] font-semibold">{g.numero}. {g.nome}</p>
                    {g.linhas.map((l) => <LinhaPapel key={l.id} linha={l} />)}
                  </div>
                ))}
              </div>
            </div>
          ))}

          {checklist.modelo === 'revisao' && (
            <div className="mt-6 break-inside-avoid">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                DTCs presentes (códigos)
              </p>
              <div className="min-h-[44px] whitespace-pre-wrap rounded border border-slate-300 p-3 font-mono text-sm text-slate-700">
                {checklist.dtcs}
              </div>
            </div>
          )}

          <div className="mt-6 break-inside-avoid">
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              Observações gerais
            </p>
            <div className="min-h-[70px] whitespace-pre-wrap rounded border border-slate-300 p-3 text-sm text-slate-700">
              {checklist.observacao_geral || <span className="text-slate-400">—</span>}
            </div>
          </div>
        </>
      )}

      <div className="mt-12 grid grid-cols-2 gap-12 text-sm break-inside-avoid">
        <div className="text-center">
          <div className="mb-1 border-b border-slate-400 pb-8">&nbsp;</div>
          <p className="text-xs text-slate-500">Assinatura do cliente</p>
          <p className="text-[10px] text-slate-400">{os.cliente_nome}</p>
        </div>
        <div className="text-center">
          <div className="mb-1 border-b border-slate-400 pb-8">&nbsp;</div>
          <p className="text-xs text-slate-500">Assinatura da oficina</p>
        </div>
      </div>

      <footer className="mt-10 border-t border-slate-200 pt-3 text-center text-[10px] text-slate-400">
        Documento gerado pelo sistema em {new Date().toLocaleString('pt-BR')}
      </footer>

      <div className="fixed bottom-4 right-4 flex gap-2 print:hidden">
        <button onClick={() => window.print()}
          className="rounded-md bg-maninho-600 px-4 py-2 text-sm font-semibold text-white shadow-lg hover:bg-maninho-700">
          🖨 Imprimir / salvar em PDF
        </button>
        <button onClick={() => window.close()}
          className="rounded-md bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 shadow hover:bg-slate-200">
          Fechar
        </button>
      </div>
    </div>
  );
}
