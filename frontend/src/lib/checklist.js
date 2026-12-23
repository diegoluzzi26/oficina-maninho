/** O que a tela da OS e a impressão do checklist têm em comum. */

const TRIO = [
  { valor: 'ok', texto: 'OK', tom: 'ok' },
  { valor: 'atencao', texto: 'Atenção', tom: 'atencao' },
  { valor: 'problema', texto: 'Problema', tom: 'problema' },
];
const SECOES_ANTIGAS = [
  { chave: 'internos', titulo: 'Internos' },
  { chave: 'externos', titulo: 'Externos' },
  { chave: 'motor', titulo: 'Compartimento do Motor' },
  { chave: 'inferiores', titulo: 'Inferiores' },
];

export const CAMBIOS = [
  { valor: 'manual', texto: 'Manual' },
  { valor: 'automatico', texto: 'Automático' },
  { valor: 'cvt', texto: 'CVT' },
  { valor: 'dupla_embreagem', texto: 'Dupla embreagem' },
];

export const CAMPOS = {
  km: { rotulo: 'KM', exemplo: '60.000' },
  tempo: { rotulo: 'Tempo', exemplo: '12 meses' },
  dot: { rotulo: 'DOT', exemplo: '2323' },
};

/**
 * Agrupa por seção e junta dianteiro/traseiro do mesmo item. Os valores
 * padrão cobrem a API antiga, já que o frontend publica antes do servidor.
 */
export function agrupar(checklist) {
  return (checklist.secoes || SECOES_ANTIGAS).map((s) => {
    const linhas = checklist.itens
      .filter((i) => i.secao === s.chave)
      .map((i) => ({
        ...i,
        numero: i.numero ?? i.ordem,
        opcoes: i.opcoes || TRIO,
        campos: i.campos || [],
        detalhes: i.detalhes || {},
      }));
    const grupos = [];
    for (const l of linhas) {
      const ultimo = grupos[grupos.length - 1];
      if (ultimo && ultimo.numero === l.numero) ultimo.linhas.push(l);
      else grupos.push({ numero: l.numero, nome: l.nome, linhas: [l] });
    }
    return {
      ...s,
      grupos,
      total: grupos.length,
      feitos: grupos.filter((g) => g.linhas.every((l) => l.estado)).length,
    };
  }).filter((s) => s.total > 0);
}

export const pedeLancamento = (linha) =>
  Boolean((linha.opcoes || []).find((o) => o.valor === linha.estado)?.lancar);

export const rotuloEixo = (eixo) => ({ dianteiro: 'Diant.', traseiro: 'Tras.' }[eixo] || '');
