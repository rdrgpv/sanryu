const ajuda = require('./ajuda');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { chamar, models, mercadoPagoService } = ajuda;
const { processarPagamentoMercadoPago } = require('../src/services/mensalidadeService');

let pedido;
const cancelados = [];

before(async () => {
  await ajuda.iniciar();
  mercadoPagoService.criarPagamentoPix = async ({ valor }) => ({ paymentId: `mp-${valor}`, qrcodeBase64: 'qr', pixCopiaCola: `copia-${valor}` });
  mercadoPagoService.cancelarPagamento = async (id) => {
    cancelados.push(id);
    return {};
  };
  pedido = await models.Pedido.create({ nomeCliente: 'Ana', telefoneCliente: '11999999999', dataPedido: new Date(), situacao: 'P', canal: 'admin', valorTotal: 300 });
});

after(async () => {
  await ajuda.encerrar();
});

const lancamentos = (origem) => models.Lancamento.findAll({ where: { origem } });

test('sinal: registra parte, o saldo fica a receber no financeiro', async () => {
  const res = await chamar('POST', `/admin/pedidos/${pedido.id}/pagamentos`, { corpo: { valor: '100,00', forma: 'dinheiro', data: '2026-12-10', observacao: 'Sinal' } });
  assert.equal(res.status, 201);
  assert.equal(res.dados.status, 'parcial');
  assert.equal(res.dados.pago, 100);
  assert.equal(res.dados.saldo, 200);

  const [aReceber] = await lancamentos('pedido');
  assert.equal(aReceber.status, 'pendente');
  assert.equal(Number(aReceber.valor), 200, 'conta a receber só do saldo');
  const [recebido] = await lancamentos('pedidoPagamento');
  assert.equal(recebido.status, 'pago');
  assert.equal(Number(recebido.valorPago), 100);
  assert.equal(recebido.formaPagamento, 'dinheiro');

  const demais = await chamar('POST', `/admin/pedidos/${pedido.id}/pagamentos`, { corpo: { valor: 250, forma: 'pix' } });
  assert.equal(demais.status, 400, 'não passa do saldo');

  const estorno = await chamar('POST', `/admin/financeiro/lancamentos/${recebido.id}/estornar`);
  assert.equal(estorno.status, 400, 'desfaz pelo pedido, não pelo financeiro');

  const lista = await chamar('GET', '/admin/pedidos');
  const daLista = lista.dados.find((item) => item.id === pedido.id);
  assert.deepEqual([daLista.recebimento.status, daLista.recebimento.saldo], ['parcial', 200]);
});

test('Pix do saldo: link público e baixa automática pelo webhook', async () => {
  const pix = await chamar('POST', `/admin/pedidos/${pedido.id}/pix`);
  assert.equal(pix.status, 200);
  assert.equal(pix.dados.valor, 200);
  assert.equal(pix.dados.pixCopiaCola, 'copia-200');
  assert.match(pix.dados.caminho, /^\/loja\/pedidos\/[0-9a-f]+$/);

  const publico = await chamar('GET', pix.dados.caminho, { token: null });
  assert.equal(publico.status, 200);
  assert.equal(publico.dados.situacao, 'aguardando');
  assert.equal(publico.dados.saldo, 200);
  assert.equal(publico.dados.pixCopiaCola, 'copia-200');

  mercadoPagoService.consultarPagamento = async () => ({ statusPagamento: 'pago', referenciaExterna: `PED${pedido.id}`, valor: 200, aprovadoEm: '2026-12-11T10:00:00-03:00' });
  const resultado = await processarPagamentoMercadoPago('mp-200');
  assert.equal(resultado.baixada, true);
  const repetido = await processarPagamentoMercadoPago('mp-200');
  assert.equal(repetido.baixada, false, 'o mesmo Pix não entra duas vezes');

  const resumo = await chamar('GET', `/admin/pedidos/${pedido.id}/pagamentos`);
  assert.equal(resumo.dados.status, 'pago');
  assert.equal(resumo.dados.saldo, 0);
  assert.equal(resumo.dados.pagamentos.length, 2);
  assert.equal(resumo.dados.pagamentos[1].formaPagamento, 'pix');
  assert.equal((await lancamentos('pedido')).length, 0, 'nada mais a receber');

  const depois = await chamar('GET', pix.dados.caminho, { token: null });
  assert.equal(depois.dados.situacao, 'pago');
});

test('remover um pagamento volta o saldo a receber', async () => {
  const { dados } = await chamar('GET', `/admin/pedidos/${pedido.id}/pagamentos`);
  const sinal = dados.pagamentos[0];
  const res = await chamar('DELETE', `/admin/pedidos/${pedido.id}/pagamentos/${sinal.id}`);
  assert.equal(res.status, 200);
  assert.equal(res.dados.saldo, 100);
  const [aReceber] = await lancamentos('pedido');
  assert.equal(Number(aReceber.valor), 100);
  assert.equal((await lancamentos('pedidoPagamento')).length, 1);

  const excluir = await chamar('DELETE', `/admin/pedidos/${pedido.id}`);
  assert.equal(excluir.status, 400, 'pedido com pagamento não é excluído');
});
