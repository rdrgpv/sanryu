import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { CButton } from '@coreui/react';
import CIcon from '@coreui/icons-react';
import { cilPrint } from '@coreui/icons';
import api from '../../services/api';
import { formatarMoeda } from '../../utils/formato.js';
import { painelPorFaixa, carteirinhasDoEvento } from '../../utils/federacao.js';

function formatarData(valor) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(valor || '');
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '-';
}

const moedaOuTraco = (valor) => (valor == null ? '-' : formatarMoeda(valor));

// Conferência do exame de faixa para passar à federação: o que se paga por faixa (valor da faixa −
// comissão do dojo, só inscrições pagas) e a lista das carteirinhas pagas à parte. Imprimível.
export default function EventoFederacao() {
  const { id } = useParams();
  const [evento, setEvento] = useState(null);
  const [inscricoes, setInscricoes] = useState([]);
  const [faixas, setFaixas] = useState([]);

  useEffect(() => {
    api.get(`/admin/eventos/${id}`).then((res) => setEvento(res.data));
    api.get(`/admin/eventos/${id}/inscricoes`).then((res) => setInscricoes(res.data));
    api.get('/admin/faixas').then((res) => setFaixas(res.data));
  }, [id]);

  const { linhas, total } = painelPorFaixa(inscricoes, faixas);
  const carteirinhas = carteirinhasDoEvento(inscricoes, faixas);
  const aPagar = carteirinhas.filter((item) => !item.conta.soEmissao);
  const soEmissao = carteirinhas.filter((item) => item.conta.soEmissao);
  const totalCarteirinhas = aPagar.reduce((soma, item) => soma + (item.conta.valorCarteirinha || 0), 0);
  const incompletas = linhas.filter((linha) => linha.incompleta && linha.pagas > 0);

  return (
    <div className="federacao">
      <div className="d-print-none">
        <Link to={`/admin/eventos/${id}/inscricoes`} className="text-body-secondary text-decoration-none d-inline-block mb-2">
          &larr; Voltar
        </Link>
        <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
          <h1 className="h3 mb-0">Federação{evento ? ` — ${evento.nome}` : ''}</h1>
          <CButton color="primary" onClick={() => window.print()} disabled={inscricoes.length === 0}>
            <CIcon icon={cilPrint} className="me-1" />
            Imprimir
          </CButton>
        </div>
      </div>
      <h1 className="h4 d-none d-print-block">Federação{evento ? ` — ${evento.nome}` : ''}</h1>

      <h2 className="h5 mt-2">Exames por faixa</h2>
      <p className="text-body-secondary small mb-2">
        Só inscrições pagas. Federação = valor da faixa (com carteirinha) − comissão do dojo, por exame.
      </p>
      <div className="table-responsive">
        <table className="table table-sm table-bordered bg-white text-nowrap">
          <thead>
            <tr>
              <th>Faixa</th>
              <th className="text-center">Exames pagos</th>
              <th className="text-center d-print-none">Pendentes</th>
              <th className="text-end">Valor da faixa</th>
              <th className="text-end">Comissão (un.)</th>
              <th className="text-end">Comissão do dojo</th>
              <th className="text-end">A pagar à federação</th>
              <th className="text-center">Carteirinhas</th>
            </tr>
          </thead>
          <tbody>
            {linhas.length === 0 && (
              <tr>
                <td colSpan={8} className="text-body-secondary">
                  Nenhuma inscrição.
                </td>
              </tr>
            )}
            {linhas.map((linha) => (
              <tr key={linha.faixa}>
                <td>{linha.faixa}</td>
                <td className="text-center">{linha.pagas}</td>
                <td className="text-center d-print-none">{linha.pendentes || '-'}</td>
                <td className="text-end">{moedaOuTraco(linha.valorFaixa)}</td>
                <td className="text-end">{moedaOuTraco(linha.comissaoUnitaria)}</td>
                <td className="text-end">{moedaOuTraco(linha.comissao)}</td>
                <td className="text-end fw-semibold">
                  {linha.incompleta ? <span className="text-warning">cadastrar valor/comissão</span> : formatarMoeda(linha.federacao)}
                </td>
                <td className="text-center">{linha.carteirinhas || '-'}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="fw-bold">
              <td>Total</td>
              <td className="text-center">{total.pagas}</td>
              <td className="text-center d-print-none">{total.pendentes || '-'}</td>
              <td />
              <td />
              <td className="text-end">{formatarMoeda(total.comissao)}</td>
              <td className="text-end">{formatarMoeda(total.federacao)}</td>
              <td className="text-center">{total.carteirinhas || '-'}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {incompletas.length > 0 && (
        <p className="text-warning small d-print-none">
          Faixa(s) {incompletas.map((linha) => linha.faixa).join(', ')} sem valor ou comissão no cadastro de Faixas: ficam fora do total.
        </p>
      )}

      <h2 className="h5 mt-4">Carteirinhas a pagar</h2>
      <p className="text-body-secondary small mb-2">
        Quem fez o exame sem carteirinha válida e pagou a carteirinha junto (valor sem − valor com carteirinha da faixa).
      </p>
      <div className="table-responsive">
        <table className="table table-sm table-bordered bg-white text-nowrap">
          <thead>
            <tr>
              <th>#</th>
              <th>Nome</th>
              <th>Faixa do exame</th>
              <th>Nascimento</th>
              <th>Telefone</th>
              <th>E-mail</th>
              <th className="text-end">Carteirinha</th>
            </tr>
          </thead>
          <tbody>
            {aPagar.length === 0 && (
              <tr>
                <td colSpan={7} className="text-body-secondary">
                  Nenhuma carteirinha a pagar.
                </td>
              </tr>
            )}
            {aPagar.map(({ inscricao, conta }, indice) => (
              <tr key={inscricao.id}>
                <td>{indice + 1}</td>
                <td>{inscricao.nome || '-'}</td>
                <td>{inscricao.faixa || '-'}</td>
                <td>{formatarData(inscricao.dataNascimento)}</td>
                <td>{inscricao.telefone || '-'}</td>
                <td>{inscricao.email || '-'}</td>
                <td className="text-end">{moedaOuTraco(conta.valorCarteirinha)}</td>
              </tr>
            ))}
          </tbody>
          {aPagar.length > 0 && (
            <tfoot>
              <tr className="fw-bold">
                <td colSpan={6}>Total ({aPagar.length})</td>
                <td className="text-end">{formatarMoeda(totalCarteirinhas)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {soEmissao.length > 0 && (
        <>
          <h2 className="h5 mt-4">Carteirinhas só para emissão</h2>
          <p className="text-body-secondary small mb-2">Carteirinha já paga antes e não efetivada (valor especial): não paga de novo, só pedir a emissão.</p>
          <div className="table-responsive">
            <table className="table table-sm table-bordered bg-white text-nowrap">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Nome</th>
                  <th>Faixa do exame</th>
                  <th>Nascimento</th>
                  <th>Telefone</th>
                  <th>E-mail</th>
                </tr>
              </thead>
              <tbody>
                {soEmissao.map(({ inscricao }, indice) => (
                  <tr key={inscricao.id}>
                    <td>{indice + 1}</td>
                    <td>{inscricao.nome || '-'}</td>
                    <td>{inscricao.faixa || '-'}</td>
                    <td>{formatarData(inscricao.dataNascimento)}</td>
                    <td>{inscricao.telefone || '-'}</td>
                    <td>{inscricao.email || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <p className="fw-bold mt-3">
        Total para a federação: {formatarMoeda(total.federacao + totalCarteirinhas)}
        <span className="fw-normal text-body-secondary ms-2">
          (exames {formatarMoeda(total.federacao)} + carteirinhas {formatarMoeda(totalCarteirinhas)})
        </span>
      </p>
    </div>
  );
}
