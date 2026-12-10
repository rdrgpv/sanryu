import { useEffect } from 'react';
import { Routes, Route } from 'react-router-dom';
import Dashboard from '../pages/admin/Dashboard.jsx';
import Alunos from '../pages/admin/Alunos.jsx';
import AlunoForm from '../pages/admin/AlunoForm.jsx';
import Responsaveis from '../pages/admin/Responsaveis.jsx';
import ResponsavelForm from '../pages/admin/ResponsavelForm.jsx';
import Unidades from '../pages/admin/Unidades.jsx';
import UnidadeForm from '../pages/admin/UnidadeForm.jsx';
import Planos from '../pages/admin/Planos.jsx';
import PlanoForm from '../pages/admin/PlanoForm.jsx';
import Contratos from '../pages/admin/Contratos.jsx';
import ContratoForm from '../pages/admin/ContratoForm.jsx';
import ContratoDetalhe from '../pages/admin/ContratoDetalhe.jsx';
import ConfiguracaoAcademia from '../pages/admin/ConfiguracaoAcademia.jsx';
import Mensalidades from '../pages/admin/Mensalidades.jsx';
import TurmaChamada from '../pages/admin/TurmaChamada.jsx';
import Frequencia from '../pages/admin/Frequencia.jsx';
import Leads from '../pages/admin/Leads.jsx';
import Usuarios from '../pages/admin/Usuarios.jsx';
import Academias from '../pages/admin/Academias.jsx';
import AlunosExternos from '../pages/admin/AlunosExternos.jsx';
import Avisos from '../pages/admin/Avisos.jsx';
import Relatorios from '../pages/admin/financeiro/Relatorios.jsx';
import Balcao from '../pages/admin/Balcao.jsx';
import PainelEstoque from '../pages/admin/PainelEstoque.jsx';
import Reposicao from '../pages/admin/Reposicao.jsx';
import Inventario from '../pages/admin/Inventario.jsx';
import Etiquetas from '../pages/admin/Etiquetas.jsx';
import PedidoCompraVisualizar from '../pages/admin/PedidoCompraVisualizar.jsx';
import PagamentoCompraVisualizar from '../pages/admin/PagamentoCompraVisualizar.jsx';
import EventoDescontos from '../pages/admin/EventoDescontos.jsx';
import EventoQrCode from '../pages/admin/EventoQrCode.jsx';
import ResumoFinanceiro from '../pages/admin/financeiro/ResumoFinanceiro.jsx';
import Lancamentos from '../pages/admin/financeiro/Lancamentos.jsx';
import Recorrencias from '../pages/admin/financeiro/Recorrencias.jsx';
import CadastrosFinanceiros from '../pages/admin/financeiro/CadastrosFinanceiros.jsx';
import Turmas from '../pages/admin/Turmas.jsx';
import TurmaForm from '../pages/admin/TurmaForm.jsx';
import Instrutores from '../pages/admin/Instrutores.jsx';
import InstrutorForm from '../pages/admin/InstrutorForm.jsx';
import Faixas from '../pages/admin/Faixas.jsx';
import FaixaForm from '../pages/admin/FaixaForm.jsx';
import TiposEvento from '../pages/admin/TiposEvento.jsx';
import TipoEventoForm from '../pages/admin/TipoEventoForm.jsx';
import EventosAdmin from '../pages/admin/Eventos.jsx';
import EventoForm from '../pages/admin/EventoForm.jsx';
import EventoInscricoes from '../pages/admin/EventoInscricoes.jsx';
import RelatorioExame from '../pages/admin/RelatorioExame.jsx';
import EventoFederacao from '../pages/admin/EventoFederacao.jsx';
import ListaInscritos from '../pages/admin/ListaInscritos.jsx';
import EventoAutorizacoes from '../pages/admin/EventoAutorizacoes.jsx';
import Bancos from '../pages/admin/Bancos.jsx';
import BancoForm from '../pages/admin/BancoForm.jsx';
import Configuracoes from '../pages/admin/Configuracoes.jsx';
import Produtos from '../pages/admin/Produtos.jsx';
import ProdutoForm from '../pages/admin/ProdutoForm.jsx';
import Cores from '../pages/admin/Cores.jsx';
import CorForm from '../pages/admin/CorForm.jsx';
import Tamanhos from '../pages/admin/Tamanhos.jsx';
import TamanhoForm from '../pages/admin/TamanhoForm.jsx';
import TiposPersonalizacao from '../pages/admin/TiposPersonalizacao.jsx';
import TipoPersonalizacaoForm from '../pages/admin/TipoPersonalizacaoForm.jsx';
import ProdutoVariacoes from '../pages/admin/ProdutoVariacoes.jsx';
import ProdutoVariacaoForm from '../pages/admin/ProdutoVariacaoForm.jsx';
import ProdutoVariacaoMovimentacoes from '../pages/admin/ProdutoVariacaoMovimentacoes.jsx';
import Pedidos from '../pages/admin/Pedidos.jsx';
import PedidoForm from '../pages/admin/PedidoForm.jsx';
import Fornecedores from '../pages/admin/Fornecedores.jsx';
import FornecedorForm from '../pages/admin/FornecedorForm.jsx';
import PedidosCompra from '../pages/admin/PedidosCompra.jsx';
import PedidoCompraDetalhe from '../pages/admin/PedidoCompraDetalhe.jsx';
import GerarPedidoCompra from '../pages/admin/GerarPedidoCompra.jsx';
import AdminRoute from '../components/AdminRoute.jsx';
import coreuiCssUrl from '@coreui/coreui/dist/css/coreui.min.css?url';
import adminCssUrl from './admin.css?url';

export default function AdminApp() {
  // O CSS do admin (CoreUI/Bootstrap) só pode existir enquanto o painel está montado — importado
  // estaticamente, o <link> injetado pelo Vite nunca sai do <head>, e um redirecionamento pra
  // /login (sessão expirada) herda os estilos do Bootstrap por cima dos da página pública.
  useEffect(() => {
    const links = [coreuiCssUrl, adminCssUrl].map((href) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      document.head.appendChild(link);
      return link;
    });

    return () => links.forEach((link) => link.remove());
  }, []);

  return (
    <Routes>
      <Route index element={<AdminRoute><Dashboard /></AdminRoute>} />

      <Route path="alunos" element={<AdminRoute><Alunos /></AdminRoute>} />
      <Route path="alunos/novo" element={<AdminRoute><AlunoForm /></AdminRoute>} />
      <Route path="alunos/:id/editar" element={<AdminRoute><AlunoForm /></AdminRoute>} />

      <Route path="responsaveis" element={<AdminRoute><Responsaveis /></AdminRoute>} />
      <Route path="responsaveis/novo" element={<AdminRoute><ResponsavelForm /></AdminRoute>} />
      <Route path="responsaveis/:id/editar" element={<AdminRoute><ResponsavelForm /></AdminRoute>} />

      <Route path="unidades" element={<AdminRoute><Unidades /></AdminRoute>} />
      <Route path="unidades/novo" element={<AdminRoute><UnidadeForm /></AdminRoute>} />
      <Route path="unidades/:id/editar" element={<AdminRoute><UnidadeForm /></AdminRoute>} />

      <Route path="planos" element={<AdminRoute><Planos /></AdminRoute>} />
      <Route path="planos/novo" element={<AdminRoute><PlanoForm /></AdminRoute>} />
      <Route path="planos/:id/editar" element={<AdminRoute><PlanoForm /></AdminRoute>} />

      <Route path="contratos" element={<AdminRoute><Contratos /></AdminRoute>} />
      <Route path="contratos/novo" element={<AdminRoute><ContratoForm /></AdminRoute>} />
      <Route path="contratos/:id" element={<AdminRoute><ContratoDetalhe /></AdminRoute>} />
      <Route path="contratos/:id/editar" element={<AdminRoute><ContratoForm /></AdminRoute>} />

      <Route path="configuracao-academia" element={<AdminRoute><ConfiguracaoAcademia /></AdminRoute>} />
      <Route path="mensalidades" element={<AdminRoute><Mensalidades /></AdminRoute>} />
      <Route path="turmas/:id/chamada" element={<AdminRoute><TurmaChamada /></AdminRoute>} />
      <Route path="frequencia" element={<AdminRoute><Frequencia /></AdminRoute>} />
      <Route path="interessados" element={<AdminRoute><Leads /></AdminRoute>} />
      <Route path="usuarios" element={<AdminRoute><Usuarios /></AdminRoute>} />
      <Route path="academias" element={<AdminRoute><Academias /></AdminRoute>} />
      <Route path="alunos-externos" element={<AdminRoute><AlunosExternos /></AdminRoute>} />
      <Route path="avisos" element={<AdminRoute><Avisos /></AdminRoute>} />
      <Route path="financeiro/relatorios" element={<AdminRoute><Relatorios /></AdminRoute>} />
      <Route path="balcao" element={<AdminRoute><Balcao /></AdminRoute>} />
      <Route path="estoque" element={<AdminRoute><PainelEstoque /></AdminRoute>} />
      <Route path="estoque/reposicao" element={<AdminRoute><Reposicao /></AdminRoute>} />
      <Route path="estoque/inventario" element={<AdminRoute><Inventario /></AdminRoute>} />
      <Route path="estoque/etiquetas" element={<AdminRoute><Etiquetas /></AdminRoute>} />

      <Route path="financeiro" element={<AdminRoute><ResumoFinanceiro /></AdminRoute>} />
      <Route path="financeiro/pagar" element={<AdminRoute><Lancamentos key="despesa" tipo="despesa" /></AdminRoute>} />
      <Route path="financeiro/receber" element={<AdminRoute><Lancamentos key="receita" tipo="receita" /></AdminRoute>} />
      <Route path="financeiro/recorrencias" element={<AdminRoute><Recorrencias /></AdminRoute>} />
      <Route path="financeiro/cadastros" element={<AdminRoute><CadastrosFinanceiros /></AdminRoute>} />

      <Route path="turmas" element={<AdminRoute><Turmas /></AdminRoute>} />
      <Route path="turmas/novo" element={<AdminRoute><TurmaForm /></AdminRoute>} />
      <Route path="turmas/:id/editar" element={<AdminRoute><TurmaForm /></AdminRoute>} />

      <Route path="instrutores" element={<AdminRoute><Instrutores /></AdminRoute>} />
      <Route path="instrutores/novo" element={<AdminRoute><InstrutorForm /></AdminRoute>} />
      <Route path="instrutores/:id/editar" element={<AdminRoute><InstrutorForm /></AdminRoute>} />

      <Route path="faixas" element={<AdminRoute><Faixas /></AdminRoute>} />
      <Route path="faixas/novo" element={<AdminRoute><FaixaForm /></AdminRoute>} />
      <Route path="faixas/:id/editar" element={<AdminRoute><FaixaForm /></AdminRoute>} />

      <Route path="tipos-evento" element={<AdminRoute><TiposEvento /></AdminRoute>} />
      <Route path="tipos-evento/novo" element={<AdminRoute><TipoEventoForm /></AdminRoute>} />
      <Route path="tipos-evento/:id/editar" element={<AdminRoute><TipoEventoForm /></AdminRoute>} />

      <Route path="eventos" element={<AdminRoute><EventosAdmin /></AdminRoute>} />
      <Route path="eventos/novo" element={<AdminRoute><EventoForm /></AdminRoute>} />
      <Route path="eventos/:id/editar" element={<AdminRoute><EventoForm /></AdminRoute>} />
      <Route path="eventos/:id/inscricoes" element={<AdminRoute><EventoInscricoes /></AdminRoute>} />
      <Route path="eventos/:id/descontos" element={<AdminRoute><EventoDescontos /></AdminRoute>} />
      <Route path="eventos/:id/qrcode" element={<AdminRoute><EventoQrCode /></AdminRoute>} />
      <Route path="eventos/:id/relatorio-exame" element={<AdminRoute><RelatorioExame /></AdminRoute>} />
      <Route path="eventos/:id/federacao" element={<AdminRoute><EventoFederacao /></AdminRoute>} />
      <Route path="eventos/:id/lista-inscritos" element={<AdminRoute><ListaInscritos /></AdminRoute>} />
      <Route path="eventos/:id/autorizacoes" element={<AdminRoute><EventoAutorizacoes /></AdminRoute>} />

      <Route path="bancos" element={<AdminRoute><Bancos /></AdminRoute>} />
      <Route path="bancos/novo" element={<AdminRoute><BancoForm /></AdminRoute>} />
      <Route path="bancos/:id/editar" element={<AdminRoute><BancoForm /></AdminRoute>} />

      <Route path="configuracoes" element={<AdminRoute><Configuracoes /></AdminRoute>} />

      <Route path="produtos" element={<AdminRoute><Produtos /></AdminRoute>} />
      <Route path="produtos/novo" element={<AdminRoute><ProdutoForm /></AdminRoute>} />
      <Route path="produtos/:id/editar" element={<AdminRoute><ProdutoForm /></AdminRoute>} />

      <Route path="cores" element={<AdminRoute><Cores /></AdminRoute>} />
      <Route path="cores/novo" element={<AdminRoute><CorForm /></AdminRoute>} />
      <Route path="cores/:id/editar" element={<AdminRoute><CorForm /></AdminRoute>} />

      <Route path="tamanhos" element={<AdminRoute><Tamanhos /></AdminRoute>} />
      <Route path="tamanhos/novo" element={<AdminRoute><TamanhoForm /></AdminRoute>} />
      <Route path="tamanhos/:id/editar" element={<AdminRoute><TamanhoForm /></AdminRoute>} />

      <Route path="tipos-personalizacao" element={<AdminRoute><TiposPersonalizacao /></AdminRoute>} />
      <Route path="tipos-personalizacao/novo" element={<AdminRoute><TipoPersonalizacaoForm /></AdminRoute>} />
      <Route path="tipos-personalizacao/:id/editar" element={<AdminRoute><TipoPersonalizacaoForm /></AdminRoute>} />

      <Route path="produto-variacoes" element={<AdminRoute><ProdutoVariacoes /></AdminRoute>} />
      <Route path="produto-variacoes/novo" element={<AdminRoute><ProdutoVariacaoForm /></AdminRoute>} />
      <Route path="produto-variacoes/:id/editar" element={<AdminRoute><ProdutoVariacaoForm /></AdminRoute>} />
      <Route path="produto-variacoes/:id/movimentacoes" element={<AdminRoute><ProdutoVariacaoMovimentacoes /></AdminRoute>} />

      <Route path="pedidos" element={<AdminRoute><Pedidos /></AdminRoute>} />
      <Route path="pedidos/novo" element={<AdminRoute><PedidoForm /></AdminRoute>} />
      <Route path="pedidos/:id/editar" element={<AdminRoute><PedidoForm /></AdminRoute>} />
      <Route path="pedidos/:id/gerar-pedido-compra" element={<AdminRoute><GerarPedidoCompra /></AdminRoute>} />

      <Route path="fornecedores" element={<AdminRoute><Fornecedores /></AdminRoute>} />
      <Route path="fornecedores/novo" element={<AdminRoute><FornecedorForm /></AdminRoute>} />
      <Route path="fornecedores/:id/editar" element={<AdminRoute><FornecedorForm /></AdminRoute>} />

      <Route path="pedidos-compra" element={<AdminRoute><PedidosCompra /></AdminRoute>} />
      <Route path="pedidos-compra/:id" element={<AdminRoute><PedidoCompraDetalhe /></AdminRoute>} />
      <Route path="pedidos-compra/:id/visualizar" element={<AdminRoute><PedidoCompraVisualizar /></AdminRoute>} />
      <Route path="pagamentos-compra/:id" element={<AdminRoute><PagamentoCompraVisualizar /></AdminRoute>} />
    </Routes>
  );
}
