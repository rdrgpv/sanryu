import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CTable,
  CTableHead,
  CTableRow,
  CTableHeaderCell,
  CTableBody,
  CTableDataCell,
  CButton,
  CBadge,
  CModal,
  CModalHeader,
  CModalTitle,
  CModalBody,
  CModalFooter,
} from '@coreui/react';
import CIcon from '@coreui/icons-react';
import { cilTask, cilTruck, cilCheckCircle, cilReload, cilMoney } from '@coreui/icons';
import api from '../../services/api';
import AdminToolbar from '../../admin/components/AdminToolbar.jsx';
import AdminDataTable from '../../admin/components/AdminDataTable.jsx';
import ItensDoPedido from '../../admin/components/ItensDoPedido.jsx';
import PagamentosPedidoModal from '../../admin/components/PagamentosPedidoModal.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { formatarMoeda, formatarDataHora } from '../../utils/formato.js';

const CANAIS = {
  admin: { label: 'Encomenda', cor: 'secondary' },
  balcao: { label: 'Balcão', cor: 'info' },
  loja: { label: 'Loja online', cor: 'primary' },
};

const SITUACOES = {
  P: { label: 'Pendente', cor: 'secondary' },
  C: { label: 'Compra solicitada', cor: 'info' },
  F: { label: 'Entregue', cor: 'success' },
  E: { label: 'Cancelado', cor: 'danger' },
};

function rotuloVariacao(v) {
  if (!v) return '-';
  return [v.produto?.descricao, v.cor?.descricao, v.tamanho?.descricao].filter(Boolean).join(' — ');
}

export default function Pedidos() {
  const { perfil } = useAuth();
  const navigate = useNavigate();
  const [pedidos, setPedidos] = useState([]);
  const [selecionadoId, setSelecionadoId] = useState(null);
  const [detalhe, setDetalhe] = useState(null);
  const [carregandoDetalhe, setCarregandoDetalhe] = useState(false);
  const [pagamentosDe, setPagamentosDe] = useState(null); // pedido com o modal de pagamentos aberto

  async function carregarPedidos() {
    const res = await api.get('/admin/pedidos');
    setPedidos(res.data);
  }

  useEffect(() => {
    carregarPedidos();
  }, []);

  const selecionado = pedidos.find((p) => p.id === selecionadoId) || null;

  function selecionarLinha(id) {
    setSelecionadoId((atual) => (atual === id ? null : id));
  }

  async function handleExcluir() {
    if (!selecionadoId) return;
    if (!window.confirm('Tem certeza que deseja excluir este pedido?')) return;
    try {
      await api.delete(`/admin/pedidos/${selecionadoId}`);
      setSelecionadoId(null);
      carregarPedidos();
    } catch (err) {
      window.alert(err.response?.data?.error || 'Não foi possível excluir o pedido.');
    }
  }

  async function handleEntregar() {
    if (!selecionado) return;
    const saldo = Number(selecionado.recebimento?.saldo || 0);
    const aviso =
      saldo > 0
        ? `ATENÇÃO: este pedido ainda tem ${formatarMoeda(saldo)} em aberto. Entregue só se o cliente pagou (registre em Pagamentos). Confirmar entrega?`
        : 'Confirmar entrega deste pedido? Isso vai baixar o estoque.';
    if (!window.confirm(aviso)) return;
    try {
      await api.post(`/admin/pedidos/${selecionado.id}/entregar`);
      carregarPedidos();
    } catch (err) {
      window.alert(err.response?.data?.error || 'Não foi possível entregar o pedido.');
    }
  }

  async function abrirDetalhe() {
    if (!selecionadoId) return;
    setCarregandoDetalhe(true);
    try {
      const res = await api.get(`/admin/pedidos/${selecionadoId}`);
      setDetalhe(res.data);
    } catch (err) {
      window.alert(err.response?.data?.error || 'Não foi possível carregar os detalhes do pedido.');
    } finally {
      setCarregandoDetalhe(false);
    }
  }

  return (
    <div>
      <h1 className="h3 mb-3">Pedidos</h1>

      {/* Recepção só faz a retirada (detalhe + entregar); cadastrar/editar encomenda e compra é do admin. */}
      {perfil !== 'admin' ? (
        <div className="d-flex gap-2 mb-3">
          <CButton color="secondary" variant="outline" onClick={carregarPedidos} title="Atualizar">
            <CIcon icon={cilReload} />
          </CButton>
          <CButton color="secondary" variant="outline" disabled={!selecionadoId} onClick={abrirDetalhe} title="Detalhe">
            <CIcon icon={cilTask} />
          </CButton>
          <CButton color="primary" disabled={!selecionado || !['P', 'C'].includes(selecionado.situacao)} onClick={handleEntregar}>
            <CIcon icon={cilCheckCircle} className="me-1" />
            Entregar
          </CButton>
        </div>
      ) : (
      <AdminToolbar
        podeEditar={!!selecionadoId}
        podeExcluir={selecionado?.situacao === 'P'}
        onNovo={() => navigate('/admin/pedidos/novo')}
        onEditar={() => navigate(`/admin/pedidos/${selecionadoId}/editar`)}
        onExcluir={handleExcluir}
        onAtualizar={carregarPedidos}
        extra={
          <>
            <CButton color="secondary" variant="outline" disabled={!selecionadoId} onClick={abrirDetalhe} title="Detalhe">
              <CIcon icon={cilTask} />
            </CButton>
            <CButton color="secondary" variant="outline" disabled={!selecionado} onClick={() => setPagamentosDe(selecionado)} title="Pagamentos (sinal, parcelas, Pix)">
              <CIcon icon={cilMoney} />
            </CButton>
            <CButton
              color="secondary"
              variant="outline"
              disabled={selecionado?.situacao !== 'P'}
              onClick={() => navigate(`/admin/pedidos/${selecionadoId}/gerar-pedido-compra`)}
              title="Gerar pedido de compra"
            >
              <CIcon icon={cilTruck} />
            </CButton>
            <CButton
              color="secondary"
              variant="outline"
              disabled={!selecionado || !['P', 'C'].includes(selecionado.situacao)}
              onClick={handleEntregar}
              title="Entregar"
            >
              <CIcon icon={cilCheckCircle} />
            </CButton>
          </>
        }
      />
      )}

      <AdminDataTable
        rows={pedidos}
        selectedId={selecionadoId}
        onSelectRow={selecionarLinha}
        emptyMessage="Nenhum pedido cadastrado."
        renderDetail={(p) => (
          <>
            <ItensDoPedido itens={p.itens} tipo="venda" />
            {p.observacao && <div className="small text-body-secondary mt-1">Obs. do pedido: {p.observacao}</div>}
          </>
        )}
        columns={[
          { key: 'nomeCliente', label: 'Cliente', sortable: true },
          {
            key: 'canal',
            label: 'Canal',
            sortable: true,
            render: (p) => <CBadge color={CANAIS[p.canal]?.cor || 'secondary'}>{CANAIS[p.canal]?.label || p.canal}</CBadge>,
          },
          { key: 'telefoneCliente', label: 'Telefone', render: (p) => p.telefoneCliente || '-' },
          { key: 'dataPedido', label: 'Data', sortable: true, render: (p) => formatarDataHora(p.dataPedido) },
          {
            key: 'situacao',
            label: 'Situação',
            sortable: true,
            sortValue: (p) => SITUACOES[p.situacao]?.label || p.situacao,
            render: (p) => (
              <CBadge color={SITUACOES[p.situacao]?.cor || 'secondary'}>
                {SITUACOES[p.situacao]?.label || p.situacao}
              </CBadge>
            ),
          },
          { key: 'valorTotal', label: 'Total', align: 'end', sortable: true, render: (p) => formatarMoeda(p.valorTotal) },
          {
            key: 'recebimento',
            label: 'Recebido',
            sortable: true,
            sortValue: (p) => p.recebimento?.status || '',
            render: (p) => {
              const recebimento = p.recebimento;
              if (!recebimento || p.situacao === 'E' || !(Number(p.valorTotal) > 0)) {
                return <span className="text-body-secondary small">-</span>;
              }
              const abrir = perfil === 'admin' ? () => setPagamentosDe(p) : undefined;
              if (recebimento.status === 'pago') {
                const [ano, mes, dia] = (recebimento.dataPagamento || '').split('-');
                return <span className="text-success small">Sim{dia ? ` · ${dia}/${mes}/${ano}` : ''}</span>;
              }
              const texto = recebimento.status === 'parcial' ? `Parcial — falta ${formatarMoeda(recebimento.saldo)}` : 'Não — receber';
              return abrir ? (
                <CButton color="link" size="sm" className="p-0 text-warning-emphasis small" onClick={(e) => { e.stopPropagation(); abrir(); }}>
                  {texto}
                </CButton>
              ) : (
                <span className="text-warning-emphasis small">{texto}</span>
              );
            },
          },
          {
            key: 'dataPrevistaEntrega',
            label: 'Previsão de entrega',
            sortable: true,
            render: (p) => p.dataPrevistaEntrega || '-',
          },
        ]}
      />

      <PagamentosPedidoModal pedido={pagamentosDe} onClose={() => setPagamentosDe(null)} onAlterado={carregarPedidos} />

      <CModal visible={!!detalhe || carregandoDetalhe} onClose={() => setDetalhe(null)} size="lg">
        <CModalHeader>
          <CModalTitle>Pedido {detalhe ? `#${detalhe.id}` : ''}</CModalTitle>
        </CModalHeader>
        <CModalBody>
          {!detalhe ? (
            <p className="text-body-secondary mb-0">Carregando...</p>
          ) : (
            <>
              <div className="d-flex align-items-center gap-2 mb-3">
                <CBadge color={SITUACOES[detalhe.situacao]?.cor || 'secondary'}>
                  {SITUACOES[detalhe.situacao]?.label || detalhe.situacao}
                </CBadge>
                <span className="text-body-secondary small">{formatarDataHora(detalhe.dataPedido)}</span>
              </div>

              <p className="mb-1">
                <strong>Cliente:</strong> {detalhe.nomeCliente}
              </p>
              {detalhe.telefoneCliente && (
                <p className="mb-1">
                  <strong>Telefone:</strong> {detalhe.telefoneCliente}
                </p>
              )}
              {detalhe.emailCliente && (
                <p className="mb-1">
                  <strong>Email:</strong> {detalhe.emailCliente}
                </p>
              )}
              {detalhe.dataPrevistaEntrega && (
                <p className="mb-1">
                  <strong>Previsão de entrega:</strong> {detalhe.dataPrevistaEntrega}
                </p>
              )}
              {detalhe.observacao && (
                <p className="mb-1">
                  <strong>Observação:</strong> {detalhe.observacao}
                </p>
              )}

              <hr className="my-3" />

              <CTable bordered small className="bg-white">
                <CTableHead>
                  <CTableRow>
                    <CTableHeaderCell>Variação</CTableHeaderCell>
                    <CTableHeaderCell>Qtd</CTableHeaderCell>
                    <CTableHeaderCell>Valor unit.</CTableHeaderCell>
                    <CTableHeaderCell>Valor total</CTableHeaderCell>
                    <CTableHeaderCell>Personalizações</CTableHeaderCell>
                  </CTableRow>
                </CTableHead>
                <CTableBody>
                  {(detalhe.itens || []).map((item) => (
                    <CTableRow key={item.id}>
                      <CTableDataCell>{rotuloVariacao(item.produtoVariacao)}</CTableDataCell>
                      <CTableDataCell>{item.quantidade}</CTableDataCell>
                      <CTableDataCell>{formatarMoeda(item.valorUnitario)}</CTableDataCell>
                      <CTableDataCell>{formatarMoeda(item.valorTotal)}</CTableDataCell>
                      <CTableDataCell>
                        {(item.personalizacoes || []).length === 0
                          ? '-'
                          : item.personalizacoes.map((p) => (
                              <div key={p.id} className="small">
                                {p.tipoPersonalizacao?.descricao || 'Personalização'}
                                {p.textoPersonalizado ? `: ${p.textoPersonalizado}` : ''} ({formatarMoeda(p.valor)})
                              </div>
                            ))}
                      </CTableDataCell>
                    </CTableRow>
                  ))}
                  {(detalhe.itens || []).length === 0 && (
                    <CTableRow>
                      <CTableDataCell colSpan={5} className="text-body-secondary">
                        Nenhum item.
                      </CTableDataCell>
                    </CTableRow>
                  )}
                </CTableBody>
              </CTable>

              <div className="d-flex justify-content-end">
                <div style={{ minWidth: 240 }}>
                  <div className="d-flex justify-content-between">
                    <span>Produtos</span>
                    <span>{formatarMoeda(detalhe.valorProdutos)}</span>
                  </div>
                  <div className="d-flex justify-content-between">
                    <span>Personalizações</span>
                    <span>{formatarMoeda(detalhe.valorPersonalizacoes)}</span>
                  </div>
                  <div className="d-flex justify-content-between">
                    <span>Desconto</span>
                    <span>-{formatarMoeda(detalhe.valorDesconto)}</span>
                  </div>
                  <div className="d-flex justify-content-between fw-bold">
                    <span>Total</span>
                    <span>{formatarMoeda(detalhe.valorTotal)}</span>
                  </div>
                </div>
              </div>
            </>
          )}
        </CModalBody>
        <CModalFooter>
          <CButton color="secondary" variant="outline" onClick={() => setDetalhe(null)}>
            Fechar
          </CButton>
          {detalhe && (
            <CButton color="primary" onClick={() => navigate(`/admin/pedidos/${detalhe.id}/editar`)}>
              Editar
            </CButton>
          )}
        </CModalFooter>
      </CModal>
    </div>
  );
}
