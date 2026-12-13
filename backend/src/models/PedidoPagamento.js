const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

// Pagamento (sinal, parcela ou quitação) de um pedido de venda, registrado no próprio pedido ou
// recebido pelo Pix do saldo. Cada um vira uma receita paga no financeiro (origem
// "pedidoPagamento"); o que falta pagar fica na conta a receber do pedido (origem "pedido").
const PedidoPagamento = sequelize.define('PedidoPagamento', {
  pedidoId: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  valor: {
    type: DataTypes.DECIMAL(10, 2),
    allowNull: false,
  },
  dataPagamento: {
    type: DataTypes.DATEONLY,
    allowNull: false,
  },
  formaPagamento: {
    type: DataTypes.STRING(20),
    allowNull: false,
  },
  observacao: {
    type: DataTypes.STRING(255),
    allowNull: true,
  },
  // Pix do Mercado Pago que gerou esse pagamento (evita registrar o mesmo Pix duas vezes).
  mpPaymentId: {
    type: DataTypes.STRING,
    allowNull: true,
  },
});

module.exports = PedidoPagamento;
