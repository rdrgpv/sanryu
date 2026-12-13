import { useEffect, useState } from 'react';
import { CModal, CModalHeader, CModalTitle, CModalBody, CModalFooter, CButton, CRow, CCol, CFormLabel, CFormInput, CFormSelect } from '@coreui/react';
import CIcon from '@coreui/icons-react';
import { cilTrash, cilCopy } from '@coreui/icons';
import api from '../../services/api';
import { formatarMoeda } from '../../utils/formato.js';
import { linkWhatsapp } from '../../utils/whatsappCompras.js';

// Mesmas chaves do backend (pedidoPagamentoService.FORMAS).
const FORMAS = { dinheiro: 'Dinheiro', pix: 'Pix', cartao: 'Cartão', transferencia: 'Transferência', outro: 'Outro' };

const hoje = () => new Date().toLocaleDateString('en-CA');

function formatarData(valor) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(valor || '');
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '-';
}

// Pagamentos de um pedido de venda: sinal/parcelas/quitação registrados aqui (cada um entra como
// recebido no financeiro; o saldo fica em Contas a receber) e Pix do saldo para mandar ao cliente.
export default function PagamentosPedidoModal({ pedido, onClose, onAlterado }) {
  const [resumo, setResumo] = useState(null);
  const [form, setForm] = useState({ valor: '', forma: '', data: hoje(), observacao: '' });
  const [salvando, setSalvando] = useState(false);
  const [pix, setPix] = useState(null);
  const [gerandoPix, setGerandoPix] = useState(false);
  const [erro, setErro] = useState(null);
  const [copiado, setCopiado] = useState(null);

  useEffect(() => {
    if (!pedido) return;
    setResumo(null);
    setPix(null);
    setErro(null);
    api
      .get(`/admin/pedidos/${pedido.id}/pagamentos`)
      .then((res) => {
        setResumo(res.data);
        setForm({ valor: res.data.saldo > 0 ? String(res.data.saldo) : '', forma: '', data: hoje(), observacao: '' });
      })
      .catch((err) => setErro(err.response?.data?.error || 'Não foi possível carregar os pagamentos.'));
  }, [pedido]);

  function atualizar(dados) {
    setResumo(dados);
    setForm({ valor: dados.saldo > 0 ? String(dados.saldo) : '', forma: '', data: hoje(), observacao: '' });
    setPix(null);
    onAlterado?.();
  }

  async function registrar() {
    setErro(null);
    if (!form.forma) {
      setErro('Escolha a forma de pagamento.');
      return;
    }
    setSalvando(true);
    try {
      const res = await api.post(`/admin/pedidos/${pedido.id}/pagamentos`, form);
      atualizar(res.data);
    } catch (err) {
      setErro(err.response?.data?.error || 'Não foi possível registrar o pagamento.');
    } finally {
      setSalvando(false);
    }
  }

  async function remover(pagamento) {
    if (!window.confirm(`Remover o pagamento de ${formatarMoeda(pagamento.valor)} de ${formatarData(pagamento.dataPagamento)}?`)) return;
    try {
      const res = await api.delete(`/admin/pedidos/${pedido.id}/pagamentos/${pagamento.id}`);
      atualizar(res.data);
    } catch (err) {
      setErro(err.response?.data?.error || 'Não foi possível remover o pagamento.');
    }
  }

  async function gerarPix() {
    setErro(null);
    setGerandoPix(true);
    try {
      const res = await api.post(`/admin/pedidos/${pedido.id}/pix`);
      setPix({ ...res.data, link: res.data.link || `${window.location.origin}${res.data.caminho}` });
    } catch (err) {
      setErro(err.response?.data?.error || 'Não foi possível gerar o Pix.');
    } finally {
      setGerandoPix(false);
    }
  }

  async function copiar(texto, qual) {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(qual);
      setTimeout(() => setCopiado(null), 2000);
    } catch (err) {
      window.prompt('Copie:', texto);
    }
  }

  const textoWhatsapp = pix
    ? [
        `Olá${pedido?.nomeCliente ? `, ${pedido.nomeCliente.split(' ')[0]}` : ''}!`,
        `Segue o Pix do pedido #${pedido.id} no San·Ryu Dojo — ${resumo?.pago > 0 ? 'saldo' : 'valor'}: ${formatarMoeda(pix.valor)}.`,
        `Pague pelo link: ${pix.link}`,
      ].join('\n')
    : '';

  return (
    <CModal visible={!!pedido} onClose={onClose} size="lg">
      <CModalHeader>
        <CModalTitle>Pagamentos — pedido #{pedido?.id}</CModalTitle>
      </CModalHeader>
      <CModalBody>
        {!resumo ? (
          <p className="text-body-secondary mb-0">{erro || 'Carregando...'}</p>
        ) : (
          <>
            <div className="d-flex flex-wrap gap-4 mb-3">
              <div>
                <div className="small text-body-secondary">Total</div>
                <strong>{formatarMoeda(resumo.total)}</strong>
              </div>
              <div>
                <div className="small text-body-secondary">Pago</div>
                <strong className="text-success">{formatarMoeda(resumo.pago)}</strong>
              </div>
              <div>
                <div className="small text-body-secondary">Saldo</div>
                <strong className={resumo.saldo > 0 ? 'text-warning-emphasis' : 'text-success'}>{formatarMoeda(resumo.saldo)}</strong>
              </div>
            </div>

            <table className="table table-sm mb-3">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Forma</th>
                  <th>Observação</th>
                  <th className="text-end">Valor</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {resumo.pagamentos.length === 0 && !resumo.pagoNoFinanceiro && (
                  <tr>
                    <td colSpan={5} className="text-body-secondary">
                      Nenhum pagamento ainda.
                    </td>
                  </tr>
                )}
                {resumo.pagamentos.map((pagamento) => (
                  <tr key={pagamento.id}>
                    <td>{formatarData(pagamento.dataPagamento)}</td>
                    <td>{FORMAS[pagamento.formaPagamento] || pagamento.formaPagamento}</td>
                    <td>{pagamento.observacao || '-'}</td>
                    <td className="text-end">{formatarMoeda(pagamento.valor)}</td>
                    <td className="text-end">
                      <CButton color="danger" variant="ghost" size="sm" title="Remover pagamento" onClick={() => remover(pagamento)}>
                        <CIcon icon={cilTrash} />
                      </CButton>
                    </td>
                  </tr>
                ))}
                {resumo.pagoNoFinanceiro && (
                  <tr>
                    <td>{formatarData(resumo.pagoNoFinanceiro.data)}</td>
                    <td>{FORMAS[resumo.pagoNoFinanceiro.forma] || resumo.pagoNoFinanceiro.forma || '-'}</td>
                    <td className="text-body-secondary">Baixa dada no Financeiro</td>
                    <td className="text-end">{formatarMoeda(resumo.pagoNoFinanceiro.valor)}</td>
                    <td />
                  </tr>
                )}
              </tbody>
            </table>

            {resumo.saldo > 0 && pedido?.situacao !== 'E' && (
              <>
                <h3 className="h6">Registrar pagamento (sinal, parcela ou quitação)</h3>
                <CRow className="g-2 align-items-end">
                  <CCol sm={3}>
                    <CFormLabel className="small mb-1">Valor</CFormLabel>
                    <CFormInput type="number" step="0.01" min="0" value={form.valor} onChange={(e) => setForm((f) => ({ ...f, valor: e.target.value }))} />
                  </CCol>
                  <CCol sm={3}>
                    <CFormLabel className="small mb-1">Forma</CFormLabel>
                    <CFormSelect value={form.forma} onChange={(e) => setForm((f) => ({ ...f, forma: e.target.value }))}>
                      <option value="">Selecione</option>
                      {Object.entries(FORMAS).map(([valor, label]) => (
                        <option key={valor} value={valor}>
                          {label}
                        </option>
                      ))}
                    </CFormSelect>
                  </CCol>
                  <CCol sm={3}>
                    <CFormLabel className="small mb-1">Data</CFormLabel>
                    <CFormInput type="date" value={form.data} onChange={(e) => setForm((f) => ({ ...f, data: e.target.value }))} />
                  </CCol>
                  <CCol sm={3}>
                    <CButton color="success" className="w-100" disabled={salvando} onClick={registrar}>
                      {salvando ? 'Salvando...' : 'Registrar'}
                    </CButton>
                  </CCol>
                  <CCol xs={12}>
                    <CFormInput
                      placeholder="Observação (ex.: sinal de 50%)"
                      maxLength={255}
                      value={form.observacao}
                      onChange={(e) => setForm((f) => ({ ...f, observacao: e.target.value }))}
                    />
                  </CCol>
                </CRow>

                <hr className="my-3" />
                <div className="d-flex justify-content-between align-items-center">
                  <h3 className="h6 mb-0">Pix do saldo para o cliente</h3>
                  <CButton color="primary" variant="outline" size="sm" disabled={gerandoPix} onClick={gerarPix}>
                    {gerandoPix ? 'Gerando...' : pix ? 'Gerar de novo' : `Gerar Pix de ${formatarMoeda(resumo.saldo)}`}
                  </CButton>
                </div>
                {pix && (
                  <div className="d-flex flex-wrap gap-3 mt-3 align-items-start">
                    {pix.qrcodePix && <img src={pix.qrcodePix} alt="QR Pix" style={{ width: 160, height: 160 }} />}
                    <div className="d-flex flex-column gap-2" style={{ minWidth: 220 }}>
                      <div className="small text-body-secondary">
                        Válido até {new Date(pix.expiraEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}.{' '}
                        {pix.baixaAutomatica ? 'Quando o cliente pagar, entra sozinho aqui.' : 'Pix sem Mercado Pago: registre o pagamento quando cair.'}
                      </div>
                      {pedido?.telefoneCliente && (
                        <CButton color="success" size="sm" href={linkWhatsapp(pedido.telefoneCliente, textoWhatsapp)} target="_blank" rel="noopener noreferrer">
                          Enviar pelo WhatsApp
                        </CButton>
                      )}
                      <CButton color="secondary" variant="outline" size="sm" onClick={() => copiar(pix.link, 'link')}>
                        <CIcon icon={cilCopy} className="me-1" />
                        {copiado === 'link' ? 'Link copiado!' : 'Copiar link de pagamento'}
                      </CButton>
                      {pix.pixCopiaCola && (
                        <CButton color="secondary" variant="outline" size="sm" onClick={() => copiar(pix.pixCopiaCola, 'pix')}>
                          <CIcon icon={cilCopy} className="me-1" />
                          {copiado === 'pix' ? 'Código copiado!' : 'Copiar Pix copia e cola'}
                        </CButton>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}

            {erro && <div className="alert alert-danger mt-3 mb-0">{erro}</div>}
          </>
        )}
      </CModalBody>
      <CModalFooter>
        <CButton color="secondary" variant="outline" onClick={onClose}>
          Fechar
        </CButton>
      </CModalFooter>
    </CModal>
  );
}
