const { sequelize, Pedido, PedidoItem, PedidoItemPersonalizacao, ProdutoVariacao, Produto, Cor, Tamanho, TipoPersonalizacao } = require('../models');
const pedidoService = require('../services/pedidoService');
const financeiroService = require('../services/financeiroService');
const pedidoPagamentoService = require('../services/pedidoPagamentoService');
const pedidoCompraService = require('../services/pedidoCompraService');

const INCLUDE_ITENS = {
  model: PedidoItem,
  as: 'itens',
  include: [
    {
      model: ProdutoVariacao,
      as: 'produtoVariacao',
      include: [
        { model: Produto, as: 'produto' },
        { model: Cor, as: 'cor' },
        { model: Tamanho, as: 'tamanho' },
      ],
    },
    {
      model: PedidoItemPersonalizacao,
      as: 'personalizacoes',
      include: [{ model: TipoPersonalizacao, as: 'tipoPersonalizacao' }],
    },
  ],
};

// Itens na listagem: só o que a grade mostra (a foto do produto pesa e fica de fora).
const INCLUDE_ITENS_LISTA = {
  model: PedidoItem,
  as: 'itens',
  attributes: ['id', 'quantidade', 'valorUnitario', 'valorTotal', 'observacao'],
  include: [
    {
      model: ProdutoVariacao,
      as: 'produtoVariacao',
      attributes: ['id', 'codigo'],
      include: [
        { model: Produto, as: 'produto', attributes: ['id', 'descricao'] },
        { model: Cor, as: 'cor', attributes: ['id', 'descricao'] },
        { model: Tamanho, as: 'tamanho', attributes: ['id', 'descricao'] },
      ],
    },
    {
      model: PedidoItemPersonalizacao,
      as: 'personalizacoes',
      attributes: ['id', 'textoPersonalizado', 'corPersonalizacao', 'posicao'],
      include: [{ model: TipoPersonalizacao, as: 'tipoPersonalizacao', attributes: ['id', 'descricao'] }],
    },
  ],
};

async function listar(req, res) {
  const where = {};
  if (req.query.situacao) where.situacao = req.query.situacao;

  const pedidos = await Pedido.findAll({ where, include: [INCLUDE_ITENS_LISTA], order: [['dataPedido', 'DESC']] });

  // O recebimento da venda é dado no financeiro (conta a receber de origem "pedido"); aqui só mostra.
  // Sincroniza antes pra pedido recém-criado já ter a conta a receber.
  await financeiroService.sincronizarOrigens();
  // recebimento: { status: pago | parcial | pendente, pago, saldo, dataPagamento } — soma os
  // pagamentos do pedido (sinal/parcelas/Pix) e a baixa dada direto no financeiro.
  const resumos = await Promise.all(pedidos.map((pedido) => pedidoPagamentoService.resumo(pedido)));

  res.json(
    pedidos.map((pedido, indice) => {
      const { status, pago, saldo, dataPagamento } = resumos[indice];
      return { ...pedido.toJSON(), recebimento: { status, pago, saldo, dataPagamento } };
    })
  );
}

async function buscarPorId(req, res) {
  const pedido = await Pedido.findByPk(req.params.id, { include: [INCLUDE_ITENS] });

  if (!pedido) {
    return res.status(404).json({ error: 'Pedido não encontrado.' });
  }

  res.json(pedido);
}

async function criar(req, res) {
  try {
    const pedido = await sequelize.transaction(async (t) => {
      const novo = await Pedido.create(
        {
          nomeCliente: req.body.nomeCliente,
          telefoneCliente: req.body.telefoneCliente || null,
          emailCliente: req.body.emailCliente || null,
          dataPedido: req.body.dataPedido || new Date(),
          situacao: 'P',
          valorDesconto: req.body.valorDesconto || 0,
          dataPrevistaEntrega: req.body.dataPrevistaEntrega || null,
          observacao: req.body.observacao || null,
        },
        { transaction: t }
      );

      const itensCriados = await pedidoService.salvarItens(novo, req.body.itens, t);
      await pedidoService.recalcularTotais(novo, itensCriados, t);
      return novo;
    });

    res.status(201).json(await Pedido.findByPk(pedido.id, { include: [INCLUDE_ITENS] }));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

async function atualizar(req, res) {
  const pedido = await Pedido.findByPk(req.params.id);

  if (!pedido) {
    return res.status(404).json({ error: 'Pedido não encontrado.' });
  }

  // F só é setado pela ação "entregar" e C só automaticamente na geração de pedido de compra
  // (Fase 3) — pela edição genérica só é permitido manter pendente ou cancelar.
  if (req.body.situacao !== undefined && !['P', 'E'].includes(req.body.situacao)) {
    return res.status(400).json({ error: 'Situação inválida para atualização direta. Use as ações específicas.' });
  }

  try {
    await sequelize.transaction(async (t) => {
      await pedido.update(
        {
          nomeCliente: req.body.nomeCliente,
          telefoneCliente: req.body.telefoneCliente || null,
          emailCliente: req.body.emailCliente || null,
          situacao: req.body.situacao || pedido.situacao,
          valorDesconto: req.body.valorDesconto || 0,
          dataPrevistaEntrega: req.body.dataPrevistaEntrega || null,
          observacao: req.body.observacao || null,
        },
        { transaction: t }
      );

      const itensCriados = await pedidoService.salvarItens(pedido, req.body.itens, t);
      await pedidoService.recalcularTotais(pedido, itensCriados, t);
    });

    res.json(await Pedido.findByPk(pedido.id, { include: [INCLUDE_ITENS] }));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

async function remover(req, res) {
  const pedido = await Pedido.findByPk(req.params.id);

  if (!pedido) {
    return res.status(404).json({ error: 'Pedido não encontrado.' });
  }

  if (pedido.situacao !== 'P') {
    return res.status(400).json({ error: 'Só é possível excluir pedidos pendentes.' });
  }

  const { pago } = await pedidoPagamentoService.resumo(pedido);
  if (pago > 0) {
    return res.status(400).json({ error: 'Este pedido já tem pagamento registrado. Remova os pagamentos ou cancele o pedido.' });
  }

  await pedido.destroy();
  res.status(204).send();
}

// ---- Pagamentos do pedido (sinal, parcelas, quitação, Pix do saldo) ----

async function carregarPedido(req, res) {
  const pedido = await Pedido.findByPk(req.params.id);
  if (!pedido) res.status(404).json({ error: 'Pedido não encontrado.' });
  return pedido;
}

function responderErro(res, err) {
  if (err.status) return res.status(err.status).json({ error: err.message });
  console.error(err);
  return res.status(500).json({ error: 'Não foi possível concluir agora.' });
}

async function pagamentos(req, res) {
  const pedido = await carregarPedido(req, res);
  if (!pedido) return;
  await financeiroService.sincronizarOrigens();
  res.json(await pedidoPagamentoService.resumo(pedido));
}

async function registrarPagamento(req, res) {
  const pedido = await carregarPedido(req, res);
  if (!pedido) return;
  try {
    await pedidoPagamentoService.registrar(pedido, req.body);
    res.status(201).json(await pedidoPagamentoService.resumo(pedido));
  } catch (err) {
    responderErro(res, err);
  }
}

async function removerPagamento(req, res) {
  const pedido = await carregarPedido(req, res);
  if (!pedido) return;
  try {
    await pedidoPagamentoService.remover(pedido, Number(req.params.pagamentoId));
    res.json(await pedidoPagamentoService.resumo(pedido));
  } catch (err) {
    responderErro(res, err);
  }
}

async function gerarPix(req, res) {
  const pedido = await carregarPedido(req, res);
  if (!pedido) return;
  try {
    res.json(await pedidoPagamentoService.gerarPix(pedido));
  } catch (err) {
    responderErro(res, err);
  }
}

async function entregar(req, res) {
  const pedido = await Pedido.findByPk(req.params.id);

  if (!pedido) {
    return res.status(404).json({ error: 'Pedido não encontrado.' });
  }

  try {
    await sequelize.transaction((t) => pedidoService.entregar(pedido, t));
    res.json(await Pedido.findByPk(pedido.id, { include: [INCLUDE_ITENS] }));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

async function itensPendentesCompra(req, res) {
  const pedido = await Pedido.findByPk(req.params.id);

  if (!pedido) {
    return res.status(404).json({ error: 'Pedido não encontrado.' });
  }

  res.json(await pedidoCompraService.calcularItensPendentesCompra(pedido));
}

module.exports = { listar, buscarPorId, criar, atualizar, remover, entregar, itensPendentesCompra, pagamentos, registrarPagamento, removerPagamento, gerarPix };
