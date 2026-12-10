// Conta do exame de faixa com a federação. A federação recebe sempre o VALOR DA FAIXA (o "com
// carteirinha" do cadastro) menos a comissão do dojo, não importa quanto a pessoa pagou. Quem fez o
// exame sem carteirinha válida pagou também a carteirinha (valor "sem" − valor "com"), que é paga à
// federação à parte. Valores especiais (carteirinha já paga e não efetivada) não pagam carteirinha de
// novo: só precisam da emissão.

export function normalizarTexto(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase();
}

const numero = (valor) => (valor == null || valor === '' ? null : Number(valor));

export function mapaDeFaixas(faixas) {
  const mapa = {};
  faixas.forEach((faixa) => {
    mapa[normalizarTexto(faixa.nome)] = faixa;
  });
  return mapa;
}

// Conta de uma inscrição. `faixa` = a faixa do exame (inscricao.faixa).
export function contaFederacao(inscricao, faixasPorNome) {
  const faixa = faixasPorNome[normalizarTexto(inscricao.faixa)];
  const valorFaixa = numero(faixa?.valorComCarteirinha);
  const comissao = numero(faixa?.comissao);
  const valorSem = numero(faixa?.valorSemCarteirinha);
  const semCarteirinha = inscricao.carteirinhaValida === false;
  const soEmissao = semCarteirinha && !!inscricao.eventoDescontoId;
  const valorCarteirinha = semCarteirinha && !soEmissao && valorSem != null && valorFaixa != null ? Math.max(0, valorSem - valorFaixa) : null;

  return {
    faixaCadastrada: !!faixa,
    valorFaixa,
    comissao,
    federacao: valorFaixa != null && comissao != null ? Math.max(0, valorFaixa - comissao) : null,
    semCarteirinha,
    soEmissao,
    valorCarteirinha,
  };
}

// Agrupa as inscrições PAGAS por faixa (ordem do cadastro) para conferir/pagar a federação.
export function painelPorFaixa(inscricoes, faixas) {
  const faixasPorNome = mapaDeFaixas(faixas);
  const grupos = new Map();

  inscricoes.forEach((inscricao) => {
    // Agrupa sem diferenciar maiúscula/acento; mostra o nome como está no cadastro de Faixas.
    const chave = normalizarTexto(inscricao.faixa) || '(sem faixa)';
    const nome = faixasPorNome[chave]?.nome || inscricao.faixa || '(sem faixa)';
    if (!grupos.has(chave)) grupos.set(chave, { faixa: nome, pagas: [], pendentes: 0 });
    const grupo = grupos.get(chave);
    if (inscricao.statusPagamento === 'pago') grupo.pagas.push(inscricao);
    else if (inscricao.statusPagamento === 'pendente' || inscricao.statusPagamento === 'expirado') grupo.pendentes += 1;
  });

  const linhas = [...grupos.values()].map((grupo) => {
    const conta = contaFederacao({ faixa: grupo.faixa }, faixasPorNome);
    const contas = grupo.pagas.map((inscricao) => contaFederacao(inscricao, faixasPorNome));
    const quantidade = grupo.pagas.length;
    return {
      faixa: grupo.faixa,
      ordem: faixasPorNome[normalizarTexto(grupo.faixa)]?.ordem ?? 999,
      pagas: quantidade,
      pendentes: grupo.pendentes,
      recebido: grupo.pagas.reduce((soma, inscricao) => soma + Number(inscricao.valorCobrado || 0), 0),
      valorFaixa: conta.valorFaixa,
      comissaoUnitaria: conta.comissao,
      comissao: conta.federacao == null ? null : quantidade * conta.comissao,
      federacao: conta.federacao == null ? null : quantidade * conta.federacao,
      carteirinhas: contas.filter((item) => item.valorCarteirinha != null).length,
      valorCarteirinhas: contas.reduce((soma, item) => soma + (item.valorCarteirinha || 0), 0),
      incompleta: conta.federacao == null,
    };
  });

  linhas.sort((a, b) => a.ordem - b.ordem || a.faixa.localeCompare(b.faixa));

  const total = linhas.reduce(
    (soma, linha) => ({
      pagas: soma.pagas + linha.pagas,
      pendentes: soma.pendentes + linha.pendentes,
      recebido: soma.recebido + linha.recebido,
      comissao: soma.comissao + (linha.comissao || 0),
      federacao: soma.federacao + (linha.federacao || 0),
      carteirinhas: soma.carteirinhas + linha.carteirinhas,
      valorCarteirinhas: soma.valorCarteirinhas + linha.valorCarteirinhas,
    }),
    { pagas: 0, pendentes: 0, recebido: 0, comissao: 0, federacao: 0, carteirinhas: 0, valorCarteirinhas: 0 }
  );

  return { linhas, total };
}

// Inscrições pagas sem carteirinha válida: as que pagam a carteirinha à federação e as que só
// precisam da emissão (valor especial).
export function carteirinhasDoEvento(inscricoes, faixas) {
  const faixasPorNome = mapaDeFaixas(faixas);
  return inscricoes
    .filter((inscricao) => inscricao.statusPagamento === 'pago' && inscricao.carteirinhaValida === false)
    .map((inscricao) => ({ inscricao, conta: contaFederacao(inscricao, faixasPorNome) }))
    .sort((a, b) => String(a.inscricao.nome || '').localeCompare(String(b.inscricao.nome || '')));
}
