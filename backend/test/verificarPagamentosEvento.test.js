const ajuda = require('./ajuda');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { chamar, models, mercadoPagoService } = ajuda;

let evento;

before(async () => {
  await ajuda.iniciar();
  await models.TipoEvento.create({ nome: 'Exame de Faixa', cobravel: true });
  const tipo = await models.TipoEvento.create({ nome: 'Seminário', cobravel: true });
  evento = await models.Evento.create({ nome: 'Seminário', data: new Date(), tipoEventoId: tipo.id, valor: 100 });
});

after(async () => {
  await ajuda.encerrar();
});

test('verifica de uma vez os Pix em aberto do evento', async () => {
  const base = { eventoId: evento.id, valorCobrado: 100 };
  const paga = await models.EventoAluno.create({ ...base, email: 'a@x.test', nome: 'A', statusPagamento: 'pendente', mpPaymentId: 'mp-pago' });
  const recusada = await models.EventoAluno.create({ ...base, email: 'b@x.test', nome: 'B', statusPagamento: 'pendente', mpPaymentId: 'mp-recusado' });
  const aguardando = await models.EventoAluno.create({ ...base, email: 'c@x.test', nome: 'C', statusPagamento: 'pendente', mpPaymentId: 'mp-aberto' });
  await models.EventoAluno.create({ ...base, email: 'd@x.test', nome: 'D', statusPagamento: 'pendente' });
  await models.EventoAluno.create({ ...base, email: 'e@x.test', nome: 'E', statusPagamento: 'cancelado', mpPaymentId: 'mp-cancelado' });

  const status = { 'mp-pago': 'pago', 'mp-recusado': 'expirado', 'mp-aberto': 'pendente' };
  const consultados = [];
  mercadoPagoService.consultarPagamento = async (id) => {
    consultados.push(id);
    return { statusPagamento: status[id] };
  };

  const res = await chamar('POST', `/admin/eventos/${evento.id}/verificar-pagamentos`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.dados, { verificadas: 3, pagas: 1, expiradas: 1, semPixMercadoPago: 1, falhas: 0 });
  assert.ok(!consultados.includes('mp-cancelado'), 'cancelada não é consultada');

  await Promise.all([paga, recusada, aguardando].map((inscricao) => inscricao.reload()));
  assert.deepEqual([paga.statusPagamento, recusada.statusPagamento, aguardando.statusPagamento], ['pago', 'expirado', 'pendente']);
});
