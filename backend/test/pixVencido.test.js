const ajuda = require('./ajuda');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { chamar, models, mercadoPagoService } = ajuda;
const gatameService = require('../src/services/gatameService');
const { qrExpirado } = require('../src/services/pagamentoInscricaoService');

const UM_DIA = 24 * 60 * 60 * 1000;
let evento;
let contador = 0;
const cancelados = [];

gatameService.consultarAluno = async () => ({
  apto: true,
  candidatos: [{ nome: 'Ana Lima', faixa: 'Branca', origem: 'gatame', email: 'ana@sanryu.test', numero_carteirinha: '123', tamanho_faixa: 'A2' }],
});

before(async () => {
  await ajuda.iniciar();
  mercadoPagoService.criarPagamentoPix = async () => {
    contador += 1;
    return { paymentId: `mp${contador}`, qrcodeBase64: `qr${contador}`, pixCopiaCola: `copia${contador}` };
  };
  mercadoPagoService.cancelarPagamento = async (id) => {
    cancelados.push(id);
    return {};
  };
  await models.TipoEvento.create({ nome: 'Exame de Faixa', cobravel: true });
  const tipo = await models.TipoEvento.create({ nome: 'Seminário', cobravel: true });
  evento = await models.Evento.create({ nome: 'Seminário', data: new Date(), tipoEventoId: tipo.id, valor: 100, publicado: true });
});

after(async () => {
  await ajuda.encerrar();
});

test('as 24h contam do último Pix gerado, não da data da inscrição', () => {
  const antiga = new Date(Date.now() - 3 * UM_DIA);
  assert.equal(qrExpirado({ createdAt: antiga, pixGeradoEm: null }), true);
  assert.equal(qrExpirado({ createdAt: antiga, pixGeradoEm: new Date() }), false);
});

test('quem volta com o Pix vencido recebe um novo automaticamente', async () => {
  const primeira = await chamar('POST', `/eventos/${evento.id}/inscricoes`, { corpo: { email: 'ana@sanryu.test' }, token: null });
  assert.equal(primeira.status, 201);
  assert.equal(primeira.dados.mpPaymentId, 'mp1');
  assert.ok(primeira.dados.pixGeradoEm);

  // Ainda no prazo: devolve o mesmo Pix.
  const deNovo = await chamar('POST', `/eventos/${evento.id}/inscricoes`, { corpo: { email: 'ana@sanryu.test' }, token: null });
  assert.equal(deNovo.dados.jaInscrito, true);
  assert.equal(deNovo.dados.mpPaymentId, 'mp1');

  // Venceu: gera outro sem precisar clicar.
  await models.EventoAluno.update({ pixGeradoEm: new Date(Date.now() - 2 * UM_DIA) }, { where: { id: primeira.dados.id } });
  const vencido = await chamar('POST', `/eventos/${evento.id}/inscricoes`, { corpo: { email: 'ana@sanryu.test' }, token: null });
  assert.equal(vencido.dados.jaInscrito, true);
  assert.equal(vencido.dados.qrCodeRenovado, true);
  assert.equal(vencido.dados.mpPaymentId, 'mp2');
  assert.equal(vencido.dados.statusPagamento, 'pendente');
});

test('editar o valor de inscrição não paga gera um Pix novo com o valor novo', async () => {
  const inscricao = await models.EventoAluno.findOne({ where: { email: 'ana@sanryu.test' } });
  const pixAntigo = inscricao.mpPaymentId;

  const res = await chamar('PUT', `/admin/inscricoes/${inscricao.id}`, { corpo: { nome: inscricao.nome, valorCobrado: '80,50' } });
  assert.equal(res.status, 200);
  assert.equal(Number(res.dados.valorCobrado), 80.5);
  assert.equal(Number(res.dados.valorOriginal), 100);
  assert.notEqual(res.dados.mpPaymentId, pixAntigo);
  assert.ok(cancelados.includes(pixAntigo), 'cancela o Pix com o valor antigo');

  const mesmoValor = await chamar('PUT', `/admin/inscricoes/${inscricao.id}`, { corpo: { nome: inscricao.nome, valorCobrado: 80.5 } });
  assert.equal(mesmoValor.dados.mpPaymentId, res.dados.mpPaymentId, 'mesmo valor não gera Pix');

  const zero = await chamar('PUT', `/admin/inscricoes/${inscricao.id}`, { corpo: { nome: inscricao.nome, valorCobrado: 0 } });
  assert.equal(zero.dados.statusPagamento, 'pago', 'valor zero = isento');

  const invalido = await chamar('PUT', `/admin/inscricoes/${inscricao.id}`, { corpo: { valorCobrado: -5 } });
  assert.equal(invalido.status, 400);
});

test('editar o valor de inscrição já paga só corrige o registro', async () => {
  const paga = await models.EventoAluno.create({
    eventoId: evento.id, email: 'bia@sanryu.test', nome: 'Bia', valorCobrado: 100, statusPagamento: 'pago', pagamentoExterno: 'dinheiro',
  });
  const res = await chamar('PUT', `/admin/inscricoes/${paga.id}`, { corpo: { nome: 'Bia', valorCobrado: 90 } });
  assert.equal(res.status, 200);
  assert.equal(res.dados.statusPagamento, 'pago');
  assert.equal(Number(res.dados.valorCobrado), 90);
  assert.equal(res.dados.mpPaymentId, null);
});
