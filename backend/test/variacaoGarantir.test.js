const ajuda = require('./ajuda');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { chamar, models } = ajuda;

let produto;
let tamanho;
let cor;

before(async () => {
  await ajuda.iniciar();
  produto = await models.Produto.create({ descricao: 'Faixa Bordada', controlaEstoque: false });
  tamanho = await models.Tamanho.create({ descricao: 'A2', ordem: 1, ativo: true });
  cor = await models.Cor.create({ descricao: 'Preta', corHex: '#000000', ativo: true });
});

after(async () => {
  await ajuda.encerrar();
});

test('cria a variação do tamanho/cor escolhidos e reaproveita na segunda vez', async () => {
  const primeira = await chamar('POST', '/admin/produto-variacoes/garantir', {
    corpo: { produtoId: produto.id, tamanhoId: tamanho.id, corId: cor.id, valorVenda: 130 },
  });
  assert.equal(primeira.status, 201);
  assert.equal(primeira.dados.tamanho.descricao, 'A2');
  assert.equal(primeira.dados.cor.descricao, 'Preta');
  assert.equal(Number(primeira.dados.valorVenda), 130);
  assert.match(primeira.dados.codigo, /^VAR-\d{6}$/);

  const segunda = await chamar('POST', '/admin/produto-variacoes/garantir', {
    corpo: { produtoId: produto.id, tamanhoId: tamanho.id, corId: cor.id },
  });
  assert.equal(segunda.status, 200);
  assert.equal(segunda.dados.id, primeira.dados.id);
});

test('produto inválido é recusado', async () => {
  const res = await chamar('POST', '/admin/produto-variacoes/garantir', { corpo: { produtoId: 9999 } });
  assert.equal(res.status, 400);
});

test('sem valor informado, a variação herda o valor padrão do produto', async () => {
  const produtoComPadrao = await models.Produto.create({ descricao: 'Faixa Bordada Marrom', valorCustoPadrao: 60, valorVendaPadrao: 150 });
  const res = await chamar('POST', '/admin/produto-variacoes/garantir', { corpo: { produtoId: produtoComPadrao.id, tamanhoId: tamanho.id } });
  assert.equal(res.status, 201);
  assert.equal(Number(res.dados.valorVenda), 150);
  assert.equal(Number(res.dados.valorCusto), 60);

  const cadastro = await chamar('POST', '/admin/produto-variacoes', { corpo: { produtoId: produtoComPadrao.id, corId: cor.id } });
  assert.equal(cadastro.status, 201);
  assert.equal(Number(cadastro.dados.valorVenda), 150, 'cadastro de variação também herda');
});
