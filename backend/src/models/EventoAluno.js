const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const EventoAluno = sequelize.define('EventoAluno', {
  eventoId: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  email: {
    type: DataTypes.STRING,
    allowNull: false,
    validate: {
      isEmail: true,
    },
  },
  nome: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  // "faixa" é a faixa de DESTINO (a que a pessoa vai fazer o exame); faixaAtual é a que ela já tem.
  faixa: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  faixaAtual: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  // Tamanho físico da faixa (ex.: A1) — só relevante em Exame de Faixa. Quando a origem é "gatame"
  // vem pronto da integração (campo tamanho_faixa); só é pedido manualmente pra quem não veio de lá.
  tamanhoFaixa: {
    type: DataTypes.CHAR(2),
    allowNull: true,
  },
  dataNascimento: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  telefone: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  responsavel: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  numeroCarteirinha: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  validadeCarteirinha: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  // Null quando não se aplica (evento não é Exame de Faixa) — só true/false quando o valor foi
  // calculado com base em ter (ou não) carteirinha válida (número + validade em dia).
  carteirinhaValida: {
    type: DataTypes.BOOLEAN,
    allowNull: true,
  },
  origemDados: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  apto: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
  },
  valorCobrado: {
    type: DataTypes.DECIMAL(10, 2),
    allowNull: true,
  },
  // Com valor especial (EventoDesconto): o que seria cobrado pela regra normal, pra mostrar a
  // diferença na lista. Null = sem valor especial.
  valorOriginal: {
    type: DataTypes.DECIMAL(10, 2),
    allowNull: true,
  },
  eventoDescontoId: {
    type: DataTypes.INTEGER,
    allowNull: true,
  },
  // Treinamento: professor da pessoa (vem do Gatame quando existe; senão ela mesma informa).
  professor: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  // Certificado (treinamento): token do link público e quando o e-mail saiu.
  tokenCertificado: {
    type: DataTypes.STRING(64),
    allowNull: true,
  },
  certificadoEnviadoEm: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  // "cancelado" é sempre uma ação manual do admin (cancelar a cobrança Pix no Mercado Pago pra
  // ninguém pagar por engano) — diferente de "expirado", que o próprio Mercado Pago reporta e que
  // o fluxo de notificar pendentes trata como "gera um Pix novo e tenta de novo". Por isso os dois
  // não podem ser o mesmo valor: se fossem, cancelar uma cobrança faria ela "reviver" na próxima
  // leva de lembretes de pagamento pendente.
  statusPagamento: {
    type: DataTypes.ENUM('pendente', 'pago', 'expirado', 'cancelado'),
    allowNull: false,
    defaultValue: 'pendente',
  },
  // Pagamento recebido fora do Mercado Pago (dinheiro, maquininha, Pix em outra conta...), lançado
  // pelo admin. Quando preenchido, o status "pago" é definitivo: nem o webhook nem o "verificar
  // pagamento" do Mercado Pago podem mais mexer nele.
  pagamentoExterno: {
    type: DataTypes.STRING(40),
    allowNull: true,
  },
  pagamentoExternoEm: {
    type: DataTypes.DATEONLY,
    allowNull: true,
  },
  pagamentoExternoObs: {
    type: DataTypes.STRING(255),
    allowNull: true,
  },
  // Quando o Pix atual foi gerado: as 24h de validade contam daqui (null = inscrições antigas, que
  // contam da data da inscrição).
  pixGeradoEm: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  qrcodePix: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  pixCopiaCola: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  mpPaymentId: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  // Marca que esse inscrito já foi cadastrado como aluno novo no Gatame (via
  // eventoController.cadastrarNoGatame) — evita tentar de novo e mostrar duplicado à toa.
  cadastradoNoGatame: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
  },
  // Aluno do Sanryu criado (ou já existente, reaproveitado pelo email) a partir desse inscrito, via
  // eventoController.cadastrarComoAluno — null enquanto não cadastrado por aqui.
  alunoId: {
    type: DataTypes.INTEGER,
    allowNull: true,
  },
});

module.exports = EventoAluno;
