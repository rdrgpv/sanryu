const { Op } = require('sequelize');
const { Evento, TipoEvento, EventoAluno } = require('../models');
const gatameService = require('../services/gatameService');
const emailService = require('../services/emailService');
const { calcularValorInscricao, TIPO_EXAME_DE_FAIXA_ID } = require('../services/valorInscricaoService');
const { qrExpirado, gerarPagamentoPix, renovarPixSeVencido, SEM_PIX } = require('../services/pagamentoInscricaoService');
const eventoDescontoService = require('../services/eventoDescontoService');
const certificadoService = require('../services/certificadoService');
const { logErro } = require('../utils/logger');

// Rotas públicas aceitam tanto o id numérico quanto o slug amigável no mesmo parâmetro.
function whereIdOuSlug(param) {
  const comoNumero = Number(param);
  const filtros = [{ slug: param }];

  if (Number.isInteger(comoNumero) && String(comoNumero) === String(param)) {
    filtros.push({ id: comoNumero });
  }

  return { [Op.or]: filtros };
}

function mapCandidato(raw) {
  return {
    nome: raw.nome,
    faixa: raw.faixa || null,
    dataNascimento: raw.data_nascimento || null,
    numeroCarteirinha: raw.numero_carteirinha || null,
    validadeCarteirinha: raw.validade_carteirinha || null,
    tamanhoFaixa: raw.tamanho_faixa || null,
    origem: raw.origem,
    email: raw.email || null,
    // O nome exato do campo do professor na API do Gatame não é documentado: aceita as variações.
    professor: raw.professor || raw.nome_professor || raw.professor_nome || null,
  };
}

// Só a origem "gatame" traz dados cadastrais confiáveis (nome/nascimento) e faixa. Nos demais
// casos, a pessoa precisa confirmar/completar esses dados manualmente na inscrição.
function precisaDadosExtras(candidato) {
  return candidato.origem !== 'gatame' || !candidato.faixa;
}

// Tamanho da faixa: quando vem do Gatame, confia no dado da integração e nunca pede de novo. Só
// pede manualmente pra quem não veio de lá (a integração ainda não cobre esses casos).
function precisaTamanhoFaixa(candidato) {
  return candidato.origem !== 'gatame';
}

// Extrai ano/mês/dia direto da string (formato YYYY-MM-DD, usado tanto pela API do Gatame quanto
// pelo input type="date") em vez de usar `new Date(string)`, que interpreta a data como meia-noite
// UTC e pode "voltar" um dia em fusos negativos como o do Brasil.
function calcularIdade(dataNascimento) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dataNascimento || '');

  if (!match) {
    return null;
  }

  const [, anoStr, mesStr, diaStr] = match;
  const ano = Number(anoStr);
  const mes = Number(mesStr);
  const dia = Number(diaStr);

  const hoje = new Date();
  let idade = hoje.getFullYear() - ano;
  const aindaNaoFezAniversario = hoje.getMonth() + 1 < mes || (hoje.getMonth() + 1 === mes && hoje.getDate() < dia);

  if (aindaNaoFezAniversario) {
    idade -= 1;
  }

  return idade;
}

function tratarErroConsulta(err, res) {
  if (err.interno) {
    logErro('Erro de configuração ao consultar dados de carteirinha:', err);
    return res.status(500).json({ error: 'Erro interno ao consultar dados de carteirinha. Tente novamente mais tarde.' });
  }

  logErro('Erro ao consultar dados de carteirinha:', err);
  return res.status(502).json({ error: 'Não foi possível consultar seus dados no momento. Tente novamente em instantes.' });
}

async function listarPublicados(req, res) {
  const eventos = await Evento.findAll({
    where: { publicado: true },
    attributes: ['id', 'slug', 'nome', 'descricao', 'local', 'linkMapa', 'data', 'banner'],
    include: { model: TipoEvento, as: 'tipoEvento', attributes: ['nome', 'treinamento'] },
    order: [['data', 'ASC']],
  });

  res.json(eventos);
}

async function buscarPublico(req, res) {
  const evento = await Evento.findOne({
    where: { ...whereIdOuSlug(req.params.id), publicado: true },
    attributes: ['id', 'slug', 'nome', 'descricao', 'local', 'linkMapa', 'data', 'banner', 'valor', 'cargaHoraria'],
    include: { model: TipoEvento, as: 'tipoEvento', attributes: ['id', 'nome', 'treinamento', 'cobravel'] },
  });

  if (!evento) {
    return res.status(404).json({ error: 'Evento não encontrado.' });
  }

  res.json(evento);
}

// Imagem da prévia do link do evento (og:image). Serve a cópia reduzida; evento antigo, salvo antes
// dela existir, cai no banner original.
async function imagemCompartilhamento(req, res) {
  const evento = await Evento.findOne({
    where: { ...whereIdOuSlug(req.params.id), publicado: true },
    attributes: ['banner', 'bannerCompartilhamento'],
  });
  const dataUrl = evento?.bannerCompartilhamento || evento?.banner;
  const partes = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/s.exec(dataUrl || '');

  if (!partes) {
    return res.status(404).json({ error: 'Evento sem banner.' });
  }

  res.set('Content-Type', partes[1]);
  res.set('Cache-Control', 'public, max-age=3600');
  res.send(Buffer.from(partes[2], 'base64'));
}

async function consultarCarteirinha(req, res) {
  const evento = await Evento.findOne({ where: { ...whereIdOuSlug(req.params.id), publicado: true } });

  if (!evento) {
    return res.status(404).json({ error: 'Evento não encontrado.' });
  }

  const { email } = req.body;

  if (!email) {
    return res.status(400).json({ error: 'Email é obrigatório.' });
  }

  try {
    const resultado = await gatameService.consultarAluno(email);

    if (!resultado.apto) {
      return res.json({ apto: false });
    }

    res.json({ apto: true, candidatos: resultado.candidatos.map(mapCandidato) });
  } catch (err) {
    tratarErroConsulta(err, res);
  }
}

// Pessoa do Gatame com o mesmo nome (sem acento/maiúscula), pra gravar os dados oficiais dela.
// Gatame fora do ar não impede a inscrição do treinamento: segue com o que a pessoa digitou.
async function cadastroNoGatame(email, nome) {
  try {
    const resultado = await gatameService.consultarAluno(email);
    if (!resultado.apto) return null;
    const alvo = eventoDescontoService.normalizar(nome);
    const raw = resultado.candidatos.find((candidato) => eventoDescontoService.normalizar(candidato.nome) === alvo);
    return raw ? mapCandidato(raw) : null;
  } catch (err) {
    logErro('Gatame indisponível na inscrição de treinamento (segue com os dados digitados):', err);
    return null;
  }
}

// Treinamento: a tela consulta o Gatame pelo e-mail e já traz nome, faixa e professor; quem não tem
// cadastro lá (ou não tem algum desses dados) preenche. Não depende de carteirinha.
// Valor = o do evento (ou gratuito); valor especial por pessoa (EventoDesconto) também vale aqui.
async function inscreverTreinamento(req, res, evento) {
  const email = String(req.body.email || '').trim().toLowerCase();
  let nome = String(req.body.nome || '').trim().replace(/\s+/g, ' ');
  const telefone = String(req.body.telefone || '').trim() || null;
  const dataNascimento = String(req.body.dataNascimento || '').trim();
  const responsavel = String(req.body.responsavel || '').trim();
  let faixa = String(req.body.faixa || '').trim();
  let professor = String(req.body.professor || '').trim().replace(/\s+/g, ' ');

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Informe um e-mail válido.' });
  if (nome.length < 3) return res.status(400).json({ error: 'Informe o nome completo (é o que vai no certificado).' });

  // Já inscrito (abriu a página de novo): devolve a inscrição, sem cobrar os outros campos.
  const jaInscritas = await EventoAluno.findAll({ where: { eventoId: evento.id, email } });
  const existente = jaInscritas.find((inscricao) => eventoDescontoService.normalizar(inscricao.nome) === eventoDescontoService.normalizar(nome));
  if (existente) {
    const renovado = await renovarPixSeVencido(existente, evento);
    return res.status(200).json({ ...existente.toJSON(), jaInscrito: true, qrCodeRenovado: renovado || undefined });
  }

  // Do Gatame valem os dados oficiais (nome como está lá, faixa, professor); o que faltar lá vem do
  // que a pessoa digitou.
  const gatame = await cadastroNoGatame(email, nome);
  if (gatame?.nome) nome = gatame.nome;
  if (gatame?.faixa) faixa = gatame.faixa;
  if (gatame?.professor) professor = gatame.professor;
  if (!faixa) return res.status(400).json({ error: 'Informe a sua faixa.' });
  if (professor.length < 3) return res.status(400).json({ error: 'Informe o nome do seu sensei.' });
  const idade = calcularIdade(dataNascimento);
  if (idade === null || idade < 0 || idade > 120) return res.status(400).json({ error: 'Informe a data de nascimento.' });
  if (idade < 18 && !responsavel) return res.status(400).json({ error: 'Para menores de idade, informe o nome do responsável.', menorDeIdade: true });

  try {
    // Valor do próprio evento (tipo cobrável); nunca a regra de faixa/carteirinha do exame.
    const valorDoEvento = evento.tipoEvento.cobravel && evento.valor != null ? Number(evento.valor) : null;
    const desconto = await eventoDescontoService.encontrar(evento.id, email, nome);
    const valorOriginal = desconto ? valorDoEvento : null;
    const valor = desconto ? Number(desconto.valor) : valorDoEvento;
    const temValor = valor != null && Number(valor) > 0;
    const pagamento = temValor ? await gerarPagamentoPix({ valor, evento, email }) : SEM_PIX;

    const eventoAluno = await EventoAluno.create({
      eventoId: evento.id,
      email,
      nome,
      telefone,
      dataNascimento,
      responsavel: idade < 18 ? responsavel : null,
      faixaAtual: faixa,
      professor,
      numeroCarteirinha: gatame?.numeroCarteirinha || null,
      validadeCarteirinha: gatame?.validadeCarteirinha || null,
      origemDados: gatame ? gatame.origem : 'treinamento',
      apto: true,
      valorCobrado: temValor ? valor : null,
      valorOriginal,
      eventoDescontoId: desconto?.id || null,
      statusPagamento: temValor ? 'pendente' : 'pago',
      ...pagamento,
    });
    if (desconto) await desconto.update({ eventoAlunoId: eventoAluno.id });

    // Treinamento não manda e-mail de "inscrição confirmada": o único e-mail é o certificado no final.
    return res.status(201).json(eventoAluno.toJSON());
  } catch (err) {
    logErro('Erro ao processar inscrição de treinamento:', err);
    return res.status(500).json({ error: 'Não foi possível concluir sua inscrição. Tente novamente em instantes.' });
  }
}

async function certificadoPublico(req, res) {
  const certificado = await certificadoService.buscarPorToken(req.params.token);
  if (!certificado) return res.status(404).json({ error: 'Certificado não encontrado.' });
  res.json(certificado);
}

async function inscrever(req, res) {
  const evento = await Evento.findOne({
    where: { ...whereIdOuSlug(req.params.id), publicado: true },
    include: { model: TipoEvento, as: 'tipoEvento' },
  });

  if (!evento) {
    return res.status(404).json({ error: 'Evento não encontrado.' });
  }

  const { email, indice, faixaEscolhida, dadosExtras, tamanhoFaixa, gerarNovoQrCode, numeroCarteirinha, nome } = req.body;

  if (!email) {
    return res.status(400).json({ error: 'Email é obrigatório.' });
  }

  // O mesmo email pode ter mais de um cadastro no Gatame (ex.: irmãos usando o email de um dos pais)
  // — sem um desempate além do email, a pessoa errada era encontrada como "já inscrita". Prefere
  // numeroCarteirinha (estável e único por pessoa); sem ele, cai pro nome.
  function identificadorPessoa({ numeroCarteirinha, nome }) {
    if (numeroCarteirinha) return { numeroCarteirinha };
    if (nome) return { nome };
    return {};
  }

  if (gerarNovoQrCode) {
    const existente = await EventoAluno.findOne({
      where: { eventoId: evento.id, email, ...identificadorPessoa({ numeroCarteirinha, nome }) },
    });

    if (!existente) {
      return res.status(404).json({ error: 'Inscrição não encontrada.' });
    }

    if (existente.statusPagamento === 'pago') {
      return res.status(400).json({ error: 'Esta inscrição já está paga; não há QR code para gerar.', jaInscrito: true });
    }

    if (!qrExpirado(existente)) {
      return res.status(400).json({
        error: 'O QR code atual ainda está dentro do prazo de validade de 24 horas.',
        jaInscrito: true,
      });
    }

    const novoPagamento = await gerarPagamentoPix({ valor: existente.valorCobrado, evento, email });
    await existente.update({ ...novoPagamento, statusPagamento: 'pendente' });

    if (!evento.tipoEvento.treinamento) emailService.enviarConfirmacaoInscricao({ evento, eventoAluno: existente });

    return res.status(200).json({ ...existente.toJSON(), jaInscrito: true, qrCodeRenovado: true });
  }

  if (evento.tipoEvento.treinamento) {
    return inscreverTreinamento(req, res, evento);
  }

  let resultado;

  try {
    resultado = await gatameService.consultarAluno(email);
  } catch (err) {
    return tratarErroConsulta(err, res);
  }

  if (!resultado.apto) {
    return res.status(404).json({
      apto: false,
      error: 'Não localizamos seus dados de carteirinha. Verifique o e-mail informado ou verifique seu cadastro no Morganti University.',
    });
  }

  const idx = Number.isInteger(indice) ? indice : 0;
  const candidatoRaw = resultado.candidatos[idx];

  if (!candidatoRaw) {
    return res.status(400).json({ error: 'Seleção de cadastro inválida.' });
  }

  const candidato = mapCandidato(candidatoRaw);

  if (precisaDadosExtras(candidato)) {
    const nome = (dadosExtras?.nome || '').trim();
    const telefone = (dadosExtras?.telefone || '').trim();
    const dataNascimento = (dadosExtras?.dataNascimento || '').trim();

    if (!nome || !dataNascimento) {
      return res.status(400).json({
        error: 'Informe nome e data de nascimento para continuar.',
        precisaDadosExtras: true,
      });
    }

    const idade = calcularIdade(dataNascimento);

    if (idade === null) {
      return res.status(400).json({ error: 'Data de nascimento inválida.', precisaDadosExtras: true });
    }

    const menorDeIdade = idade < 18;
    const responsavel = (dadosExtras?.responsavel || '').trim();

    if (menorDeIdade && !responsavel) {
      return res.status(400).json({
        error: 'Para menores de idade, informe o nome do responsável.',
        precisaDadosExtras: true,
        menorDeIdade: true,
      });
    }

    candidato.nome = nome;
    candidato.dataNascimento = dataNascimento;
    candidato.telefone = telefone || null;
    candidato.responsavel = menorDeIdade ? responsavel : null;
  }

  const existente = await EventoAluno.findOne({
    where: { eventoId: evento.id, email, ...identificadorPessoa(candidato) },
  });

  // Um registro existente sem valor calculado (statusPagamento "pendente" e valorCobrado nulo) nunca chegou a
  // ser resolvido — ex.: a faixa ainda não estava cadastrada. Nesse caso, permite recalcular em vez de travar
  // a pessoa nesse estado para sempre.
  const pendenteSemValor = existente && existente.valorCobrado == null && existente.statusPagamento === 'pendente';

  if (existente && !pendenteSemValor) {
    // Voltou com o Pix vencido: já recebe um novo (e o e-mail com ele), sem precisar pedir.
    const renovado = await renovarPixSeVencido(existente, evento);
    if (renovado) emailService.enviarConfirmacaoInscricao({ evento, eventoAluno: existente });
    return res.status(200).json({ ...existente.toJSON(), jaInscrito: true, qrCodeRenovado: renovado || undefined });
  }

  // Tamanho da faixa física (ex.: A1): quando vem do Gatame, usa o valor da integração direto e
  // nunca pede de novo. Só pede manualmente (e valida) pra quem não veio de lá.
  const ehExameDeFaixa = evento.tipoEvento.id === TIPO_EXAME_DE_FAIXA_ID;
  let tamanhoFaixaFinal = candidato.tamanhoFaixa || null;

  if (ehExameDeFaixa && precisaTamanhoFaixa(candidato)) {
    const tamanhoFaixaTratado = (tamanhoFaixa || '').trim().slice(0, 2).toUpperCase();

    if (!tamanhoFaixaTratado) {
      return res.status(400).json({ error: 'Informe o tamanho da faixa.', precisaTamanhoFaixa: true });
    }

    tamanhoFaixaFinal = tamanhoFaixaTratado;
  }

  // A partir daqui não há mais validação de entrada (só cálculo/gravação/pagamento) — sem esse
  // try/catch, qualquer exceção aqui (ex.: Mercado Pago/Pix, banco de dados) derrubava a promise
  // da rota sem nunca responder, e o front ficava esperando até dar timeout com uma mensagem genérica.
  try {
    const resultadoValor = await calcularValorInscricao({
      evento,
      tipoEvento: evento.tipoEvento,
      candidato,
      faixaEscolhida,
    });

    if (resultadoValor.erroValidacao) {
      return res.status(400).json({ error: resultadoValor.erroValidacao, opcoesFaixa: resultadoValor.opcoesFaixa });
    }

    // Valor especial cadastrado pelo admin pra essa pessoa (ex.: carteirinha paga e não efetivada):
    // substitui o valor da regra, que fica guardado em valorOriginal pra mostrar a diferença.
    const desconto = await eventoDescontoService.encontrar(evento.id, email, candidato.nome, existente?.id);
    let valorOriginal = null;
    if (desconto) {
      valorOriginal = resultadoValor.valor ?? null;
      resultadoValor.valor = Number(desconto.valor);
      resultadoValor.statusPagamento = Number(desconto.valor) > 0 ? 'pendente' : 'pago';
      resultadoValor.aviso = undefined;
    }

    const pagamento =
      resultadoValor.valor && Number(resultadoValor.valor) > 0 ? await gerarPagamentoPix({ valor: resultadoValor.valor, evento, email }) : SEM_PIX;

    const dadosInscricao = {
      eventoId: evento.id,
      email,
      nome: candidato.nome,
      faixa: resultadoValor.faixaUsada || candidato.faixa,
      faixaAtual: resultadoValor.faixaAtual || candidato.faixa,
      dataNascimento: candidato.dataNascimento,
      telefone: candidato.telefone || null,
      responsavel: candidato.responsavel || null,
      numeroCarteirinha: candidato.numeroCarteirinha,
      validadeCarteirinha: candidato.validadeCarteirinha,
      tamanhoFaixa: tamanhoFaixaFinal,
      carteirinhaValida: resultadoValor.carteirinhaValida ?? null,
      origemDados: candidato.origem,
      apto: true,
      valorCobrado: resultadoValor.valor,
      valorOriginal,
      eventoDescontoId: desconto?.id || null,
      statusPagamento: resultadoValor.statusPagamento,
      ...pagamento,
    };

    const eventoAluno = pendenteSemValor ? await existente.update(dadosInscricao) : await EventoAluno.create(dadosInscricao);
    if (desconto) await desconto.update({ eventoAlunoId: eventoAluno.id });

    // Não aguarda nem deixa falha de e-mail atrasar/derrubar a resposta — a inscrição já está concluída.
    emailService.enviarConfirmacaoInscricao({ evento, eventoAluno });

    res.status(pendenteSemValor ? 200 : 201).json({ ...eventoAluno.toJSON(), aviso: resultadoValor.aviso });
  } catch (err) {
    logErro('Erro ao processar inscrição:', err);
    res.status(500).json({ error: 'Não foi possível concluir sua inscrição. Tente novamente em instantes.' });
  }
}

module.exports = { listarPublicados, buscarPublico, imagemCompartilhamento, consultarCarteirinha, inscrever, certificadoPublico };
