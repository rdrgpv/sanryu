const { Banco } = require('../models');
const pixService = require('./pixService');
const mercadoPagoService = require('./mercadoPagoService');
const { logErro } = require('../utils/logger');

const VALIDADE_QR_CODE_MS = 24 * 60 * 60 * 1000;

// Usado tanto pra bloquear regeneração de um QR ainda válido (tela pública) quanto pra decidir se
// vale a pena gerar um Pix novo antes de reenviar um lembrete de pagamento (ver eventoController).
// Conta a partir do último Pix gerado (pixGeradoEm); inscrições antigas, sem essa data, contam da
// data da inscrição.
function qrExpirado(eventoAluno) {
  const geradoEm = eventoAluno.pixGeradoEm || eventoAluno.createdAt;
  return Date.now() - new Date(geradoEm).getTime() >= VALIDADE_QR_CODE_MS;
}

// Gera um novo pagamento Pix (Mercado Pago dinâmico, com fallback pro QR estático de /admin/bancos)
// — usado numa inscrição nova, ao regenerar o QR code de uma pendência expirada, e ao renovar
// automaticamente antes de reenviar um lembrete de pagamento pendente.
async function gerarPagamentoPix({ valor, evento, email }) {
  let qrcodePix = null;
  let pixCopiaCola = null;
  let mpPaymentId = null;

  const pagamentoMp = await mercadoPagoService
    .criarPagamentoPix({
      valor,
      descricao: `Inscrição - ${evento.nome}`,
      email,
      referenciaExterna: `EVT${evento.id}-${Date.now()}`,
    })
    .catch((err) => {
      logErro('Erro ao criar pagamento Pix via Mercado Pago, caindo para QR estático:', err);
      return null;
    });

  if (pagamentoMp) {
    qrcodePix = pagamentoMp.qrcodeBase64;
    pixCopiaCola = pagamentoMp.pixCopiaCola;
    mpPaymentId = pagamentoMp.paymentId;
  } else {
    // Fallback: Mercado Pago não configurado (ou falhou) — usa a chave Pix estática de /admin/bancos.
    const banco = await Banco.findOne({ order: [['id', 'ASC']] });

    if (banco) {
      pixCopiaCola = pixService.gerarPayload({
        chavePix: banco.chavePix,
        nomeRecebedor: banco.titular,
        cidade: banco.cidade,
        valor,
        txid: `EVT${evento.id}${Date.now()}`,
      });
      qrcodePix = await pixService.gerarQrCodeBase64(pixCopiaCola);
    } else {
      logErro('Nenhuma configuração de conta Pix cadastrada (tabela banco); QR code não gerado.');
    }
  }

  return { qrcodePix, pixCopiaCola, mpPaymentId, pixGeradoEm: qrcodePix || pixCopiaCola ? new Date() : null };
}

const SEM_PIX = { qrcodePix: null, pixCopiaCola: null, mpPaymentId: null, pixGeradoEm: null };

// Pessoa voltou à página de inscrição com o Pix vencido: gera outro na hora, sem precisar clicar em
// "Gerar novo QR code". Só para quem ainda deve (pendente/expirado) e não pagou por outro meio.
async function renovarPixSeVencido(inscricao, evento) {
  const deve = ['pendente', 'expirado'].includes(inscricao.statusPagamento) && !inscricao.pagamentoExterno;
  if (!deve || !(Number(inscricao.valorCobrado) > 0)) return false;
  if (inscricao.statusPagamento === 'pendente' && !qrExpirado(inscricao)) return false;

  const novoPagamento = await gerarPagamentoPix({ valor: inscricao.valorCobrado, evento, email: inscricao.email });
  await inscricao.update({ ...novoPagamento, statusPagamento: 'pendente' });
  return true;
}

// Troca o valor de uma inscrição ainda não paga: cancela o Pix em aberto e gera outro com o valor
// novo (valor 0 = inscrição fica paga). Quem chama decide se reenvia o e-mail.
async function trocarValor(inscricao, valor, evento, extras = {}) {
  if (inscricao.mpPaymentId && inscricao.statusPagamento === 'pendente') {
    await mercadoPagoService.cancelarPagamento(inscricao.mpPaymentId).catch((err) => logErro('Erro ao cancelar o Pix antigo da inscrição:', err));
  }

  const pagamento = valor > 0 ? await gerarPagamentoPix({ valor, evento, email: inscricao.email }) : SEM_PIX;
  await inscricao.update({
    valorOriginal: inscricao.valorOriginal ?? inscricao.valorCobrado,
    valorCobrado: valor,
    statusPagamento: valor > 0 ? 'pendente' : 'pago',
    ...pagamento,
    ...extras,
  });
}

module.exports = { VALIDADE_QR_CODE_MS, SEM_PIX, qrExpirado, gerarPagamentoPix, renovarPixSeVencido, trocarValor };
