import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  CButton,
  CModal,
  CModalHeader,
  CModalTitle,
  CModalBody,
  CModalFooter,
  CFormLabel,
  CFormInput,
  CFormSelect,
  CFormTextarea,
  CRow,
  CCol,
  CDropdown,
  CDropdownToggle,
  CDropdownMenu,
  CDropdownItem,
} from '@coreui/react';
import CIcon from '@coreui/icons-react';
import {
  cilCopy,
  cilCheckCircle,
  cilCloudDownload,
  cilPrint,
  cilList,
  cilDescription,
  cilSend,
  cilPeople,
  cilSchool,
  cilXCircle,
  cilPencil,
  cilQrCode,
  cilOptions,
  cilMoney,
  cilTrash,
} from '@coreui/icons';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext.jsx';
import AdminDataTable from '../../admin/components/AdminDataTable.jsx';
import { OPCOES_TAMANHO_FAIXA } from '../../utils/opcoesTamanhoFaixa.js';
import { formatarDataHora, formatarMoeda } from '../../utils/formato.js';
import { contaFederacao, mapaDeFaixas, normalizarTexto } from '../../utils/federacao.js';

const COLUNAS_EXPORTACAO = [
  'Nome',
  'Email',
  'Telefone',
  'Faixa',
  'Tamanho Faixa',
  'Nascimento',
  'Responsável',
  'Nº Carteirinha',
  'Validade Carteirinha',
  'Origem',
  'Apto',
  'Valor',
  'Pagamento',
  'Inscrito em',
];

// Taxa cobrada pelo Mercado Pago sobre pagamentos Pix recebidos por ele — só se aplica a
// inscrições pagas via Mercado Pago de verdade (mpPaymentId setado); o QR estático de /admin/bancos
// (fallback quando o MP não está configurado) não passa por essa taxa.
const TAXA_MERCADO_PAGO = 0.0099;

// Mesmo id do backend (valorInscricaoService.TIPO_EXAME_DE_FAIXA_ID): só no exame o valor vem da
// faixa, então só nele vale a conta da federação (utils/federacao.js).
const TIPO_EXAME_DE_FAIXA_ID = 1;

const STATUS_PAGAMENTO = { pendente: 'Pendente', pago: 'Pago', expirado: 'Expirado', cancelado: 'Cancelado' };

const faixaDaInscricao = (inscricao) => inscricao.faixa || inscricao.faixaAtual || '';

// Mesmas chaves do backend (eventoController.FORMAS_PAGAMENTO_EXTERNO).
const FORMAS_PAGAMENTO_EXTERNO = {
  dinheiro: 'Dinheiro',
  pix: 'Pix (outra conta)',
  cartao: 'Cartão / maquininha',
  transferencia: 'Transferência',
  outro: 'Outro',
};

// Datas de nascimento/validade de carteirinha são strings "YYYY-MM-DD" sem horário — evita
// `new Date(string)`, que interpreta como meia-noite UTC e "volta" um dia em fusos negativos (Brasil).
function formatarData(valor) {
  if (!valor) return '-';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(valor);
  if (!match) return valor;
  const [, ano, mes, dia] = match;
  return `${dia}/${mes}/${ano}`;
}

export default function EventoInscricoes() {
  const { id } = useParams();
  // Valores especiais mexem no que é cobrado: só o admin (a recepção vê as inscrições, mas não isso).
  const podeVerDescontos = useAuth().perfil === 'admin';
  const [enviandoCertificados, setEnviandoCertificados] = useState(false);
  const [evento, setEvento] = useState(null);
  const [inscricoes, setInscricoes] = useState([]);
  const [notificando, setNotificando] = useState(false);
  const [verificandoTodos, setVerificandoTodos] = useState(false);
  const [cadastrandoGatameId, setCadastrandoGatameId] = useState(null);
  const [academias, setAcademias] = useState([]);
  const [cadastrandoAlunoId, setCadastrandoAlunoId] = useState(null);
  const [cancelandoPagamentoId, setCancelandoPagamentoId] = useState(null);
  const [modalAcademia, setModalAcademia] = useState(null); // { inscricao, academiaId }
  const [modalEdicao, setModalEdicao] = useState(null); // { id, nome, email, ... } — campos editáveis
  const [salvandoEdicao, setSalvandoEdicao] = useState(false);
  const [modalPix, setModalPix] = useState(null); // inscrição cujo QR Pix está sendo visualizado
  const [modalPagamento, setModalPagamento] = useState(null); // { inscricao, forma, data, observacao }
  const [registrandoPagamento, setRegistrandoPagamento] = useState(false);
  const [faixas, setFaixas] = useState([]);
  const [filtroFaixa, setFiltroFaixa] = useState('');
  const [filtroPagamento, setFiltroPagamento] = useState('');
  const [busca, setBusca] = useState('');

  // Treinamento: sem fichas de exame.
  const ehTreinamento = !!evento?.tipoEvento?.treinamento;
  // Treinamento gratuito (sem valor no evento nem em nenhuma inscrição): esconde valores e pagamento.
  const semValores =
    ehTreinamento && !(evento?.tipoEvento?.cobravel && Number(evento?.valor) > 0) && !inscricoes.some((i) => Number(i.valorCobrado) > 0);

  // Federação (só exame de faixa, só admin): recebe o valor da faixa menos a comissão do dojo; a
  // carteirinha de quem não tinha é paga à parte. Ver utils/federacao.js e a tela Federação.
  const ehExameDeFaixa = evento?.tipoEventoId === TIPO_EXAME_DE_FAIXA_ID;
  const mostrarComissao = podeVerDescontos && ehExameDeFaixa && !semValores;
  const faixasPorNome = mapaDeFaixas(faixas);
  const contaDe = (inscricao) => contaFederacao(inscricao, faixasPorNome);

  // Filtros da lista (faixa, pagamento, nome/e-mail). Os totais acompanham o filtro.
  const ordemPorFaixa = {};
  faixas.forEach((faixa) => {
    ordemPorFaixa[normalizarTexto(faixa.nome)] = faixa.ordem;
  });
  const opcoesFaixa = [...new Set(inscricoes.map(faixaDaInscricao).filter(Boolean))].sort(
    (a, b) => (ordemPorFaixa[normalizarTexto(a)] ?? 999) - (ordemPorFaixa[normalizarTexto(b)] ?? 999) || a.localeCompare(b)
  );
  const termoBusca = normalizarTexto(busca);
  const filtradas = inscricoes.filter(
    (inscricao) =>
      (!filtroFaixa || faixaDaInscricao(inscricao) === filtroFaixa) &&
      (!filtroPagamento || inscricao.statusPagamento === filtroPagamento) &&
      (!termoBusca || normalizarTexto(`${inscricao.nome} ${inscricao.email}`).includes(termoBusca))
  );
  const filtrando = !!(filtroFaixa || filtroPagamento || termoBusca);

  // "expirado" (pagamento rejeitado/cancelado no Mercado Pago) também entra aqui — o backend gera
  // um Pix novo pra esses antes de notificar, já que o anterior morreu.
  const pendentes = inscricoes.filter(
    (inscricao) => inscricao.statusPagamento === 'pendente' || inscricao.statusPagamento === 'expirado'
  );
  const pagas = filtradas.filter((inscricao) => inscricao.statusPagamento === 'pago');
  const totalRecebido = pagas.reduce((soma, inscricao) => soma + Number(inscricao.valorCobrado || 0), 0);
  const totalTaxas = pagas
    .filter((inscricao) => inscricao.mpPaymentId && !inscricao.pagamentoExterno)
    .reduce((soma, inscricao) => soma + Number(inscricao.valorCobrado || 0) * TAXA_MERCADO_PAGO, 0);
  const totalLiquido = totalRecebido - totalTaxas;
  const contasPagas = pagas.map(contaDe);
  const totalComissao = contasPagas.reduce((soma, conta) => soma + (conta.federacao != null ? conta.comissao : 0), 0);
  const totalFederacao = contasPagas.reduce((soma, conta) => soma + (conta.federacao || 0), 0);
  const totalCarteirinhas = contasPagas.reduce((soma, conta) => soma + (conta.valorCarteirinha || 0), 0);
  const pagasSemConta = contasPagas.filter((conta) => conta.federacao == null).length;

  useEffect(() => {
    api.get(`/admin/eventos/${id}`).then((res) => setEvento(res.data));
    api.get(`/admin/eventos/${id}/inscricoes`).then((res) => setInscricoes(res.data));
    api.get('/admin/academias').then((res) => setAcademias(res.data.filter((academia) => academia.ativo)));
    api.get('/admin/faixas').then((res) => setFaixas(res.data));
  }, [id]);

  async function copiarPix(texto) {
    try {
      await navigator.clipboard.writeText(texto);
    } catch (err) {
      window.alert('Não foi possível copiar o código Pix.');
    }
  }

  async function verificarPagamento(inscricaoId) {
    try {
      const res = await api.post(`/admin/inscricoes/${inscricaoId}/verificar-pagamento`);
      setInscricoes((prev) => prev.map((inscricao) => (inscricao.id === inscricaoId ? res.data : inscricao)));
    } catch (err) {
      window.alert(err.response?.data?.error || 'Não foi possível verificar o pagamento agora.');
    }
  }

  // Só é chamado quando a inscrição ainda está "pendente" (o próprio Mercado Pago rejeita cancelar
  // um pagamento em qualquer outro estado) — o botão só aparece nesse caso, e o backend confere de
  // novo antes de chamar o Mercado Pago.
  async function cancelarPagamentoPix(inscricao) {
    if (!window.confirm(`Cancelar a cobrança Pix de ${inscricao.nome || inscricao.email}? Ela não poderá mais ser paga.`))
      return;

    setCancelandoPagamentoId(inscricao.id);
    try {
      const res = await api.post(`/admin/inscricoes/${inscricao.id}/cancelar-pagamento`);
      setInscricoes((prev) => prev.map((item) => (item.id === inscricao.id ? res.data : item)));
    } catch (err) {
      window.alert(err.response?.data?.error || 'Não foi possível cancelar o pagamento agora.');
    } finally {
      setCancelandoPagamentoId(null);
    }
  }

  // Exclusão: o backend cancela antes o Pix em aberto no Mercado Pago, se houver. Inscrição paga
  // pede confirmação reforçada, porque o valor recebido some da conta do evento.
  async function excluirInscricao(inscricao) {
    const quem = inscricao.nome || inscricao.email;
    const aviso =
      inscricao.statusPagamento === 'pago'
        ? `A inscrição de ${quem} está PAGA. Excluir mesmo assim? O valor deixa de contar no total do evento e o reembolso (se houver) é feito por fora.`
        : `Excluir a inscrição de ${quem}?${inscricao.mpPaymentId && inscricao.statusPagamento === 'pendente' ? ' O Pix em aberto será cancelado.' : ''}`;
    if (!window.confirm(aviso)) return;

    try {
      await api.delete(`/admin/inscricoes/${inscricao.id}`);
      setInscricoes((prev) => prev.filter((item) => item.id !== inscricao.id));
    } catch (err) {
      window.alert(err.response?.data?.error || 'Não foi possível excluir a inscrição agora.');
    }
  }

  // Pagamento recebido por outro sistema (dinheiro, maquininha, Pix em outra conta): o backend cancela
  // o Pix em aberto no Mercado Pago, se houver, e marca como pago.
  function abrirPagamentoExterno(inscricao) {
    setModalPagamento({ inscricao, forma: '', data: new Date().toLocaleDateString('en-CA'), observacao: '' });
  }

  async function salvarPagamentoExterno() {
    const { inscricao, forma, data, observacao } = modalPagamento;
    if (!forma) {
      window.alert('Informe a forma de pagamento.');
      return;
    }

    setRegistrandoPagamento(true);
    try {
      const res = await api.post(`/admin/inscricoes/${inscricao.id}/pagamento-externo`, { forma, data, observacao });
      setInscricoes((prev) => prev.map((item) => (item.id === inscricao.id ? res.data : item)));
      setModalPagamento(null);
    } catch (err) {
      window.alert(err.response?.data?.error || 'Não foi possível registrar o pagamento agora.');
    } finally {
      setRegistrandoPagamento(false);
    }
  }

  // Só os dados cadastrais são editáveis aqui (valor cobrado, status de pagamento e afins têm seus
  // próprios fluxos — verificar/cancelar pagamento — e não devem ser mexidos por uma edição livre).
  function abrirEdicao(inscricao) {
    setModalEdicao({
      id: inscricao.id,
      nome: inscricao.nome || '',
      email: inscricao.email || '',
      telefone: inscricao.telefone || '',
      faixa: inscricao.faixa || '',
      faixaAtual: inscricao.faixaAtual || '',
      tamanhoFaixa: inscricao.tamanhoFaixa || '',
      dataNascimento: inscricao.dataNascimento || '',
      responsavel: inscricao.responsavel || '',
      numeroCarteirinha: inscricao.numeroCarteirinha || '',
      validadeCarteirinha: inscricao.validadeCarteirinha || '',
      valorCobrado: inscricao.valorCobrado != null ? String(Number(inscricao.valorCobrado)) : '',
      valorAtual: inscricao.valorCobrado != null ? Number(inscricao.valorCobrado) : null,
      statusPagamento: inscricao.statusPagamento,
    });
  }

  function handleChangeEdicao(event) {
    const { name, value } = event.target;
    setModalEdicao((prev) => ({ ...prev, [name]: value }));
  }

  async function salvarEdicao() {
    setSalvandoEdicao(true);

    const { id: inscricaoId, valorAtual, statusPagamento, ...payload } = modalEdicao;
    const valorNovo = payload.valorCobrado === '' ? null : Number(String(payload.valorCobrado).replace(',', '.'));
    const mudouValor = valorNovo !== null && valorNovo !== valorAtual;
    if (mudouValor && statusPagamento !== 'pago') {
      const aviso = valorNovo > 0
        ? 'O Pix em aberto será cancelado e um novo, com o valor de ' + formatarMoeda(valorNovo) + ', será enviado por e-mail. Continuar?'
        : 'Com valor zero a inscrição fica isenta (marcada como paga) e o Pix em aberto é cancelado. Continuar?';
      if (!window.confirm(aviso)) return;
    }
    if (!mudouValor) delete payload.valorCobrado;

    try {
      const res = await api.put(`/admin/inscricoes/${inscricaoId}`, payload);
      setInscricoes((prev) => prev.map((item) => (item.id === inscricaoId ? res.data : item)));
      setModalEdicao(null);
    } catch (err) {
      window.alert(err.response?.data?.error || 'Não foi possível salvar as alterações.');
    } finally {
      setSalvandoEdicao(false);
    }
  }

  async function cadastrarNoGatame(inscricao) {
    if (!window.confirm(`Cadastrar ${inscricao.nome || inscricao.email} como aluno novo no Gatame?`)) return;

    setCadastrandoGatameId(inscricao.id);
    try {
      const res = await api.post(`/admin/inscricoes/${inscricao.id}/cadastrar-gatame`);
      setInscricoes((prev) => prev.map((item) => (item.id === inscricao.id ? res.data : item)));
    } catch (err) {
      window.alert(err.response?.data?.error || 'Não foi possível cadastrar o aluno no Gatame agora.');
    } finally {
      setCadastrandoGatameId(null);
    }
  }

  async function enviarCadastroAluno(inscricao, academiaId) {
    setCadastrandoAlunoId(inscricao.id);
    try {
      const res = await api.post(`/admin/inscricoes/${inscricao.id}/cadastrar-aluno`, { academiaId: academiaId || undefined });
      setInscricoes((prev) => prev.map((item) => (item.id === inscricao.id ? res.data.inscricao : item)));
    } catch (err) {
      window.alert(err.response?.data?.error || 'Não foi possível cadastrar o aluno no Sanryu agora.');
    } finally {
      setCadastrandoAlunoId(null);
    }
  }

  // Inscrito vira aluno Morganti externo ligado a uma academia — já sugere a do professor do evento.
  function cadastrarComoAluno(inscricao) {
    const doProfessor = evento?.instrutorId ? academias.find((academia) => academia.instrutorId === evento.instrutorId) : null;
    setModalAcademia({ inscricao, academiaId: doProfessor ? String(doProfessor.id) : '' });
  }

  function confirmarCadastroComAcademia() {
    const { inscricao, academiaId } = modalAcademia;
    setModalAcademia(null);
    enviarCadastroAluno(inscricao, academiaId || undefined);
  }

  // Treinamento: manda o certificado por e-mail a quem tem inscrição paga (gratuita conta). Primeiro
  // só quem ainda não recebeu; quem já recebeu só ganha reenvio se o admin pedir.
  async function handleEnviarCertificados() {
    const naoEnviados = inscricoes.filter((inscricao) => inscricao.statusPagamento === 'pago' && !inscricao.certificadoEnviadoEm).length;
    const reenviar = naoEnviados === 0;
    const pergunta = reenviar
      ? 'Todos os inscritos pagos já receberam o certificado. Reenviar para todos?'
      : `Enviar o certificado por e-mail para ${naoEnviados} inscrito(s) que ainda não receberam?`;
    if (!window.confirm(pergunta)) return;

    setEnviandoCertificados(true);
    try {
      const res = await api.post(`/admin/eventos/${id}/certificados`, { somenteNaoEnviados: !reenviar });
      const partes = [`${res.data.enviados} certificado(s) enviado(s).`];
      if (res.data.falhas.length) partes.push(`Falhou para: ${res.data.falhas.join(', ')}.`);
      if (res.data.semPagamento) partes.push(`${res.data.semPagamento} inscrição(ões) sem pagamento não receberam.`);
      window.alert(partes.join('\n'));
      const atualizadas = await api.get(`/admin/eventos/${id}/inscricoes`);
      setInscricoes(atualizadas.data);
    } catch (err) {
      window.alert(err.response?.data?.error || 'Não foi possível enviar os certificados agora.');
    } finally {
      setEnviandoCertificados(false);
    }
  }

  // Confere no Mercado Pago todas as inscrições com Pix em aberto e recarrega a lista.
  async function handleVerificarTodos() {
    setVerificandoTodos(true);
    try {
      const res = await api.post(`/admin/eventos/${id}/verificar-pagamentos`);
      const r = res.data;
      const partes = [`${r.verificadas} pagamento(s) verificado(s) no Mercado Pago.`];
      partes.push(r.pagas ? `${r.pagas} confirmado(s) como pago(s).` : 'Nenhum pagamento novo.');
      if (r.expiradas) partes.push(`${r.expiradas} expirado(s)/recusado(s).`);
      if (r.semPixMercadoPago) partes.push(`${r.semPixMercadoPago} pendente(s) sem Pix do Mercado Pago (conferir à mão).`);
      if (r.falhas) partes.push(`${r.falhas} não puderam ser consultados agora.`);
      window.alert(partes.join('\n'));
      const atualizadas = await api.get(`/admin/eventos/${id}/inscricoes`);
      setInscricoes(atualizadas.data);
    } catch (err) {
      window.alert(err.response?.data?.error || 'Não foi possível verificar os pagamentos agora.');
    } finally {
      setVerificandoTodos(false);
    }
  }

  async function handleNotificarPendentes() {
    if (pendentes.length === 0) return;
    if (!window.confirm(`Enviar lembrete de pagamento pendente para ${pendentes.length} inscrito(s)?`)) return;

    setNotificando(true);
    try {
      const res = await api.post(`/admin/eventos/${id}/notificar-pendentes`);
      window.alert(`${res.data.enviados} lembrete(s) enviado(s).`);
    } catch (err) {
      window.alert(err.response?.data?.error || 'Não foi possível enviar os lembretes agora.');
    } finally {
      setNotificando(false);
    }
  }

  function exportarCSV() {
    const linhas = inscricoes.map((inscricao) => [
      inscricao.nome || '',
      inscricao.email || '',
      inscricao.telefone || '',
      inscricao.faixa || '',
      inscricao.tamanhoFaixa || '',
      formatarData(inscricao.dataNascimento),
      inscricao.responsavel || '',
      inscricao.numeroCarteirinha || '',
      formatarData(inscricao.validadeCarteirinha),
      inscricao.origemDados || '',
      inscricao.apto ? 'Sim' : 'Não',
      inscricao.valorCobrado != null ? Number(inscricao.valorCobrado).toFixed(2).replace('.', ',') : '',
      inscricao.statusPagamento || '',
      formatarDataHora(inscricao.createdAt),
    ]);

    const escapar = (valor) => `"${String(valor).replace(/"/g, '""')}"`;
    // Separador ; e BOM de UTF-8: é o que o Excel em pt-BR espera pra abrir direto com
    // acentuação certa (o padrão americano usa , como separador, que conflita com decimal).
    const csv = [COLUNAS_EXPORTACAO, ...linhas].map((linha) => linha.map(escapar).join(';')).join('\r\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const nomeArquivo = `inscricoes-${(evento?.nome || id).toString().replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.csv`;

    const link = document.createElement('a');
    link.href = url;
    link.download = nomeArquivo;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <Link to="/admin/eventos" className="text-body-secondary text-decoration-none d-inline-block mb-2">
        &larr; Voltar
      </Link>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-1">
        <h1 className="h3 mb-0">Inscrições{evento ? ` — ${evento.nome}` : ''}</h1>
        <div className="d-flex flex-wrap gap-2">
          {!ehTreinamento && (
          <CButton
            as={Link}
            to={`/admin/eventos/${id}/relatorio-exame`}
            color="secondary"
            variant="outline"
            disabled={inscricoes.length === 0}
            title="Fichas de exame"
          >
            <CIcon icon={cilPrint} />
          </CButton>
          )}
          <CButton
            as={Link}
            to={`/admin/eventos/${id}/lista-inscritos`}
            color="secondary"
            variant="outline"
            disabled={inscricoes.length === 0}
            title="Lista de inscritos"
          >
            <CIcon icon={cilList} />
          </CButton>
          {evento?.tipoEvento?.treinamento && podeVerDescontos && (
            <CButton color="success" onClick={handleEnviarCertificados} disabled={enviandoCertificados || inscricoes.length === 0} title="Enviar o certificado por e-mail">
              {enviandoCertificados ? 'Enviando...' : 'Enviar certificados'}
            </CButton>
          )}
          {mostrarComissao && (
            <CButton as={Link} to={`/admin/eventos/${id}/federacao`} color="secondary" variant="outline" title="Conferência por faixa e carteirinhas para a federação">
              Federação
            </CButton>
          )}
          {podeVerDescontos && (
            <CButton as={Link} to={`/admin/eventos/${id}/descontos`} color="secondary" variant="outline" title="Valores especiais (desconto por pessoa)">
              Valores especiais
            </CButton>
          )}
          <CButton
            as={Link}
            to={`/admin/eventos/${id}/autorizacoes`}
            color="secondary"
            variant="outline"
            title="Autorizações do responsável"
          >
            <CIcon icon={cilDescription} />
          </CButton>
          <CButton color="primary" onClick={exportarCSV} disabled={inscricoes.length === 0} title="Exportar CSV">
            <CIcon icon={cilCloudDownload} />
          </CButton>
          {!semValores && (
            <CButton
              color="secondary"
              variant="outline"
              onClick={handleVerificarTodos}
              disabled={verificandoTodos || !inscricoes.some((i) => i.statusPagamento === 'pendente')}
              title="Verificar no Mercado Pago todos os pagamentos em aberto"
            >
              <CIcon icon={cilCheckCircle} className="me-1" />
              {verificandoTodos ? 'Verificando...' : 'Verificar pagamentos'}
            </CButton>
          )}
          <CButton
            color="secondary"
            variant="outline"
            onClick={handleNotificarPendentes}
            disabled={pendentes.length === 0 || notificando}
            title={notificando ? 'Enviando...' : `Notificar pendentes (${pendentes.length})`}
          >
            <CIcon icon={cilSend} />
          </CButton>
        </div>
      </div>
      {!semValores && (
      <p className="text-body-secondary mb-3">
        Total recebido: <strong>{formatarMoeda(totalRecebido)}</strong>
        <span className="mx-2">·</span>
        Taxa do Mercado Pago (0,99%): <strong className="text-danger">- {formatarMoeda(totalTaxas)}</strong>
        <span className="mx-2">·</span>
        Total líquido: <strong>{formatarMoeda(totalLiquido)}</strong>
        {mostrarComissao && (
          <>
            <br />
            Comissão do dojo: <strong>{formatarMoeda(totalComissao)}</strong>
            <span className="mx-2">·</span>
            Federação (exames): <strong>{formatarMoeda(totalFederacao)}</strong>
            <span className="mx-2">·</span>
            Carteirinhas: <strong>{formatarMoeda(totalCarteirinhas)}</strong>
            {pagasSemConta > 0 && (
              <span className="text-warning ms-2">
                ({pagasSemConta} inscrição(ões) paga(s) com faixa sem valor/comissão cadastrados — fora da conta)
              </span>
            )}
          </>
        )}
        {filtrando && <span className="ms-2 fst-italic">(só as inscrições do filtro)</span>}
      </p>
      )}

      <CRow className="g-2 mb-3">
        <CCol sm={4} md={3}>
          <CFormSelect value={filtroFaixa} onChange={(event) => setFiltroFaixa(event.target.value)} aria-label="Filtrar por faixa">
            <option value="">Todas as faixas</option>
            {opcoesFaixa.map((faixa) => (
              <option key={faixa} value={faixa}>
                {faixa}
              </option>
            ))}
          </CFormSelect>
        </CCol>
        {!semValores && (
          <CCol sm={4} md={3}>
            <CFormSelect value={filtroPagamento} onChange={(event) => setFiltroPagamento(event.target.value)} aria-label="Filtrar por pagamento">
              <option value="">Todos os pagamentos</option>
              {Object.entries(STATUS_PAGAMENTO).map(([valor, label]) => (
                <option key={valor} value={valor}>
                  {label}
                </option>
              ))}
            </CFormSelect>
          </CCol>
        )}
        <CCol sm={4} md={4}>
          <CFormInput placeholder="Buscar por nome ou e-mail" value={busca} onChange={(event) => setBusca(event.target.value)} />
        </CCol>
        {filtrando && (
          <CCol xs="auto" className="d-flex align-items-center">
            <span className="text-body-secondary small me-2">
              {filtradas.length} de {inscricoes.length}
            </span>
            <CButton
              color="link"
              size="sm"
              onClick={() => {
                setFiltroFaixa('');
                setFiltroPagamento('');
                setBusca('');
              }}
            >
              Limpar filtros
            </CButton>
          </CCol>
        )}
      </CRow>

      <AdminDataTable
        rows={filtradas}
        emptyMessage="Nenhuma inscrição registrada."
        tableClassName="text-nowrap"
        tableStyle={{ width: 'max-content', minWidth: '100%' }}
        pageSize={25}
        pageSizeOptions={[25, 50, 100]}
        columns={[
          { key: 'nome', label: 'Nome', sortable: true, render: (i) => i.nome || '-' },
          { key: 'email', label: 'Email', sortable: true },
          { key: 'telefone', label: 'Telefone', render: (i) => i.telefone || '-' },
          { key: 'faixa', label: 'Faixa', sortable: true, render: (i) => i.faixa || '-' },
          { key: 'tamanhoFaixa', label: 'Tamanho Faixa', render: (i) => i.tamanhoFaixa || '-' },
          {
            key: 'dataNascimento',
            label: 'Nascimento',
            sortable: true,
            render: (i) => formatarData(i.dataNascimento),
          },
          { key: 'responsavel', label: 'Responsável', render: (i) => i.responsavel || '-' },
          { key: 'numeroCarteirinha', label: 'Nº Carteirinha', render: (i) => i.numeroCarteirinha || '-' },
          {
            key: 'validadeCarteirinha',
            label: 'Validade Carteirinha',
            sortable: true,
            render: (i) => (
              <>
                {formatarData(i.validadeCarteirinha)}
                {i.carteirinhaValida === false && <div className="text-danger small">Aluno sem carteirinha válida</div>}
              </>
            ),
          },
          { key: 'origemDados', label: 'Origem', sortable: true, render: (i) => i.origemDados || '-' },
          { key: 'apto', label: 'Apto', sortable: true, sortValue: (i) => (i.apto ? 1 : 0), render: (i) => (i.apto ? 'Sim' : 'Não') },
          ...(semValores ? [] : [{
            key: 'valorCobrado',
            label: 'Valor',
            align: 'end',
            sortable: true,
            sortValue: (i) => (i.valorCobrado != null ? Number(i.valorCobrado) : null),
            render: (i) =>
              i.valorCobrado == null ? (
                '-'
              ) : (
                <>
                  {i.valorOriginal != null && (
                    <s className="text-body-secondary small me-1" title="Valor pela regra normal">
                      R$ {Number(i.valorOriginal).toFixed(2)}
                    </s>
                  )}
                  R$ {Number(i.valorCobrado).toFixed(2)}
                  {i.eventoDescontoId && <div className="small text-info">valor especial</div>}
                  {i.statusPagamento === 'pago' && i.mpPaymentId && !i.pagamentoExterno && (
                    <div className="small text-body-secondary" title="Taxa de 0,99% do Mercado Pago">
                      taxa MP - {formatarMoeda(Number(i.valorCobrado) * TAXA_MERCADO_PAGO)}
                    </div>
                  )}
                </>
              ),
          }]),
          ...(mostrarComissao
            ? [
                {
                  key: 'federacao',
                  label: 'Federação',
                  align: 'end',
                  sortable: true,
                  sortValue: (i) => contaDe(i).federacao,
                  render: (i) => {
                    const conta = contaDe(i);
                    if (conta.federacao == null) {
                      return <span className="text-body-secondary" title="Faixa sem valor ou comissão cadastrados">-</span>;
                    }
                    return (
                      <span title={`Valor da faixa ${formatarMoeda(conta.valorFaixa)} - comissão ${formatarMoeda(conta.comissao)}`}>
                        {formatarMoeda(conta.federacao)}
                        <div className="small text-body-secondary">comissão {formatarMoeda(conta.comissao)}</div>
                      </span>
                    );
                  },
                },
                {
                  key: 'carteirinhaFederacao',
                  label: 'Carteirinha',
                  align: 'end',
                  sortable: true,
                  sortValue: (i) => contaDe(i).valorCarteirinha,
                  render: (i) => {
                    const conta = contaDe(i);
                    if (conta.soEmissao) return <span className="small text-info">só emissão</span>;
                    return conta.valorCarteirinha != null ? formatarMoeda(conta.valorCarteirinha) : '-';
                  },
                },
              ]
            : []),
          ...(semValores ? [] : [{
            key: 'statusPagamento',
            label: 'Pagamento',
            sortable: true,
            render: (i) => (
              <>
                {i.statusPagamento}
                {i.pagamentoExterno && (
                  <div className="small text-info" title={i.pagamentoExternoObs || undefined}>
                    {FORMAS_PAGAMENTO_EXTERNO[i.pagamentoExterno] || i.pagamentoExterno} em {formatarData(i.pagamentoExternoEm)}
                  </div>
                )}
              </>
            ),
          }]),
          ...(evento?.tipoEvento?.treinamento
            ? [
                { key: 'professor', label: 'Sensei', sortable: true, render: (i) => i.professor || '-' },
                {
                  key: 'certificadoEnviadoEm',
                  label: 'Certificado',
                  sortable: true,
                  render: (i) =>
                    i.certificadoEnviadoEm ? (
                      <a href={`/certificados/${i.tokenCertificado}`} target="_blank" rel="noopener noreferrer" title="Abrir o certificado">
                        Enviado {new Date(i.certificadoEnviadoEm).toLocaleDateString('pt-BR')}
                      </a>
                    ) : (
                      '-'
                    ),
                },
              ]
            : []),
          ...(semValores ? [] : [{
            key: 'qrcodePix',
            label: 'QR Pix',
            render: (i) =>
              i.qrcodePix ? (
                <CButton color="secondary" variant="outline" size="sm" onClick={() => setModalPix(i)}>
                  <CIcon icon={cilQrCode} className="me-1" />
                  Ver Pix
                </CButton>
              ) : (
                '-'
              ),
          }]),
          {
            key: 'createdAt',
            label: 'Inscrito em',
            sortable: true,
            sortValue: (i) => (i.createdAt ? new Date(i.createdAt).getTime() : null),
            render: (i) => formatarDataHora(i.createdAt),
          },
          {
            key: 'acoes',
            label: 'Ações',
            render: (inscricao) => {
              const podeVerificar = inscricao.mpPaymentId && inscricao.statusPagamento !== 'cancelado' && !inscricao.pagamentoExterno;
              const podeCancelar = inscricao.mpPaymentId && inscricao.statusPagamento === 'pendente';
              const podeRegistrarPagamento = podeVerDescontos && inscricao.statusPagamento !== 'pago';
              const podeCadastrarAluno = !inscricao.alunoId;
              const podeCadastrarGatame = inscricao.origemDados !== 'gatame' && !inscricao.cadastradoNoGatame;
              const podeExcluir = podeVerDescontos;
              const temAcoesExtras =
                podeVerificar || podeCancelar || podeRegistrarPagamento || podeCadastrarAluno || podeCadastrarGatame || podeExcluir;

              return (
                <div className="d-flex flex-column gap-1 align-items-start">
                  <div className="d-flex gap-1">
                    <CButton color="secondary" variant="outline" size="sm" onClick={() => abrirEdicao(inscricao)} title="Editar">
                      <CIcon icon={cilPencil} />
                    </CButton>
                    {temAcoesExtras && (
                      <CDropdown portal alignment="end">
                        <CDropdownToggle color="secondary" variant="outline" size="sm" caret={false} title="Mais ações">
                          <CIcon icon={cilOptions} />
                        </CDropdownToggle>
                        <CDropdownMenu>
                          {podeVerificar && (
                            <CDropdownItem role="button" onClick={() => verificarPagamento(inscricao.id)}>
                              <CIcon icon={cilCheckCircle} className="me-2" />
                              Verificar pagamento
                            </CDropdownItem>
                          )}
                          {podeRegistrarPagamento && (
                            <CDropdownItem role="button" onClick={() => abrirPagamentoExterno(inscricao)}>
                              <CIcon icon={cilMoney} className="me-2" />
                              Registrar pagamento (outro sistema)
                            </CDropdownItem>
                          )}
                          {podeCancelar && (
                            <CDropdownItem
                              role="button"
                              className="text-danger"
                              disabled={cancelandoPagamentoId === inscricao.id}
                              onClick={() => cancelarPagamentoPix(inscricao)}
                            >
                              <CIcon icon={cilXCircle} className="me-2" />
                              {cancelandoPagamentoId === inscricao.id ? 'Cancelando...' : 'Cancelar Pix'}
                            </CDropdownItem>
                          )}
                          {podeCadastrarAluno && (
                            <CDropdownItem
                              role="button"
                              disabled={cadastrandoAlunoId === inscricao.id}
                              onClick={() => cadastrarComoAluno(inscricao)}
                            >
                              <CIcon icon={cilSchool} className="me-2" />
                              {cadastrandoAlunoId === inscricao.id ? 'Cadastrando...' : 'Cadastrar como Aluno'}
                            </CDropdownItem>
                          )}
                          {podeCadastrarGatame && (
                            <CDropdownItem
                              role="button"
                              disabled={cadastrandoGatameId === inscricao.id}
                              onClick={() => cadastrarNoGatame(inscricao)}
                            >
                              <CIcon icon={cilPeople} className="me-2" />
                              {cadastrandoGatameId === inscricao.id ? 'Cadastrando...' : 'Cadastrar no Gatame'}
                            </CDropdownItem>
                          )}
                          {podeExcluir && (
                            <CDropdownItem role="button" className="text-danger" onClick={() => excluirInscricao(inscricao)}>
                              <CIcon icon={cilTrash} className="me-2" />
                              Excluir inscrição
                            </CDropdownItem>
                          )}
                        </CDropdownMenu>
                      </CDropdown>
                    )}
                  </div>
                  <div className="d-flex flex-column gap-1">
                    {inscricao.alunoId && <span className="badge bg-success-subtle text-success-emphasis">Aluno cadastrado</span>}
                    {inscricao.cadastradoNoGatame && (
                      <span className="badge bg-success-subtle text-success-emphasis">Cadastrado no Gatame</span>
                    )}
                  </div>
                </div>
              );
            },
          },
        ]}
      />

      <CModal visible={!!modalAcademia} onClose={() => setModalAcademia(null)}>
        <CModalHeader>
          <CModalTitle>Cadastrar como aluno Morganti</CModalTitle>
        </CModalHeader>
        {modalAcademia && (
          <CModalBody>
            <p>
              <strong>{modalAcademia.inscricao.nome || modalAcademia.inscricao.email}</strong> vai para os Alunos Morganti (externos). De qual
              academia ele é?
            </p>
            <CFormLabel>Academia</CFormLabel>
            <CFormSelect
              value={modalAcademia.academiaId}
              onChange={(event) => setModalAcademia((prev) => ({ ...prev, academiaId: event.target.value }))}
            >
              <option value="">Não sei / sem academia</option>
              {academias.map((academia) => (
                <option key={academia.id} value={academia.id}>
                  {academia.nome}
                  {academia.instrutor ? ` — ${academia.instrutor.nome}` : ''}
                </option>
              ))}
            </CFormSelect>
            <small className="text-body-secondary">Aluno do próprio dojo tem o cadastro completo em Alunos.</small>
          </CModalBody>
        )}
        <CModalFooter>
          <CButton color="secondary" variant="outline" onClick={() => setModalAcademia(null)}>
            Cancelar
          </CButton>
          <CButton color="primary" onClick={confirmarCadastroComAcademia}>
            Cadastrar
          </CButton>
        </CModalFooter>
      </CModal>

      <CModal visible={!!modalEdicao} onClose={() => setModalEdicao(null)} size="lg">
        <CModalHeader>
          <CModalTitle>Editar inscrição</CModalTitle>
        </CModalHeader>
        {modalEdicao && (
          <CModalBody>
            <CRow className="g-3">
              <CCol md={4}>
                <CFormLabel>Nome</CFormLabel>
                <CFormInput name="nome" value={modalEdicao.nome} onChange={handleChangeEdicao} />
              </CCol>
              <CCol md={4}>
                <CFormLabel>Email</CFormLabel>
                <CFormInput type="email" name="email" value={modalEdicao.email} onChange={handleChangeEdicao} />
              </CCol>
              <CCol md={4}>
                <CFormLabel>Telefone</CFormLabel>
                <CFormInput name="telefone" value={modalEdicao.telefone} onChange={handleChangeEdicao} />
              </CCol>
              <CCol md={4}>
                <CFormLabel>Nascimento</CFormLabel>
                <CFormInput type="date" name="dataNascimento" value={modalEdicao.dataNascimento} onChange={handleChangeEdicao} />
              </CCol>
              <CCol md={4}>
                <CFormLabel>Responsável</CFormLabel>
                <CFormInput name="responsavel" value={modalEdicao.responsavel} onChange={handleChangeEdicao} />
              </CCol>
              <CCol md={4}>
                <CFormLabel>Tamanho da faixa</CFormLabel>
                <CFormSelect name="tamanhoFaixa" value={modalEdicao.tamanhoFaixa} onChange={handleChangeEdicao}>
                  <option value="">Selecione</option>
                  {OPCOES_TAMANHO_FAIXA.map((opcao) => (
                    <option key={opcao.valor} value={opcao.valor}>
                      {opcao.label}
                    </option>
                  ))}
                </CFormSelect>
              </CCol>
              <CCol md={4}>
                <CFormLabel>Faixa (exame)</CFormLabel>
                <CFormInput name="faixa" value={modalEdicao.faixa} onChange={handleChangeEdicao} />
              </CCol>
              <CCol md={4}>
                <CFormLabel>Faixa atual</CFormLabel>
                <CFormInput name="faixaAtual" value={modalEdicao.faixaAtual} onChange={handleChangeEdicao} />
              </CCol>
              <CCol md={4}>
                <CFormLabel>Nº Carteirinha</CFormLabel>
                <CFormInput name="numeroCarteirinha" value={modalEdicao.numeroCarteirinha} onChange={handleChangeEdicao} />
              </CCol>
              <CCol md={4}>
                <CFormLabel>Valor (R$)</CFormLabel>
                <CFormInput type="number" min="0" step="0.01" name="valorCobrado" value={modalEdicao.valorCobrado} onChange={handleChangeEdicao} />
                {modalEdicao.statusPagamento === 'pago' && <small className="text-body-secondary">Já pago: só corrige o valor registrado.</small>}
              </CCol>
              <CCol md={4}>
                <CFormLabel>Validade da carteirinha</CFormLabel>
                <CFormInput
                  type="date"
                  name="validadeCarteirinha"
                  value={modalEdicao.validadeCarteirinha}
                  onChange={handleChangeEdicao}
                />
              </CCol>
            </CRow>
            <p className="text-body-secondary small mt-3 mb-0">
              Status de pagamento e cadastro no Gatame/Sanryu não são editáveis aqui — use as ações da tabela.
            </p>
          </CModalBody>
        )}
        <CModalFooter>
          <CButton color="secondary" variant="outline" onClick={() => setModalEdicao(null)}>
            Cancelar
          </CButton>
          <CButton color="primary" disabled={salvandoEdicao} onClick={salvarEdicao}>
            {salvandoEdicao ? 'Salvando...' : 'Salvar alterações'}
          </CButton>
        </CModalFooter>
      </CModal>

      <CModal visible={!!modalPagamento} onClose={() => setModalPagamento(null)}>
        <CModalHeader>
          <CModalTitle>Registrar pagamento</CModalTitle>
        </CModalHeader>
        {modalPagamento && (
          <CModalBody>
            <p>
              <strong>{modalPagamento.inscricao.nome || modalPagamento.inscricao.email}</strong>
              {modalPagamento.inscricao.valorCobrado != null && <> — {formatarMoeda(Number(modalPagamento.inscricao.valorCobrado))}</>}
            </p>
            <CRow className="g-3">
              <CCol md={6}>
                <CFormLabel>Forma de pagamento</CFormLabel>
                <CFormSelect
                  value={modalPagamento.forma}
                  onChange={(event) => setModalPagamento((prev) => ({ ...prev, forma: event.target.value }))}
                >
                  <option value="">Selecione</option>
                  {Object.entries(FORMAS_PAGAMENTO_EXTERNO).map(([valor, label]) => (
                    <option key={valor} value={valor}>
                      {label}
                    </option>
                  ))}
                </CFormSelect>
              </CCol>
              <CCol md={6}>
                <CFormLabel>Data do pagamento</CFormLabel>
                <CFormInput
                  type="date"
                  value={modalPagamento.data}
                  onChange={(event) => setModalPagamento((prev) => ({ ...prev, data: event.target.value }))}
                />
              </CCol>
              <CCol xs={12}>
                <CFormLabel>Observação</CFormLabel>
                <CFormTextarea
                  rows={2}
                  maxLength={255}
                  placeholder="Ex.: pago na recepção, comprovante no WhatsApp"
                  value={modalPagamento.observacao}
                  onChange={(event) => setModalPagamento((prev) => ({ ...prev, observacao: event.target.value }))}
                />
              </CCol>
            </CRow>
            {modalPagamento.inscricao.mpPaymentId && modalPagamento.inscricao.statusPagamento === 'pendente' && (
              <p className="text-body-secondary small mt-3 mb-0">O Pix em aberto no Mercado Pago será cancelado, para não ser pago duas vezes.</p>
            )}
          </CModalBody>
        )}
        <CModalFooter>
          <CButton color="secondary" variant="outline" onClick={() => setModalPagamento(null)}>
            Cancelar
          </CButton>
          <CButton color="success" disabled={registrandoPagamento} onClick={salvarPagamentoExterno}>
            {registrandoPagamento ? 'Registrando...' : 'Marcar como pago'}
          </CButton>
        </CModalFooter>
      </CModal>

      <CModal visible={!!modalPix} onClose={() => setModalPix(null)}>
        <CModalHeader>
          <CModalTitle>QR Pix</CModalTitle>
        </CModalHeader>
        {modalPix && (
          <CModalBody className="text-center">
            <p className="text-body-secondary small mb-3">{modalPix.nome || modalPix.email}</p>
            <img src={modalPix.qrcodePix} alt="QR Pix" style={{ width: 220, height: 220 }} />
            {modalPix.pixCopiaCola && (
              <CButton
                color="secondary"
                variant="outline"
                className="d-block mx-auto mt-3"
                onClick={() => copiarPix(modalPix.pixCopiaCola)}
              >
                <CIcon icon={cilCopy} className="me-1" />
                Copiar código Pix
              </CButton>
            )}
          </CModalBody>
        )}
        <CModalFooter>
          <CButton color="secondary" variant="outline" onClick={() => setModalPix(null)}>
            Fechar
          </CButton>
        </CModalFooter>
      </CModal>
    </div>
  );
}
