const ajuda = require('./ajuda');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { chamar, models, mercadoPagoService } = ajuda;
const { processarPagamentoMercadoPago } = require('../src/services/mensalidadeService');

let evento;
const cancelados = [];

before(async () => {
  await ajuda.iniciar();
  mercadoPagoService.cancelarPagamento = async (id) => {
    cancelados.push(id);
    return {};
  };
  await models.TipoEvento.create({ nome: 'Exame de Faixa', cobravel: true });
  const tipo = await models.TipoEvento.create({ nome: 'Seminário', cobravel: true });
  evento = await models.Evento.create({ nome: 'Seminário', data: new Date(), tipoEventoId: tipo.id, valor: 100 });
});

after(async () => {
  await ajuda.encerrar();
});

function criarInscricao(dados = {}) {
  return models.EventoAluno.create({ eventoId: evento.id, email: 'ana@sanryu.test', nome: 'Ana', valorCobrado: 100, ...dados });
}

test('registra pagamento por outro sistema e cancela o Pix em aberto', async () => {
  const inscricao = await criarInscricao({ mpPaymentId: '555', statusPagamento: 'pendente' });

  const res = await chamar('POST', `/admin/inscricoes/${inscricao.id}/pagamento-externo`, {
    corpo: { forma: 'dinheiro', data: '2026-11-28', observacao: 'Pago na recepção' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.dados.statusPagamento, 'pago');
  assert.equal(res.dados.pagamentoExterno, 'dinheiro');
  assert.equal(res.dados.pagamentoExternoEm, '2026-11-28');
  assert.equal(res.dados.pagamentoExternoObs, 'Pago na recepção');
  assert.deepEqual(cancelados, ['555'], 'cancela o Pix pra não pagar duas vezes');

  // O Mercado Pago depois reporta o Pix como cancelado: não pode desfazer a baixa manual.
  mercadoPagoService.consultarPagamento = async () => ({ statusPagamento: 'expirado', referenciaExterna: '' });
  await processarPagamentoMercadoPago('555');
  const verificada = await chamar('POST', `/admin/inscricoes/${inscricao.id}/verificar-pagamento`);
  assert.equal(verificada.dados.statusPagamento, 'pago');
  await inscricao.reload();
  assert.equal(inscricao.statusPagamento, 'pago');

  const deNovo = await chamar('POST', `/admin/inscricoes/${inscricao.id}/pagamento-externo`, { corpo: { forma: 'pix' } });
  assert.equal(deNovo.status, 400, 'já pago');
});

test('exige forma de pagamento e funciona sem Pix do Mercado Pago', async () => {
  const inscricao = await criarInscricao({ statusPagamento: 'expirado' });

  const semForma = await chamar('POST', `/admin/inscricoes/${inscricao.id}/pagamento-externo`, { corpo: {} });
  assert.equal(semForma.status, 400);

  const res = await chamar('POST', `/admin/inscricoes/${inscricao.id}/pagamento-externo`, { corpo: { forma: 'cartao' } });
  assert.equal(res.status, 200);
  assert.equal(res.dados.statusPagamento, 'pago');
  assert.match(res.dados.pagamentoExternoEm, /^\d{4}-\d{2}-\d{2}$/, 'data padrão = hoje');
});
