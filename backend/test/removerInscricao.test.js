const ajuda = require('./ajuda');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { chamar, models, mercadoPagoService, token } = ajuda;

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

test('exclui a inscrição, cancela o Pix em aberto e libera o valor especial', async () => {
  const inscricao = await models.EventoAluno.create({
    eventoId: evento.id,
    email: 'a@x.test',
    nome: 'A',
    valorCobrado: 50,
    statusPagamento: 'pendente',
    mpPaymentId: 'mp-aberto',
  });
  const desconto = await models.EventoDesconto.create({ eventoId: evento.id, email: 'a@x.test', valor: 50, eventoAlunoId: inscricao.id });

  const cancelados = [];
  mercadoPagoService.cancelarPagamento = async (id) => cancelados.push(id);

  const res = await chamar('DELETE', `/admin/inscricoes/${inscricao.id}`);
  assert.equal(res.status, 204);
  assert.deepEqual(cancelados, ['mp-aberto']);
  assert.equal(await models.EventoAluno.findByPk(inscricao.id), null);
  await desconto.reload();
  assert.equal(desconto.eventoAlunoId, null);
});

test('não exclui se o Pix em aberto não pôde ser cancelado', async () => {
  const inscricao = await models.EventoAluno.create({
    eventoId: evento.id,
    email: 'b@x.test',
    nome: 'B',
    valorCobrado: 100,
    statusPagamento: 'pendente',
    mpPaymentId: 'mp-falha',
  });
  mercadoPagoService.cancelarPagamento = async () => {
    throw new Error('fora do ar');
  };

  const res = await chamar('DELETE', `/admin/inscricoes/${inscricao.id}`);
  assert.equal(res.status, 502);
  assert.ok(await models.EventoAluno.findByPk(inscricao.id));
});

test('recepção não pode excluir inscrição', async () => {
  const inscricao = await models.EventoAluno.create({ eventoId: evento.id, email: 'c@x.test', nome: 'C', valorCobrado: 100, statusPagamento: 'pago' });

  const res = await chamar('DELETE', `/admin/inscricoes/${inscricao.id}`, { token: token({ id: 2, username: 'rec', perfil: 'recepcao' }) });
  assert.equal(res.status, 403);
  assert.ok(await models.EventoAluno.findByPk(inscricao.id));
});
