const crypto = require('crypto');
const { Pedido, PedidoPagamento, Lancamento, Banco } = require('../models');
const mercadoPagoService = require('./mercadoPagoService');
const pixService = require('./pixService');
const configService = require('./configService');
const { hoje } = require('./mensalidadeService');
const { logErro } = require('../utils/logger');

const FORMAS = ['dinheiro', 'pix', 'cartao', 'transferencia', 'outro'];
const PREFIXO_REFERENCIA = 'PED'; // mesmo da loja: o webhook do Mercado Pago cai em lojaService.confirmarPagamento
const VALIDADE_PIX_HORAS = 24;

const centavos = (valor) => Math.round(Number(valor) * 100) / 100;

function erro(mensagem, status = 400) {
  const e = new Error(mensagem);
  e.status = status;
  return e;
}

// Quanto do pedido já foi pago: pagamentos registrados no pedido + baixa dada direto no financeiro
// na conta a receber do pedido (essa quita o que estava em aberto).
async function resumo(pedido) {
  const pagamentos = await PedidoPagamento.findAll({ where: { pedidoId: pedido.id }, order: [['dataPagamento', 'ASC'], ['id', 'ASC']] });
  const conta = await Lancamento.findOne({ where: { origem: 'pedido', origemId: pedido.id }, attributes: ['status', 'valorPago', 'valor', 'dataPagamento', 'formaPagamento'] });

  const somaPagamentos = pagamentos.reduce((soma, pagamento) => soma + Number(pagamento.valor), 0);
  const pagoNoFinanceiro = conta?.status === 'pago' ? Number(conta.valorPago ?? conta.valor) : 0;
  const total = Number(pedido.valorTotal || 0);
  const pago = centavos(somaPagamentos + pagoNoFinanceiro);
  const saldo = conta?.status === 'pago' ? 0 : Math.max(0, centavos(total - pago));

  let status = 'pendente';
  if (saldo <= 0 && pago > 0) status = 'pago';
  else if (pago > 0) status = 'parcial';

  const ultimaData = [...pagamentos.map((pagamento) => pagamento.dataPagamento), conta?.status === 'pago' ? conta.dataPagamento : null]
    .filter(Boolean)
    .sort()
    .pop();

  return {
    total,
    pago,
    saldo,
    status,
    dataPagamento: ultimaData || null,
    pagamentos,
    pagoNoFinanceiro: pagoNoFinanceiro > 0 ? { valor: pagoNoFinanceiro, data: conta.dataPagamento, forma: conta.formaPagamento } : null,
  };
}

async function sincronizar() {
  const financeiroService = require('./financeiroService');
  await financeiroService.sincronizarOrigens();
}

async function registrar(pedido, { valor, data, forma, observacao, mpPaymentId }) {
  if (pedido.situacao === 'E') throw erro('Pedido cancelado não recebe pagamento.');
  if (!FORMAS.includes(forma)) throw erro('Escolha a forma de pagamento.');

  const valorNumero = centavos(String(valor ?? '').replace(',', '.'));
  if (!(valorNumero > 0)) throw erro('Informe o valor recebido.');

  const dataPagamento = String(data || '').trim() || hoje();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataPagamento)) throw erro('Data do pagamento inválida.');

  await sincronizar();
  const atual = await resumo(pedido);
  if (atual.saldo <= 0) throw erro('Este pedido já está pago.');
  // Pix do Mercado Pago entra como veio (o cliente pode ter pago um Pix antigo); manual não passa do saldo.
  if (!mpPaymentId && valorNumero > atual.saldo) throw erro(`O valor passa do saldo em aberto (${atual.saldo.toFixed(2).replace('.', ',')}).`);

  const pagamento = await PedidoPagamento.create({
    pedidoId: pedido.id,
    valor: valorNumero,
    dataPagamento,
    formaPagamento: forma,
    observacao: String(observacao || '').trim().slice(0, 255) || null,
    mpPaymentId: mpPaymentId || null,
  });

  // O Pix em aberto era do saldo antigo: não vale mais (gera outro se pedir de novo).
  if (pedido.mpPaymentId && pedido.mpPaymentId !== mpPaymentId) {
    mercadoPagoService.cancelarPagamento(pedido.mpPaymentId).catch(() => {});
  }
  if (pedido.pixCopiaCola) await pedido.update({ mpPaymentId: null, qrcodePix: null, pixCopiaCola: null, pixExpiraEm: null, pixValor: null });

  await sincronizar();
  return pagamento;
}

async function remover(pedido, pagamentoId) {
  const pagamento = await PedidoPagamento.findOne({ where: { id: pagamentoId, pedidoId: pedido.id } });
  if (!pagamento) throw erro('Pagamento não encontrado.', 404);
  await pagamento.destroy();
  await sincronizar();
}

// Pix do saldo para mandar ao cliente (link público /loja/pedidos/:token). Reaproveita o atual se
// ainda vale e é do mesmo valor.
async function gerarPix(pedido) {
  if (pedido.situacao === 'E') throw erro('Pedido cancelado.');
  await sincronizar();
  const { saldo } = await resumo(pedido);
  if (saldo <= 0) throw erro('Este pedido já está pago.');

  if (!pedido.tokenPagamento) await pedido.update({ tokenPagamento: crypto.randomBytes(24).toString('hex') });

  const valido = pedido.pixCopiaCola && pedido.pixExpiraEm && new Date(pedido.pixExpiraEm) > new Date() && Number(pedido.pixValor) === saldo;
  if (!valido) {
    if (pedido.mpPaymentId) mercadoPagoService.cancelarPagamento(pedido.mpPaymentId).catch(() => {});
    const dataExpiracao = new Date(Date.now() + VALIDADE_PIX_HORAS * 60 * 60 * 1000);
    const pagamentoMp = await mercadoPagoService
      .criarPagamentoPix({ valor: saldo, descricao: `San·Ryu — pedido #${pedido.id}`, email: pedido.emailCliente, referenciaExterna: `${PREFIXO_REFERENCIA}${pedido.id}`, dataExpiracao })
      .catch((err) => {
        logErro('Erro ao criar Pix do pedido no Mercado Pago, caindo para QR estático:', err);
        return null;
      });

    if (pagamentoMp) {
      await pedido.update({ mpPaymentId: pagamentoMp.paymentId, qrcodePix: pagamentoMp.qrcodeBase64, pixCopiaCola: pagamentoMp.pixCopiaCola, pixExpiraEm: dataExpiracao, pixValor: saldo });
    } else {
      const banco = await Banco.findOne({ order: [['id', 'ASC']] });
      if (!banco) throw erro('Não há conta Pix configurada (Mercado Pago ou Bancos).');
      const pixCopiaCola = pixService.gerarPayload({ chavePix: banco.chavePix, nomeRecebedor: banco.titular, cidade: banco.cidade, valor: saldo, txid: `${PREFIXO_REFERENCIA}${pedido.id}${Date.now()}`.slice(0, 25) });
      await pedido.update({ mpPaymentId: null, qrcodePix: await pixService.gerarQrCodeBase64(pixCopiaCola), pixCopiaCola, pixExpiraEm: dataExpiracao, pixValor: saldo });
    }
  }

  const base = ((await configService.obterValor('SITE_URL')) || '').replace(/\/+$/, '');
  return {
    valor: saldo,
    qrcodePix: pedido.qrcodePix,
    pixCopiaCola: pedido.pixCopiaCola,
    expiraEm: pedido.pixExpiraEm,
    baixaAutomatica: Boolean(pedido.mpPaymentId),
    caminho: `/loja/pedidos/${pedido.tokenPagamento}`,
    link: base ? `${base}/loja/pedidos/${pedido.tokenPagamento}` : null,
  };
}

// Pix do Mercado Pago aprovado num pedido do painel: vira um pagamento do pedido (uma vez só).
async function registrarPixAprovado(pedido, { paymentId, valor, aprovadoEm }) {
  if (paymentId && (await PedidoPagamento.findOne({ where: { mpPaymentId: String(paymentId) } }))) return false;
  const data = aprovadoEm ? new Date(aprovadoEm).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }) : hoje();
  try {
    await registrar(pedido, { valor: valor ?? pedido.pixValor, data, forma: 'pix', observacao: 'Pix (Mercado Pago)', mpPaymentId: paymentId ? String(paymentId) : 'mp' });
    return true;
  } catch (err) {
    logErro(`Pix aprovado do pedido ${pedido.id} não registrado:`, err);
    return false;
  }
}

module.exports = { FORMAS, resumo, registrar, remover, gerarPix, registrarPixAprovado };
