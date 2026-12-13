const { Op } = require('sequelize');
const {
  Lancamento,
  CategoriaFinanceira,
  ContaFinanceira,
  Recorrencia,
  Transferencia,
  Mensalidade,
  Aluno,
  Pedido,
  PedidoPagamento,
  PedidoCompra,
  PagamentoCompra,
  Fornecedor,
} = require('../models');
const { hoje } = require('./mensalidadeService');
const { obterConfiguracao } = require('./contratoService');
const { logErro } = require('../utils/logger');

const FUSO = 'America/Sao_Paulo';

const CATEGORIAS_PADRAO = [
  { chave: 'mensalidades', nome: 'Mensalidades', tipo: 'receita' },
  { chave: 'vendas_loja', nome: 'Vendas da loja', tipo: 'receita' },
  { chave: 'eventos', nome: 'Eventos', tipo: 'receita' },
  { chave: 'outras_receitas', nome: 'Outras receitas', tipo: 'receita' },
  { chave: 'compras_estoque', nome: 'Compras de estoque (fornecedores)', tipo: 'despesa' },
  { chave: 'aluguel', nome: 'Aluguel', tipo: 'despesa' },
  { chave: 'salarios', nome: 'Salários e pró-labore', tipo: 'despesa' },
  { chave: 'energia', nome: 'Energia', tipo: 'despesa' },
  { chave: 'agua', nome: 'Água', tipo: 'despesa' },
  { chave: 'internet', nome: 'Internet e telefone', tipo: 'despesa' },
  { chave: 'material', nome: 'Material e equipamentos', tipo: 'despesa' },
  { chave: 'impostos', nome: 'Impostos e taxas', tipo: 'despesa' },
  { chave: 'tarifas', nome: 'Tarifas bancárias e de pagamento', tipo: 'despesa' },
  { chave: 'marketing', nome: 'Marketing', tipo: 'despesa' },
  { chave: 'outras_despesas', nome: 'Outras despesas', tipo: 'despesa' },
];

function dataBrasil(valor) {
  return valor ? new Date(valor).toLocaleDateString('sv-SE', { timeZone: FUSO }) : null;
}

function somarDias(data, dias) {
  const [ano, mes, dia] = data.split('-').map(Number);
  return new Date(Date.UTC(ano, mes - 1, dia + dias)).toISOString().slice(0, 10);
}

function proximoMes(competencia) {
  const [ano, mes] = competencia.split('-').map(Number);
  return new Date(Date.UTC(ano, mes, 1)).toISOString().slice(0, 7);
}

async function garantirCategoriasPadrao() {
  for (const categoria of CATEGORIAS_PADRAO) {
    await CategoriaFinanceira.findOrCreate({ where: { chave: categoria.chave }, defaults: categoria });
  }
}

async function categoriaId(chave) {
  const categoria = await CategoriaFinanceira.findOne({ where: { chave }, attributes: ['id'] });
  return categoria?.id || null;
}

// Conta que recebe por padrão aquela forma de pagamento (ver ContaFinanceira.formasPadrao).
async function contaPadraoPara(forma) {
  if (!forma) return null;
  const contas = await ContaFinanceira.findAll({ where: { ativo: true }, attributes: ['id', 'formasPadrao'], order: [['id', 'ASC']] });
  const conta = contas.find((item) => (item.formasPadrao || '').split(',').map((f) => f.trim()).includes(forma));
  return conta?.id || null;
}

// Lançamentos já existentes de uma origem, por id de origem — uma consulta só por sincronização.
async function existentesDaOrigem(origem) {
  const lancamentos = await Lancamento.findAll({ where: { origem } });
  return new Map(lancamentos.map((lancamento) => [lancamento.origemId, lancamento]));
}

// Cria ou atualiza o lançamento automático de uma origem. "campos" sempre vale (valor, descrição...);
// "soNaCriacao" só no primeiro (vencimento/categoria/conta que o admin pode ter ajustado depois).
async function upsertOrigem(origem, origemId, campos, soNaCriacao, existente) {
  if (existente) {
    const mudou = Object.entries(campos).some(([campo, valor]) => String(existente[campo] ?? '') !== String(valor ?? ''));
    return mudou ? existente.update(campos) : existente;
  }
  return Lancamento.create({ origem, origemId, ...soNaCriacao, ...campos });
}

// ---- Origens automáticas ----

// Mensalidade paga vira receita realizada; se deixar de estar paga (reaberta), o lançamento sai.
// As em aberto não viram lançamento: aparecem direto (virtuais) em "a receber" (ver aReceber).
async function sincronizarMensalidades() {
  const categoria = await categoriaId('mensalidades');
  const pagas = await Mensalidade.findAll({
    where: { status: 'pago', valorPago: { [Op.gt]: 0 } },
    include: { model: Aluno, as: 'aluno', attributes: ['nome', 'unidadeId'] },
  });

  const existentes = await existentesDaOrigem('mensalidade');

  for (const mensalidade of pagas) {
    const dataPagamento = dataBrasil(mensalidade.pagoEm) || mensalidade.vencimento;
    await upsertOrigem(
      'mensalidade',
      mensalidade.id,
      {
        tipo: 'receita',
        descricao: `Mensalidade ${mensalidade.competencia} — ${mensalidade.aluno?.nome || 'aluno'}`,
        valor: mensalidade.valorPago,
        valorPago: mensalidade.valorPago,
        vencimento: mensalidade.vencimento,
        status: 'pago',
        dataPagamento,
        formaPagamento: mensalidade.formaPagamento,
        unidadeId: mensalidade.aluno?.unidadeId || null,
      },
      existentes.has(mensalidade.id) ? {} : { categoriaId: categoria, contaFinanceiraId: await contaPadraoPara(mensalidade.formaPagamento) },
      existentes.get(mensalidade.id)
    );
  }

  const idsPagas = pagas.map((mensalidade) => mensalidade.id);
  await Lancamento.destroy({ where: { origem: 'mensalidade', ...(idsPagas.length ? { origemId: { [Op.notIn]: idsPagas } } : {}) } });
}

// Soma dos pagamentos registrados no pedido (sinal/parcelas/Pix do saldo), por pedido.
async function pagosPorPedido(pedidoIds) {
  const pagamentos = await PedidoPagamento.findAll({ where: pedidoIds ? { pedidoId: pedidoIds } : {}, attributes: ['pedidoId', 'valor'] });
  const soma = new Map();
  pagamentos.forEach((pagamento) => soma.set(pagamento.pedidoId, (soma.get(pagamento.pedidoId) || 0) + Number(pagamento.valor)));
  return soma;
}

// Venda: o que falta receber vira conta a receber (origem "pedido") — o total menos os pagamentos
// registrados no pedido. A baixa pode ser dada no financeiro (quita tudo). Cancelada (E) cancela a
// cobrança em aberto (o que já foi recebido fica — a devolução é lançada à parte).
async function sincronizarPedidos() {
  const categoria = await categoriaId('vendas_loja');
  const pedidos = await Pedido.findAll({ attributes: ['id', 'nomeCliente', 'situacao', 'valorTotal', 'dataPedido'] });

  const existentes = await existentesDaOrigem('pedido');
  const pagos = await pagosPorPedido();

  for (const pedido of pedidos) {
    const existente = existentes.get(pedido.id);

    if (pedido.situacao === 'E' || !(Number(pedido.valorTotal) > 0)) {
      if (existente?.status === 'pendente') await existente.update({ status: 'cancelado' });
      continue;
    }

    if (existente && existente.status !== 'pendente') continue;

    const jaPago = pagos.get(pedido.id) || 0;
    const saldo = Math.round((Number(pedido.valorTotal) - jaPago) * 100) / 100;
    if (saldo <= 0) {
      if (existente) await existente.destroy();
      continue;
    }

    await upsertOrigem(
      'pedido',
      pedido.id,
      {
        tipo: 'receita',
        descricao: `Venda loja #${pedido.id} — ${pedido.nomeCliente}${jaPago > 0 ? ' (saldo)' : ''}`,
        valor: saldo,
        status: 'pendente',
      },
      { categoriaId: categoria, vencimento: dataBrasil(pedido.dataPedido) || hoje() },
      existente
    );
  }

  const ids = pedidos.map((pedido) => pedido.id);
  await Lancamento.destroy({ where: { origem: 'pedido', status: 'pendente', ...(ids.length ? { origemId: { [Op.notIn]: ids } } : {}) } });
}

// Cada pagamento registrado no pedido de venda é uma receita já recebida.
async function sincronizarPagamentosPedido() {
  const categoria = await categoriaId('vendas_loja');
  const pagamentos = await PedidoPagamento.findAll({ include: { model: Pedido, as: 'pedido', attributes: ['id', 'nomeCliente'] } });
  const existentes = await existentesDaOrigem('pedidoPagamento');

  for (const pagamento of pagamentos) {
    const existente = existentes.get(pagamento.id);
    await upsertOrigem(
      'pedidoPagamento',
      pagamento.id,
      {
        tipo: 'receita',
        descricao: `Venda loja #${pagamento.pedidoId} — ${pagamento.pedido?.nomeCliente || ''} (pagamento)`,
        valor: pagamento.valor,
        valorPago: pagamento.valor,
        status: 'pago',
        dataPagamento: pagamento.dataPagamento,
        formaPagamento: pagamento.formaPagamento,
      },
      { categoriaId: categoria, vencimento: pagamento.dataPagamento, contaFinanceiraId: await contaPadraoPara(pagamento.formaPagamento) },
      existente
    );
  }

  const ids = pagamentos.map((pagamento) => pagamento.id);
  await Lancamento.destroy({ where: { origem: 'pedidoPagamento', ...(ids.length ? { origemId: { [Op.notIn]: ids } } : {}) } });
}

// Pedido de compra a fornecedor: vira conta a pagar; fica paga quando o pedido tem data de
// pagamento (marcado como pago lá, ou baixado aqui — ver baixar). Cancelado (E) cancela.
async function sincronizarPedidosCompra() {
  const categoria = await categoriaId('compras_estoque');
  const compras = await PedidoCompra.findAll({
    attributes: ['id', 'fornecedorId', 'situacao', 'valorTotal', 'dataPedido', 'dataPagamento', 'pagamentoCompraId'],
    include: { model: Fornecedor, as: 'fornecedor', attributes: ['nome'] },
  });

  const existentes = await existentesDaOrigem('pedidoCompra');

  for (const compra of compras) {
    const existente = existentes.get(compra.id);

    // Agrupado: a conta a pagar é a do pagamento agrupado; a individual em aberto sai.
    if (compra.pagamentoCompraId) {
      if (existente?.status === 'pendente') await existente.destroy();
      continue;
    }

    if (compra.situacao === 'E' || !(Number(compra.valorTotal) > 0)) {
      if (existente?.status === 'pendente') await existente.update({ status: 'cancelado' });
      continue;
    }

    const pago = Boolean(compra.dataPagamento);
    if (existente?.status === 'pago' && pago) continue;

    await upsertOrigem(
      'pedidoCompra',
      compra.id,
      {
        tipo: 'despesa',
        descricao: `Compra #${compra.id} — ${compra.fornecedor?.nome || 'fornecedor'}`,
        valor: compra.valorTotal,
        fornecedorId: compra.fornecedorId,
        status: pago ? 'pago' : 'pendente',
        ...(pago ? { dataPagamento: existente?.dataPagamento || dataBrasil(compra.dataPagamento), valorPago: existente?.valorPago || compra.valorTotal } : {}),
      },
      { categoriaId: categoria, vencimento: dataBrasil(compra.dataPedido) || hoje() },
      existente
    );
  }

  const ids = compras.map((compra) => compra.id);
  await Lancamento.destroy({ where: { origem: 'pedidoCompra', status: 'pendente', ...(ids.length ? { origemId: { [Op.notIn]: ids } } : {}) } });
}

// Pagamento agrupado: uma conta a pagar com a soma dos pedidos do grupo (cancelados não contam).
// Fica paga quando todos os pedidos do grupo têm data de pagamento (baixa aqui ou no pedido).
async function sincronizarPagamentosCompra() {
  const categoria = await categoriaId('compras_estoque');
  const grupos = await PagamentoCompra.findAll({
    include: [
      { model: PedidoCompra, as: 'pedidos', attributes: ['id', 'situacao', 'valorTotal', 'dataPagamento'] },
      { model: Fornecedor, as: 'fornecedor', attributes: ['nome'] },
    ],
  });

  const existentes = await existentesDaOrigem('pagamentoCompra');

  for (const grupo of grupos) {
    const existente = existentes.get(grupo.id);
    const ativos = grupo.pedidos.filter((pedido) => pedido.situacao !== 'E');
    const valor = Math.round(ativos.reduce((soma, pedido) => soma + Number(pedido.valorTotal), 0) * 100) / 100;

    if (!(valor > 0)) {
      if (existente?.status === 'pendente') await existente.update({ status: 'cancelado' });
      continue;
    }

    const pagoEm = ativos.every((pedido) => pedido.dataPagamento)
      ? ativos.map((pedido) => new Date(pedido.dataPagamento)).sort((a, b) => a - b).pop()
      : null;
    if (existente?.status === 'pago' && pagoEm) continue;

    const numeros = ativos
      .map((pedido) => pedido.id)
      .sort((a, b) => a - b)
      .map((id) => `#${id}`)
      .join(', ');
    await upsertOrigem(
      'pagamentoCompra',
      grupo.id,
      {
        tipo: 'despesa',
        descricao: `Pagamento agrupado — ${grupo.fornecedor?.nome || 'fornecedor'} (compras ${numeros})`,
        valor,
        fornecedorId: grupo.fornecedorId,
        status: pagoEm ? 'pago' : 'pendente',
        ...(pagoEm ? { dataPagamento: existente?.dataPagamento || dataBrasil(pagoEm), valorPago: existente?.valorPago || valor } : {}),
      },
      { categoriaId: categoria, vencimento: grupo.vencimento },
      existente
    );
  }

  const ids = grupos.map((grupo) => grupo.id);
  await Lancamento.destroy({ where: { origem: 'pagamentoCompra', status: 'pendente', ...(ids.length ? { origemId: { [Op.notIn]: ids } } : {}) } });
}

// Recorrências: cria o lançamento de cada mês até N dias à frente (mesma antecedência das
// mensalidades). Um por mês por recorrência — se já existe (mesmo editado), não mexe.
async function gerarRecorrencias(dataReferencia = hoje()) {
  const configuracao = await obterConfiguracao();
  const limite = somarDias(dataReferencia, configuracao?.diasAntecedenciaCobranca ?? 10);
  const recorrencias = await Recorrencia.findAll({ where: { ativo: true } });
  let criados = 0;

  for (const recorrencia of recorrencias) {
    let competencia = recorrencia.dataInicio.slice(0, 7);

    for (;;) {
      const vencimento = `${competencia}-${String(recorrencia.diaVencimento).padStart(2, '0')}`;
      if (vencimento > limite || (recorrencia.dataFim && vencimento > recorrencia.dataFim)) break;

      if (vencimento >= recorrencia.dataInicio) {
        const existe = await Lancamento.count({ where: { origem: 'recorrencia', origemId: recorrencia.id, competencia } });
        if (!existe) {
          await Lancamento.create({
            origem: 'recorrencia',
            origemId: recorrencia.id,
            competencia,
            tipo: recorrencia.tipo,
            descricao: `${recorrencia.descricao} (${competencia.slice(5)}/${competencia.slice(0, 4)})`,
            categoriaId: recorrencia.categoriaId,
            unidadeId: recorrencia.unidadeId,
            fornecedorId: recorrencia.fornecedorId,
            contaFinanceiraId: recorrencia.contaFinanceiraId,
            valor: recorrencia.valor,
            vencimento,
          });
          criados += 1;
        }
      }

      competencia = proximoMes(competencia);
    }
  }

  return criados;
}

let sincronizando = null;

// Uma de cada vez: se a rotina horária e uma tela pedirem juntas, a segunda espera a primeira.
function sincronizarOrigens() {
  if (!sincronizando) {
    sincronizando = (async () => {
      try {
        await sincronizarMensalidades();
        await sincronizarPedidos();
        await sincronizarPagamentosPedido();
        await sincronizarPedidosCompra();
        await sincronizarPagamentosCompra();
        await gerarRecorrencias();
      } catch (err) {
        logErro('Erro ao sincronizar lançamentos automáticos do financeiro:', err);
      }
    })().finally(() => {
      sincronizando = null;
    });
  }
  return sincronizando;
}

// ---- Baixa ----

// Pedidos de compra por trás de uma conta a pagar automática (um, ou os do pagamento agrupado).
async function comprasDoLancamento(lancamento) {
  if (lancamento.origem === 'pedidoCompra') return PedidoCompra.findAll({ where: { id: lancamento.origemId } });
  if (lancamento.origem === 'pagamentoCompra') return PedidoCompra.findAll({ where: { pagamentoCompraId: lancamento.origemId } });
  return [];
}

async function baixar(lancamento, { dataPagamento, valorPago, formaPagamento, contaFinanceiraId }) {
  await lancamento.update({
    status: 'pago',
    dataPagamento: dataPagamento || hoje(),
    valorPago: valorPago ?? lancamento.valor,
    formaPagamento: formaPagamento || null,
    contaFinanceiraId: contaFinanceiraId || (await contaPadraoPara(formaPagamento)) || lancamento.contaFinanceiraId,
  });

  // Pagar a compra aqui reflete no pedido de compra (que tem o próprio "marcar como pago"); no
  // pagamento agrupado, em todos os pedidos do grupo.
  for (const compra of await comprasDoLancamento(lancamento)) {
    if (!compra.dataPagamento && compra.situacao !== 'E') {
      await compra.update({ dataPagamento: new Date(), ...(compra.situacao === 'X' ? { situacao: 'PG' } : {}) });
    }
  }

  return lancamento;
}

// ---- Saldos e relatórios ----

async function saldosDasContas(ate = hoje()) {
  const [contas, lancamentos, transferencias] = await Promise.all([
    ContaFinanceira.findAll({ order: [['nome', 'ASC']] }),
    Lancamento.findAll({ where: { status: 'pago', dataPagamento: { [Op.lte]: ate } }, attributes: ['tipo', 'valorPago', 'valor', 'contaFinanceiraId', 'dataPagamento'] }),
    Transferencia.findAll({ where: { data: { [Op.lte]: ate } } }),
  ]);

  const saldos = contas.map((conta) => {
    const doPeriodo = (data) => data >= conta.dataSaldoInicial;
    let saldo = Number(conta.saldoInicial);

    lancamentos.forEach((lancamento) => {
      if (lancamento.contaFinanceiraId !== conta.id || !doPeriodo(lancamento.dataPagamento)) return;
      const valor = Number(lancamento.valorPago ?? lancamento.valor);
      saldo += lancamento.tipo === 'receita' ? valor : -valor;
    });

    transferencias.forEach((transferencia) => {
      if (!doPeriodo(transferencia.data)) return;
      if (transferencia.contaDestinoId === conta.id) saldo += Number(transferencia.valor);
      if (transferencia.contaOrigemId === conta.id) saldo -= Number(transferencia.valor);
    });

    return { ...conta.toJSON(), saldo: Math.round(saldo * 100) / 100 };
  });

  const semConta = lancamentos.filter((lancamento) => !lancamento.contaFinanceiraId).length;
  return { contas: saldos, lancamentosPagosSemConta: semConta };
}

// Mensalidades em aberto entram em "a receber" sem virar lançamento (são geridas na tela de
// Mensalidades) — aqui só no formato de lançamento, pra listagem/fluxo projetado.
async function mensalidadesEmAberto({ inicio, fim, unidadeId } = {}) {
  const where = { status: 'pendente' };
  if (inicio || fim) where.vencimento = { ...(inicio ? { [Op.gte]: inicio } : {}), ...(fim ? { [Op.lte]: fim } : {}) };

  const mensalidades = await Mensalidade.findAll({
    where,
    include: { model: Aluno, as: 'aluno', attributes: ['nome', 'unidadeId'], where: unidadeId ? { unidadeId } : undefined },
  });

  return mensalidades.map((mensalidade) => ({
    id: `m${mensalidade.id}`,
    virtual: true,
    tipo: 'receita',
    origem: 'mensalidade',
    origemId: mensalidade.id,
    descricao: `Mensalidade ${mensalidade.competencia} — ${mensalidade.aluno?.nome}`,
    categoria: { nome: 'Mensalidades' },
    valor: mensalidade.valor,
    vencimento: mensalidade.vencimento,
    status: 'pendente',
  }));
}

// Fluxo de caixa por mês: realizado (pagos, pela data de pagamento) e previsto (em aberto, pelo
// vencimento — inclui mensalidades). Transferências não entram: não são receita nem despesa.
async function fluxoDeCaixa({ inicio, fim, unidadeId }) {
  const filtroUnidade = unidadeId ? { unidadeId } : {};
  const [pagos, pendentes, mensalidades] = await Promise.all([
    Lancamento.findAll({
      where: { status: 'pago', dataPagamento: { [Op.between]: [inicio, fim] }, ...filtroUnidade },
      include: { model: CategoriaFinanceira, as: 'categoria', attributes: ['nome'] },
    }),
    Lancamento.findAll({ where: { status: 'pendente', vencimento: { [Op.between]: [inicio, fim] }, ...filtroUnidade } }),
    mensalidadesEmAberto({ inicio, fim, unidadeId }),
  ]);

  const meses = {};
  const mes = (chave) => (meses[chave] ||= { mes: chave, entradas: 0, saidas: 0, aReceber: 0, aPagar: 0 });

  pagos.forEach((lancamento) => {
    const valor = Number(lancamento.valorPago ?? lancamento.valor);
    if (lancamento.tipo === 'receita') mes(lancamento.dataPagamento.slice(0, 7)).entradas += valor;
    else mes(lancamento.dataPagamento.slice(0, 7)).saidas += valor;
  });
  [...pendentes, ...mensalidades].forEach((lancamento) => {
    const valor = Number(lancamento.valor);
    if (lancamento.tipo === 'receita') mes(lancamento.vencimento.slice(0, 7)).aReceber += valor;
    else mes(lancamento.vencimento.slice(0, 7)).aPagar += valor;
  });

  const porCategoria = {};
  pagos.forEach((lancamento) => {
    const chave = `${lancamento.tipo}:${lancamento.categoria?.nome || 'Sem categoria'}`;
    porCategoria[chave] = (porCategoria[chave] || 0) + Number(lancamento.valorPago ?? lancamento.valor);
  });

  const arredondar = (valor) => Math.round(valor * 100) / 100;
  return {
    meses: Object.values(meses)
      .sort((a, b) => a.mes.localeCompare(b.mes))
      .map((linha) => ({
        mes: linha.mes,
        entradas: arredondar(linha.entradas),
        saidas: arredondar(linha.saidas),
        resultado: arredondar(linha.entradas - linha.saidas),
        aReceber: arredondar(linha.aReceber),
        aPagar: arredondar(linha.aPagar),
      })),
    porCategoria: Object.entries(porCategoria)
      .map(([chave, total]) => {
        const [tipo, nome] = chave.split(':');
        return { tipo, categoria: nome, total: arredondar(total) };
      })
      .sort((a, b) => b.total - a.total),
  };
}

module.exports = {
  pagosPorPedido,
  CATEGORIAS_PADRAO,
  garantirCategoriasPadrao,
  sincronizarOrigens,
  gerarRecorrencias,
  baixar,
  comprasDoLancamento,
  saldosDasContas,
  mensalidadesEmAberto,
  fluxoDeCaixa,
  contaPadraoPara,
};
