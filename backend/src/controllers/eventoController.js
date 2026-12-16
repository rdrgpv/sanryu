const { Evento, TipoEvento, EventoAluno, EventoDesconto, Instrutor, Aluno, Faixa, Academia } = require('../models');
const eventoDescontoService = require('../services/eventoDescontoService');
const certificadoService = require('../services/certificadoService');
const configService = require('../services/configService');
const QRCode = require('qrcode');
const { TIPO_EXAME_DE_FAIXA_ID } = require('../services/valorInscricaoService');
const mercadoPagoService = require('../services/mercadoPagoService');
const emailService = require('../services/emailService');
const gatameService = require('../services/gatameService');
const { qrExpirado, gerarPagamentoPix, trocarValor } = require('../services/pagamentoInscricaoService');
const { logErro } = require('../utils/logger');

// Aplica a regra de valor do item 2: só é permitido usar o campo "valor" do evento
// quando o tipo é cobrável e diferente de Exame de Faixa (cujo valor vem da faixa).
const LINK_MAPA = /^https:\/\/((www\.)?google\.com(\.[a-z]{2})?\/maps|maps\.google\.com(\.[a-z]{2})?|maps\.app\.goo\.gl|goo\.gl\/maps)(\/|\?|$)/i;

async function aplicarRegraValor(dados) {
  const linkMapa = String(dados.linkMapa || '').trim();
  if (linkMapa && !LINK_MAPA.test(linkMapa)) {
    throw new Error('O link do mapa precisa ser do Google Maps (no Maps, use "Compartilhar" e copie o link).');
  }
  dados = { ...dados, linkMapa: linkMapa || null };

  const tipoEvento = await TipoEvento.findByPk(dados.tipoEventoId);

  if (!tipoEvento) {
    throw new Error('Tipo de evento inválido.');
  }

  const podeUsarValorProprio = tipoEvento.cobravel && tipoEvento.id !== TIPO_EXAME_DE_FAIXA_ID;

  return { ...dados, valor: podeUsarValorProprio ? dados.valor ?? null : null };
}

async function listar(req, res) {
  const eventos = await Evento.findAll({
    include: [
      { model: TipoEvento, as: 'tipoEvento' },
      { model: Instrutor, as: 'instrutor' },
    ],
    order: [['data', 'DESC']],
  });
  res.json(eventos);
}

async function buscarPorId(req, res) {
  const evento = await Evento.findByPk(req.params.id, {
    include: [
      { model: TipoEvento, as: 'tipoEvento' },
      { model: Instrutor, as: 'instrutor' },
    ],
  });

  if (!evento) {
    return res.status(404).json({ error: 'Evento não encontrado.' });
  }

  res.json(evento);
}

async function criar(req, res) {
  try {
    const payload = await aplicarRegraValor(req.body);
    const evento = await Evento.create(payload);
    res.status(201).json(evento);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

async function atualizar(req, res) {
  const evento = await Evento.findByPk(req.params.id);

  if (!evento) {
    return res.status(404).json({ error: 'Evento não encontrado.' });
  }

  try {
    const payload = await aplicarRegraValor({ ...evento.toJSON(), ...req.body });
    await evento.update(payload);
    res.json(evento);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

async function remover(req, res) {
  const evento = await Evento.findByPk(req.params.id);

  if (!evento) {
    return res.status(404).json({ error: 'Evento não encontrado.' });
  }

  await evento.destroy();
  res.status(204).send();
}

async function listarInscricoes(req, res) {
  const evento = await Evento.findByPk(req.params.id);

  if (!evento) {
    return res.status(404).json({ error: 'Evento não encontrado.' });
  }

  const inscricoes = await EventoAluno.findAll({
    where: { eventoId: evento.id },
    order: [['createdAt', 'DESC']],
  });

  res.json(inscricoes);
}

async function verificarPagamento(req, res) {
  const inscricao = await EventoAluno.findByPk(req.params.id);

  if (!inscricao) {
    return res.status(404).json({ error: 'Inscrição não encontrada.' });
  }

  if (!inscricao.mpPaymentId) {
    return res.status(400).json({ error: 'Esta inscrição não possui um pagamento via Mercado Pago associado.' });
  }

  // "cancelado" é definitivo (ação manual do admin) — o Mercado Pago também reporta esse pagamento
  // como "cancelled", que mapearStatusPagamento traduz pra "expirado". Sem esse corte aqui, verificar
  // de novo rebaixaria o cancelamento pra "expirado" e a cobrança voltaria a ser reenviada no
  // próximo "notificar pendentes".
  if (inscricao.statusPagamento === 'cancelado' || inscricao.pagamentoExterno) {
    return res.json(inscricao);
  }

  try {
    const resultado = await mercadoPagoService.consultarPagamento(inscricao.mpPaymentId);

    if (resultado.statusPagamento !== inscricao.statusPagamento) {
      await inscricao.update({ statusPagamento: resultado.statusPagamento });
    }

    res.json(inscricao);
  } catch (err) {
    if (err.interno) {
      logErro('Erro de configuração ao consultar pagamento no Mercado Pago:', err);
      return res.status(500).json({ error: 'Erro de configuração ao consultar o Mercado Pago.' });
    }

    logErro('Erro ao consultar status do pagamento no Mercado Pago:', err);
    res.status(502).json({ error: 'Não foi possível consultar o status do pagamento agora. Tente novamente.' });
  }
}

// Cancela a cobrança Pix no Mercado Pago pra ninguém pagar por engano depois que o admin já não
// quer mais aquele pagamento em aberto. O MP só aceita cancelar pagamento "pending" — por isso a
// checagem de statusPagamento aqui, antes de gastar a chamada.
async function cancelarPagamento(req, res) {
  const inscricao = await EventoAluno.findByPk(req.params.id);

  if (!inscricao) {
    return res.status(404).json({ error: 'Inscrição não encontrada.' });
  }

  if (!inscricao.mpPaymentId) {
    return res.status(400).json({ error: 'Esta inscrição não possui um pagamento via Mercado Pago associado.' });
  }

  if (inscricao.statusPagamento !== 'pendente') {
    return res.status(400).json({ error: 'Só é possível cancelar um pagamento que ainda está pendente.' });
  }

  try {
    await mercadoPagoService.cancelarPagamento(inscricao.mpPaymentId);
    await inscricao.update({ statusPagamento: 'cancelado' });
    res.json(inscricao);
  } catch (err) {
    if (err.interno) {
      logErro('Erro de configuração ao cancelar pagamento no Mercado Pago:', err);
      return res.status(500).json({ error: 'Erro de configuração ao cancelar o pagamento no Mercado Pago.' });
    }

    logErro('Erro ao cancelar pagamento no Mercado Pago:', err);
    res.status(502).json({ error: 'Não foi possível cancelar o pagamento agora. Tente novamente.' });
  }
}

// Exclui uma inscrição (feita por engano, duplicada, desistência). Se ainda há um Pix em aberto no
// Mercado Pago, tenta cancelar antes — senão a pessoa poderia pagar uma inscrição que não existe
// mais. Um valor especial aplicado nela volta a ficar livre pra uma nova inscrição.
async function removerInscricao(req, res) {
  const inscricao = await EventoAluno.findByPk(req.params.id);

  if (!inscricao) {
    return res.status(404).json({ error: 'Inscrição não encontrada.' });
  }

  if (inscricao.mpPaymentId && inscricao.statusPagamento === 'pendente') {
    try {
      await mercadoPagoService.cancelarPagamento(inscricao.mpPaymentId);
    } catch (err) {
      logErro('Erro ao cancelar Pix ao excluir inscrição:', err);
      return res.status(502).json({ error: 'Não foi possível cancelar o Pix em aberto no Mercado Pago. Tente novamente.' });
    }
  }

  await EventoDesconto.update({ eventoAlunoId: null }, { where: { eventoAlunoId: inscricao.id } });
  await inscricao.destroy();
  res.status(204).send();
}

const FORMAS_PAGAMENTO_EXTERNO = ['dinheiro', 'pix', 'cartao', 'transferencia', 'outro'];

// Dá baixa numa inscrição paga por fora do Mercado Pago (dinheiro no dia, maquininha, Pix direto
// em outra conta...). Se ainda existe uma cobrança Pix em aberto no Mercado Pago, cancela antes,
// senão a pessoa poderia pagar duas vezes. Não entra no financeiro (eventos ficam de fora dele).
async function registrarPagamentoExterno(req, res) {
  const inscricao = await EventoAluno.findByPk(req.params.id);

  if (!inscricao) {
    return res.status(404).json({ error: 'Inscrição não encontrada.' });
  }

  if (inscricao.statusPagamento === 'pago') {
    return res.status(400).json({ error: 'Esta inscrição já está paga.' });
  }

  const forma = String(req.body.forma || '').trim();
  if (!FORMAS_PAGAMENTO_EXTERNO.includes(forma)) {
    return res.status(400).json({ error: 'Informe a forma de pagamento.' });
  }

  const data = String(req.body.data || '').trim() || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) {
    return res.status(400).json({ error: 'Data do pagamento inválida.' });
  }

  const observacao = String(req.body.observacao || '').trim().slice(0, 255) || null;

  if (inscricao.mpPaymentId && inscricao.statusPagamento === 'pendente') {
    try {
      await mercadoPagoService.cancelarPagamento(inscricao.mpPaymentId);
    } catch (err) {
      logErro('Erro ao cancelar o Pix antes de registrar pagamento externo:', err);
      return res.status(502).json({
        error: 'Não foi possível cancelar o Pix em aberto no Mercado Pago. Use "Verificar pagamento" (ele pode já ter sido pago) e tente de novo.',
      });
    }
  }

  await inscricao.update({
    statusPagamento: 'pago',
    pagamentoExterno: forma,
    pagamentoExternoEm: data,
    pagamentoExternoObs: observacao,
  });
  res.json(inscricao);
}

// Corrige os dados da inscrição pública (nome, contato, faixa, carteirinha) e, se o admin quiser, o
// valor cobrado. Status de pagamento, apto, origem e dados do Mercado Pago têm fluxos próprios
// (verificar/cancelar/registrar pagamento) e não são editáveis aqui.
async function atualizarInscricao(req, res) {
  const inscricao = await EventoAluno.findByPk(req.params.id);

  if (!inscricao) {
    return res.status(404).json({ error: 'Inscrição não encontrada.' });
  }

  const {
    nome,
    email,
    telefone,
    faixa,
    faixaAtual,
    tamanhoFaixa,
    dataNascimento,
    responsavel,
    numeroCarteirinha,
    validadeCarteirinha,
    valorCobrado,
  } = req.body;

  // Valor: vazio/ausente = não mexe. Se mudou e a inscrição ainda não foi paga, o Pix em aberto é
  // cancelado e sai outro com o valor novo (valor 0 = fica paga). Já paga: só corrige o registro.
  let valorNovo = null;
  if (valorCobrado !== undefined && valorCobrado !== null && valorCobrado !== '') {
    valorNovo = Math.round(Number(String(valorCobrado).replace(',', '.')) * 100) / 100;
    if (!Number.isFinite(valorNovo) || valorNovo < 0) {
      return res.status(400).json({ error: 'Valor inválido.' });
    }
    if (inscricao.valorCobrado != null && Number(inscricao.valorCobrado) === valorNovo) valorNovo = null;
  }

  try {
    if (valorNovo !== null) {
      if (inscricao.statusPagamento === 'pago') {
        await inscricao.update({ valorOriginal: inscricao.valorOriginal ?? inscricao.valorCobrado, valorCobrado: valorNovo });
      } else {
        const evento = await Evento.findByPk(inscricao.eventoId, { include: { model: TipoEvento, as: 'tipoEvento' } });
        await trocarValor(inscricao, valorNovo, evento);
        if (valorNovo > 0 && !evento.tipoEvento?.treinamento) {
          emailService.enviarConfirmacaoInscricao({ evento, eventoAluno: inscricao });
        }
      }
    }

    await inscricao.update({
      nome,
      email,
      telefone,
      faixa,
      faixaAtual,
      tamanhoFaixa,
      dataNascimento,
      responsavel,
      numeroCarteirinha,
      validadeCarteirinha,
    });
    res.json(inscricao);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

// Cadastra o inscrito como aluno Morganti EXTERNO (de outra academia) — reaproveita um aluno já
// existente com o mesmo email + nome em vez de duplicar, e liga à academia escolhida (por padrão a do
// professor responsável do evento). Aluno do próprio dojo tem o cadastro completo em Alunos.
async function cadastrarComoAluno(req, res) {
  const { academiaId } = req.body;
  const inscricao = await EventoAluno.findByPk(req.params.id);

  if (!inscricao) {
    return res.status(404).json({ error: 'Inscrição não encontrada.' });
  }

  if (inscricao.alunoId) {
    return res.status(400).json({ error: 'Este inscrito já foi cadastrado como aluno no Sanryu.' });
  }

  try {
    const academia = academiaId ? await Academia.findByPk(academiaId) : null;
    if (academiaId && !academia) {
      return res.status(400).json({ error: 'Academia não encontrada.' });
    }

    // Email + nome: o email do aluno pode se repetir (irmãos usando o dos pais), então só o email
    // reaproveitaria o irmão errado.
    const nomeAluno = inscricao.nome || inscricao.email;
    // Aluno guarda o email em minúsculas (ver models/Aluno.js); a inscrição pode ter vindo com maiúsculas.
    let aluno = await Aluno.findOne({ where: { email: (inscricao.email || '').toLowerCase(), nome: nomeAluno } });

    if (!aluno) {
      const faixaNome = inscricao.faixaAtual || inscricao.faixa || null;
      const faixa = faixaNome ? await Faixa.findOne({ where: { nome: faixaNome } }) : null;

      aluno = await Aluno.create({
        nome: nomeAluno,
        email: inscricao.email,
        telefone: inscricao.telefone || null,
        dataNascimento: inscricao.dataNascimento || null,
        faixaId: faixa ? faixa.id : null,
        tamanhoFaixa: inscricao.tamanhoFaixa || null,
        vinculo: 'externo',
        academiaId: academia?.id || null,
      });
    } else if (academia && !aluno.academiaId && aluno.vinculo === 'externo') {
      await aluno.update({ academiaId: academia.id });
    }

    await inscricao.update({ alunoId: aluno.id });
    res.json({ inscricao, aluno, academia: academia ? { id: academia.id, nome: academia.nome } : null });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

// Cadastra um inscrito (que não veio do Gatame, ou seja, sem carteirinha já emitida por lá) como
// aluno novo no Gatame. Usa o instrutor responsável do evento como "professor" do cadastro — por
// isso exige que o evento tenha um instrutor com email definido antes de permitir a ação.
async function cadastrarNoGatame(req, res) {
  const inscricao = await EventoAluno.findByPk(req.params.id);

  if (!inscricao) {
    return res.status(404).json({ error: 'Inscrição não encontrada.' });
  }

  if (inscricao.origemDados === 'gatame') {
    return res.status(400).json({ error: 'Este inscrito já veio do Gatame — não precisa ser cadastrado.' });
  }

  if (inscricao.cadastradoNoGatame) {
    return res.status(400).json({ error: 'Este inscrito já foi cadastrado como aluno no Gatame.' });
  }

  const evento = await Evento.findByPk(inscricao.eventoId, { include: [{ model: Instrutor, as: 'instrutor' }] });

  if (!evento?.instrutor?.email) {
    return res.status(400).json({ error: 'Defina o instrutor responsável do evento (com email cadastrado) antes de cadastrar o aluno.' });
  }

  try {
    await gatameService.cadastrarAluno({
      emailProfessor: evento.instrutor.email,
      emailAluno: inscricao.email,
      nome: inscricao.nome,
      faixa: inscricao.faixaAtual || inscricao.faixa || 'Branca',
      tamanhoFaixa: inscricao.tamanhoFaixa,
      dataNascimento: inscricao.dataNascimento,
      numeroCarteirinha: inscricao.numeroCarteirinha,
      observacao: `Cadastrado via inscrição no evento "${evento.nome}".`,
    });

    await inscricao.update({ cadastradoNoGatame: true });
    res.json(inscricao);
  } catch (err) {
    if (err.interno) {
      logErro('Erro de configuração ao cadastrar aluno no Gatame:', err);
      return res.status(500).json({ error: 'Erro de configuração ao cadastrar aluno no Gatame.' });
    }

    // "aluno_duplicado" significa que o aluno já existe no Gatame — ou seja, o estado que a gente
    // queria já é verdade. Marca como cadastrado em vez de mostrar isso como uma falha.
    if (err.codigo === 'aluno_duplicado') {
      await inscricao.update({ cadastradoNoGatame: true });
      return res.json(inscricao);
    }

    if (err.status && err.status < 500) {
      return res.status(400).json({ error: err.message });
    }

    logErro('Erro ao cadastrar aluno no Gatame:', err);
    res.status(502).json({ error: 'Não foi possível cadastrar o aluno no Gatame agora. Tente novamente.' });
  }
}

// Reenvia o lembrete de pagamento pra todo mundo com statusPagamento "pendente" nesse evento. Se o
// QR code/Pix já passou das 24h de validade (o normal, já que ninguém manda lembrete minutos depois
// da inscrição), gera um novo pagamento antes de enviar — do contrário a pessoa receberia um QR
// morto. Aguarda todos os envios (diferente da confirmação na inscrição pública, que não espera) —
// aqui quem clicou é o admin, que quer saber quantos foram enviados de verdade.
// Confere no Mercado Pago, de uma vez, todas as inscrições do evento com Pix em aberto (pendente).
// Mesmas regras do "verificar pagamento" de uma inscrição: cancelado e pago por outro meio não mudam.
async function verificarPagamentosEvento(req, res) {
  const evento = await Evento.findByPk(req.params.id);
  if (!evento) return res.status(404).json({ error: 'Evento não encontrado.' });

  const abertas = await EventoAluno.findAll({ where: { eventoId: evento.id, statusPagamento: 'pendente' } });
  const resultado = { verificadas: 0, pagas: 0, expiradas: 0, semPixMercadoPago: 0, falhas: 0 };

  // Uma por vez: não estoura o limite de chamadas do Mercado Pago.
  for (const inscricao of abertas) {
    if (!inscricao.mpPaymentId || inscricao.pagamentoExterno) {
      resultado.semPixMercadoPago += 1;
      continue;
    }
    try {
      const { statusPagamento } = await mercadoPagoService.consultarPagamento(inscricao.mpPaymentId);
      resultado.verificadas += 1;
      if (statusPagamento !== inscricao.statusPagamento) {
        await inscricao.update({ statusPagamento });
        if (statusPagamento === 'pago') resultado.pagas += 1;
        if (statusPagamento === 'expirado') resultado.expiradas += 1;
      }
    } catch (err) {
      if (err.interno) {
        logErro('Erro de configuração ao consultar pagamentos no Mercado Pago:', err);
        return res.status(500).json({ error: 'Erro de configuração ao consultar o Mercado Pago.' });
      }
      logErro(`Erro ao verificar o pagamento da inscrição ${inscricao.id}:`, err);
      resultado.falhas += 1;
    }
  }

  res.json(resultado);
}

async function notificarPendentes(req, res) {
  const evento = await Evento.findByPk(req.params.id);

  if (!evento) {
    return res.status(404).json({ error: 'Evento não encontrado.' });
  }

  // "expirado" (pagamento rejeitado/cancelado no Mercado Pago) também precisa de lembrete — sem
  // isso, quem teve o Pix recusado ficava sem nenhum aviso pra tentar de novo.
  const pendentes = await EventoAluno.findAll({ where: { eventoId: evento.id, statusPagamento: ['pendente', 'expirado'] } });

  if (pendentes.length === 0) {
    return res.json({ enviados: 0 });
  }

  await Promise.all(
    pendentes.map(async (eventoAluno) => {
      // "expirado" sempre regenera (o pagamento anterior já morreu no Mercado Pago); "pendente" só
      // regenera se o QR atual passou das 24h de validade.
      const precisaPixNovo = Number(eventoAluno.valorCobrado) > 0 && (eventoAluno.statusPagamento === 'expirado' || qrExpirado(eventoAluno));

      if (precisaPixNovo) {
        const novoPagamento = await gerarPagamentoPix({ valor: eventoAluno.valorCobrado, evento, email: eventoAluno.email });
        await eventoAluno.update({ ...novoPagamento, statusPagamento: 'pendente' });
      }

      await emailService.enviarLembretePagamentoPendente({ evento, eventoAluno });
    })
  );

  res.json({ enviados: pendentes.length });
}

async function enviarCertificados(req, res) {
  try {
    res.json(await certificadoService.enviar(Number(req.params.id), { somenteNaoEnviados: req.body.somenteNaoEnviados !== false }));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

// QR Code que leva à página de inscrição do evento (pra imprimir e deixar na entrada).
async function qrCodeInscricao(req, res) {
  const evento = await Evento.findByPk(req.params.id);
  if (!evento) return res.status(404).json({ error: 'Evento não encontrado.' });

  // Endereço do site de onde o admin abriu a tela (sempre o certo, mesmo com SITE_URL vazio ou
  // desatualizado); sem ele, cai no SITE_URL. Só aceita "https://dominio" (ou http em localhost).
  const informado = String(req.query.base || '').replace(/\/+$/, '');
  const valido = /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(informado) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(informado);
  const base = valido ? informado : ((await configService.obterValor('SITE_URL')) || '').replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) {
    return res.status(400).json({ error: 'Endereço do site não configurado (SITE_URL em Configurações).' });
  }
  const link = `${base}/eventos/${evento.slug || evento.id}`;
  const qrcode = await QRCode.toDataURL(link, { width: 900, margin: 1, errorCorrectionLevel: 'M' });
  res.json({ link, qrcode, publicado: evento.publicado });
}

async function listarDescontos(req, res) {
  res.json(await eventoDescontoService.listar(req.params.id));
}

async function criarDesconto(req, res) {
  try {
    res.status(201).json(await eventoDescontoService.criar(Number(req.params.id), req.body));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

async function removerDesconto(req, res) {
  try {
    await eventoDescontoService.remover(req.params.id, req.params.descontoId);
    res.status(204).send();
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

async function marcarCarteirinhaDesconto(req, res) {
  try {
    res.json(await eventoDescontoService.marcarCarteirinha(req.params.id, req.params.descontoId, req.body.enviada !== false));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

module.exports = {
  enviarCertificados,
  qrCodeInscricao,
  listarDescontos,
  criarDesconto,
  removerDesconto,
  marcarCarteirinhaDesconto,
  listar,
  buscarPorId,
  criar,
  atualizar,
  remover,
  listarInscricoes,
  atualizarInscricao,
  verificarPagamento,
  cancelarPagamento,
  removerInscricao,
  registrarPagamentoExterno,
  cadastrarComoAluno,
  cadastrarNoGatame,
  notificarPendentes,
  verificarPagamentosEvento,
};
