'use strict';
/**
 * Itens do checklist de revisão geral, na ordem em que o carro é inspecionado.
 *
 * Cada item vira uma ou mais linhas (dianteiro/traseiro) em
 * os_checklist_itens, com a `definicao` gravada junto: mudar este arquivo
 * só afeta checklists novos.
 */

// tom: cor do botão. lancar: a resposta pede serviço/peça na OS.
const R = {
  verificado:     { valor: 'verificado',     texto: 'Verificado',     tom: 'ok' },
  trocar:         { valor: 'trocar',         texto: 'Trocar',         tom: 'problema', lancar: true },
  realizar:       { valor: 'realizar',       texto: 'Realizar',       tom: 'problema', lancar: true },
  nao_aplica:     { valor: 'nao_aplica',     texto: 'Não aplica',     tom: 'neutro' },
  nao_necessario: { valor: 'nao_necessario', texto: 'Não necessário', tom: 'ok' },
};
const TROCA = [R.verificado, R.trocar];
const TROCA_NA = [...TROCA, R.nao_aplica];
const FAZER = [R.realizar, R.nao_necessario];
const FAZER_NA = [...FAZER, R.nao_aplica];
const SITUACAO = [
  { valor: 'ok',       texto: 'OK',       tom: 'ok' },
  { valor: 'atencao',  texto: 'Atenção',  tom: 'atencao' },
  { valor: 'problema', texto: 'Problema', tom: 'problema' },
];

const KM_TEMPO = ['km', 'tempo'];

const peca = (nome) => ({ tipo: 'peca', nome });
const servico = (nome) => ({ tipo: 'servico', nome });

/** Item simples. `lancar` só é preciso quando o nome na OS difere do item. */
const item = (nome, opcoes, extra = {}) => ({ nome, opcoes, ...extra });
/** Item avaliado separado na dianteira e na traseira. */
const eixos = (nome, opcoes, extra = {}) => item(nome, opcoes, { ...extra, eixos: true });

const SECOES_REVISAO = [
  {
    chave: 'basicos',
    titulo: 'Itens básicos',
    itens: [
      item('Cinto de segurança (todos)', SITUACAO),
      item('Luzes do painel / indicadores', SITUACAO),
      item('Setas e pisca-alerta (acionamento)', SITUACAO),
      item('Buzina', SITUACAO),
      item('Limpador e lavador de para-brisa', SITUACAO),
      item('Estepe e macaco', SITUACAO),
      item('Etiqueta de segurança / adesivos', SITUACAO),
    ],
  },
  {
    chave: 'chao',
    titulo: 'Carro no chão',
    itens: [
      item('Teste de bateria', TROCA, { lancar: peca('Bateria') }),
      item('Varredura de erros', [
        { valor: 'sem_erros', texto: 'Sem erros', tom: 'ok' },
        { valor: 'com_erros', texto: 'Com erros', tom: 'atencao' },
      ]),
      item('Filtro de ar', TROCA),
      item('Filtro de cabine', TROCA),
      item('Velas', TROCA, { campos: KM_TEMPO }),
      item('Bobinas de ignição', TROCA_NA),
      item("Bomba d'água", TROCA),
      item('Sensor de temperatura do arrefecimento', TROCA_NA),
      item('Junta da tampa de válvulas', TROCA_NA),
      item('Junta da tampa lateral', TROCA_NA),
      item('Nível da direção hidráulica', TROCA_NA, { lancar: peca('Fluido da direção hidráulica') }),
      item('Kit de sincronismo (correia dentada)', TROCA_NA, { campos: KM_TEMPO }),
      item('Kit de sincronismo (corrente)', TROCA_NA),
      item('Limpeza de TBI', [R.verificado, R.realizar]),
      item('Nível do líquido de arrefecimento', SITUACAO),
      item('Limpeza do arrefecimento', [R.verificado, R.realizar]),
      item('Descarbonização das válvulas', [
        { valor: 'realizada', texto: 'Realizada', tom: 'ok' }, R.nao_necessario, R.nao_aplica,
      ], { campos: ['km'] }),
      item('Coxim superior do motor', TROCA_NA),
      item('Coxim superior do câmbio', TROCA_NA),
      item('Óleo do motor', TROCA, { campos: KM_TEMPO }),
      item('Filtro de óleo', TROCA, { campos: KM_TEMPO }),
      item('Fluido de freio', TROCA),
      item('Palhetas do limpador', TROCA),
      item('Embreagem (avaliação)', TROCA_NA, { lancar: peca('Kit de embreagem') }),
      item('Lâmpadas', [
        { valor: 'sem_queimada', texto: 'Sem queimada', tom: 'ok' },
        { valor: 'queimada', texto: 'Queimada', tom: 'problema', lancar: true },
      ], { lancar: peca('Lâmpada') }),
    ],
  },
  {
    chave: 'meia_altura',
    titulo: 'Carro em meia altura',
    itens: [
      eixos('Bieletas', TROCA),
      eixos('Amortecedor', TROCA),
      eixos('Coxim superior do amortecedor', TROCA),
      item('Batente traseiro do amortecedor', TROCA),
      item('Folgas axiais da suspensão e direção', [
        { valor: 'sem_folga', texto: 'Sem folga', tom: 'ok' },
        { valor: 'com_folga', texto: 'Com folga', tom: 'atencao' },
      ]),
      eixos('Rolamento de roda', TROCA),
      eixos('Pastilhas', TROCA, { lancar: peca('Pastilhas de freio') }),
      item('Sensor de desgaste de pastilha', TROCA_NA),
      eixos('Discos', TROCA, { lancar: peca('Discos de freio') }),
      item('Tambor + lona traseira', TROCA_NA),
      item('Limpeza do freio traseiro', FAZER_NA),
      item('Regulagem do freio de mão', FAZER_NA),
      item('Desgaste dos pneus', [
        { valor: 'novo', texto: 'Novo', tom: 'ok' },
        { valor: 'medio', texto: 'Médio', tom: 'atencao' },
        { valor: 'desgastado', texto: 'Desgastado', tom: 'problema' },
      ], { campos: ['dot'] }),
    ],
  },
  {
    chave: 'elevado',
    titulo: 'Carro elevado',
    itens: [
      item('Vazamentos (óleo, câmbio, freio)', SITUACAO),
      item('Correia auxiliar + rolamento + tensor', TROCA),
      item('Filtro de combustível', TROCA_NA, { campos: KM_TEMPO }),
      item('Fluido do câmbio', TROCA_NA, { campos: ['cambio', ...KM_TEMPO] }),
      item('Fluido 4x4 / AWD', TROCA_NA, { campos: KM_TEMPO }),
      item('Fluido dos diferenciais', TROCA_NA, { campos: KM_TEMPO }),
      eixos('Semieixo / homocinética', TROCA_NA),
      eixos('Buchas da bandeja', TROCA),
      eixos('Buchas da barra estabilizadora', TROCA),
      item('Bucha da suspensão traseira', TROCA),
      item('Catalisador + sistema de escape', TROCA),
      item('Coxim inferior do câmbio', TROCA),
      item('Coxim do quadro de suspensão', TROCA_NA),
      item('Remover quadro de suspensão', FAZER, { lancar: servico('Remoção do quadro de suspensão') }),
      item('Geometria + balanceamento', [
        R.realizar, { valor: 'desconsiderar', texto: 'Desconsiderar', tom: 'neutro' },
      ]),
      item('Protetor de cárter', [
        { valor: 'sim', texto: 'Sim', tom: 'ok' },
        { valor: 'nao', texto: 'Não', tom: 'atencao' },
        R.nao_aplica,
      ]),
    ],
  },
];

/** Checklists criados antes da revisão geral (migration 012). */
const SECOES_VISUAL = [
  { chave: 'internos',   titulo: 'Internos' },
  { chave: 'externos',   titulo: 'Externos' },
  { chave: 'motor',      titulo: 'Compartimento do Motor' },
  { chave: 'inferiores', titulo: 'Inferiores' },
];

/** Uma linha por resposta a dar: { secao, ordem, nome, definicao }. */
function linhasRevisao() {
  const linhas = [];
  for (const s of SECOES_REVISAO) {
    let ordem = 0;
    s.itens.forEach((it, i) => {
      const lancavel = it.opcoes.some((o) => o.lancar);
      const padrao = it.opcoes.some((o) => o.valor === 'realizar') ? servico(it.nome) : peca(it.nome);
      const base = lancavel ? (it.lancar || padrao) : null;
      for (const eixo of it.eixos ? ['dianteiro', 'traseiro'] : [null]) {
        ordem += 1;
        linhas.push({
          secao: s.chave,
          ordem,
          nome: it.nome,
          definicao: {
            numero: i + 1,
            eixo,
            opcoes: it.opcoes,
            campos: it.campos || [],
            lancar: base && { ...base, nome: eixo ? `${base.nome} – eixo ${eixo}` : base.nome },
          },
        });
      }
    });
  }
  return linhas;
}

module.exports = { SECOES_REVISAO, SECOES_VISUAL, SITUACAO, linhasRevisao };
