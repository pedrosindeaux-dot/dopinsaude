// ==================== HISTÓRICO DE ALTERAÇÕES (DÔPIN SAÚDE) ====================
// Mostra à Administração o registro de auditoria que o servidor já grava (exclusões,
// edições, aprovações, pagamentos, acessos...). Somente leitura; fica em Configurações.
(function () {
  const esc = (v) => window.escapeHTML(v ?? '');
  const brl = (v) => window.fmtBRL(v);
  const dataBR = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
  const hoje = () => window.db?.dataServidor || window.hojeISO();
  const somarDias = (iso, n) => {
    const d = new Date(`${iso}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };

  // Ação gravada pelo servidor → [grupo, texto para a tela]
  const ACOES = {
    ATENDIMENTO_EXCLUIDO: ['financeiro', 'Atendimento excluído'],
    SOLICITACAO_EXCLUSAO_ATENDIMENTO: ['financeiro', 'Pedido de exclusão de atendimento'],
    EXCLUSAO_ATENDIMENTO_APROVADA: ['financeiro', 'Exclusão de atendimento aprovada'],
    EXCLUSAO_ATENDIMENTO_REJEITADA: ['financeiro', 'Exclusão de atendimento rejeitada'],
    EDICAO_ATENDIMENTO: ['financeiro', 'Atendimento editado'],
    SOLICITACAO_EDICAO_ATENDIMENTO: ['financeiro', 'Pedido de edição de atendimento'],
    EDICAO_ATENDIMENTO_APROVADA: ['financeiro', 'Edição de atendimento aprovada'],
    EDICAO_ATENDIMENTO_REJEITADA: ['financeiro', 'Edição de atendimento rejeitada'],
    ATENDIMENTO_RETROATIVO: ['financeiro', 'Atendimento com data retroativa'],
    RETROATIVO_APROVADO: ['financeiro', 'Lançamento retroativo aprovado'],
    RETROATIVO_REJEITADO: ['financeiro', 'Lançamento retroativo rejeitado'],
    SAIDA_EXCLUIDA: ['financeiro', 'Saída excluída'],
    SAIDA_RETROATIVA: ['financeiro', 'Saída com data retroativa'],
    SOLICITACAO_EXCLUSAO_SAIDA: ['financeiro', 'Pedido de exclusão de saída'],
    EXCLUSAO_SAIDA_APROVADA: ['financeiro', 'Exclusão de saída aprovada'],
    EXCLUSAO_SAIDA_REJEITADA: ['financeiro', 'Exclusão de saída rejeitada'],
    PAGAMENTO_PACIENTE_EXCLUIDO: ['financeiro', 'Pagamento de paciente excluído'],
    SOLICITACAO_EXCLUSAO_PAGAMENTO_PACIENTE: ['financeiro', 'Pedido de exclusão de pagamento de paciente'],
    EXCLUSAO_PAGAMENTO_PACIENTE_APROVADA: ['financeiro', 'Exclusão de pagamento de paciente aprovada'],
    EXCLUSAO_PAGAMENTO_PACIENTE_REJEITADA: ['financeiro', 'Exclusão de pagamento de paciente rejeitada'],
    PAGAMENTO_DENTISTA: ['financeiro', 'Pagamento de dentista'],
    GAVETA_MOVIMENTO: ['financeiro', 'Movimento da gaveta'],
    GAVETA_MOVIMENTO_EXCLUIDO: ['financeiro', 'Movimento da gaveta excluído'],
    SALARIO_PAGO: ['financeiro', 'Salário pago'],
    SALARIO_ESTORNADO: ['financeiro', 'Salário estornado'],
    FUNCIONARIO_CRIADO: ['financeiro', 'Funcionário cadastrado'],
    FUNCIONARIO_EDITADO: ['financeiro', 'Funcionário alterado'],
    FUNCIONARIO_DESATIVADO: ['financeiro', 'Funcionário desativado'],
    EXCLUSAO_PACIENTE_ADMIN: ['pacientes', 'Paciente excluído'],
    SOLICITACAO_EXCLUSAO_PACIENTE: ['pacientes', 'Pedido de exclusão de paciente'],
    EXCLUSAO_PACIENTE_APROVADA: ['pacientes', 'Exclusão de paciente aprovada'],
    EXCLUSAO_PACIENTE_REJEITADA: ['pacientes', 'Exclusão de paciente rejeitada'],
    PACIENTE_PROVISORIO: ['pacientes', 'Paciente provisório criado'],
    CADASTRO_PACIENTE_COMPLETADO: ['pacientes', 'Cadastro de paciente completado'],
    EVOLUCAO_EXCLUIDA: ['pacientes', 'Evolução clínica excluída'],
    UTILIZACAO_DESFEITA: ['pacientes', 'Utilização do orçamento desfeita'],
    AGENDAMENTO_EXCLUIDO: ['agenda', 'Agendamento excluído'],
    USUARIO_DESATIVADO: ['acessos', 'Usuário desativado'],
    ALTERAR_SENHA: ['acessos', 'Senha alterada'],
    LOGIN_BLOQUEADO: ['acessos', 'Login bloqueado por tentativas'],
    ASSINATURA_CRIADA: ['assinatura', 'Assinatura criada'],
    ASSINATURA_RECUSADA: ['assinatura', 'Cartão recusado na assinatura'],
    CARTAO_ATUALIZADO: ['assinatura', 'Cartão atualizado'],
    CARTAO_RECUSADO: ['assinatura', 'Cartão recusado'],
    CORTESIA_ATIVADA: ['assinatura', 'Cortesia ativada'],
    CORTESIA_REMOVIDA: ['assinatura', 'Cortesia removida'],
    PRECO_ESPECIAL_DEFINIDO: ['assinatura', 'Preço especial definido'],
    PRECO_ESPECIAL_REMOVIDO: ['assinatura', 'Preço especial removido'],
    PRECO_ESPECIAL_ENCERRADO: ['assinatura', 'Preço especial encerrado']
  };
  const EVENTOS_PAGAMENTO = {
    PAYMENT_CREATED: 'Mensalidade gerada',
    PAYMENT_UPDATED: 'Mensalidade atualizada',
    PAYMENT_CONFIRMED: 'Mensalidade paga',
    PAYMENT_RECEIVED: 'Mensalidade paga',
    PAYMENT_OVERDUE: 'Mensalidade vencida',
    PAYMENT_CREDIT_CARD_CAPTURE_REFUSED: 'Cartão recusado na cobrança',
    SUBSCRIPTION_DELETED: 'Assinatura cancelada',
    SUBSCRIPTION_INACTIVATED: 'Assinatura cancelada'
  };
  ACOES.VALOR_COBRANCA_AJUSTADO = ['assinatura', 'Valor da mensalidade ajustado'];
  ACOES.FALHA_AJUSTE_VALOR = ['assinatura', 'Falha ao ajustar o valor da mensalidade'];
  const GRUPOS = { financeiro: 'Financeiro', pacientes: 'Pacientes', agenda: 'Agenda', acessos: 'Acessos', assinatura: 'Assinatura' };

  function descreverAcao(acao) {
    if (ACOES[acao]) return ACOES[acao];
    if (acao.startsWith('ASAAS_')) return ['assinatura', EVENTOS_PAGAMENTO[acao.slice(6)] || 'Aviso do sistema de pagamento'];
    return ['outros', acao.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())];
  }

  // Troca ids conhecidos (pacientes, usuários) pelos nomes
  function nomesNoLugarDosIds(texto) {
    const nomes = new Map();
    (window.db?.pacientes || []).forEach((p) => nomes.set(p.id, p.nome));
    [...(window.db?.config?.dentistas || []), ...(window.db?.config?.recepcionistas || []), ...(window.db?.config?.usuariosInativos || [])].forEach((u) => nomes.set(u.id, u.nome));
    return String(texto).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (id) => nomes.get(id) || 'registro');
  }

  const ROTULOS = {
    paciente_nome: 'Paciente', procedimento: 'Procedimento', valor_pago: 'Valor', valor: 'Valor', data: 'Data',
    descricao: 'Descrição', categoria: 'Categoria', motivo: 'Motivo', dentista: 'Dentista', forma: 'Forma',
    funcionario: 'Funcionário', competencia: 'Competência', tipo: 'Tipo', profissional: 'Profissional', usuario: 'Login'
  };

  function resumirDetalhes(detalhes) {
    const txt = String(detalhes || '').trim();
    if (!txt) return '';
    let obj = null;
    if (txt.startsWith('{')) { try { obj = JSON.parse(txt); } catch { /* texto comum */ } }
    if (!obj) return nomesNoLugarDosIds(txt).slice(0, 300);
    if (obj.antes && obj.depois) {
      const p = obj.depois.paciente_nome || obj.antes.paciente_nome || '';
      const mudou = Object.keys(obj.depois).filter((k) => String(obj.antes[k] ?? '') !== String(obj.depois[k] ?? '') && !k.endsWith('_id'));
      return `${p}${mudou.length ? ` — alterado: ${mudou.map((k) => k.replace(/_/g, ' ')).join(', ')}` : ''}`;
    }
    return Object.entries(ROTULOS)
      .filter(([k]) => obj[k] !== undefined && obj[k] !== null && obj[k] !== '')
      .map(([k, rot]) => {
        let v = obj[k];
        if (k === 'valor' || k === 'valor_pago') v = brl(v);
        if (k === 'data') v = dataBR(v);
        return `${rot}: ${nomesNoLugarDosIds(v)}`;
      })
      .join(' · ')
      .slice(0, 300);
  }

  let registros = [];

  function renderizar() {
    const corpo = document.getElementById('histCorpo');
    const resumo = document.getElementById('histResumo');
    if (!corpo) return;
    const grupo = document.getElementById('histGrupo')?.value || '';
    const busca = (document.getElementById('histBusca')?.value || '').trim().toLowerCase();
    const linhas = registros
      .map((r) => {
        const [g, texto] = descreverAcao(r.acao);
        return { ...r, grupo: g, texto, resumo: resumirDetalhes(r.detalhes) };
      })
      .filter((r) => !grupo || r.grupo === grupo)
      .filter((r) => !busca || `${r.texto} ${r.resumo} ${r.usuario_nome || ''}`.toLowerCase().includes(busca));

    corpo.innerHTML = linhas.length
      ? linhas.map((r) => {
          const [d, h] = String(r.criado_em || '').split(' ');
          return `<tr>
            <td><strong>${esc(dataBR(d))}</strong><br><small class="hint">${esc((h || '').slice(0, 5))}</small></td>
            <td>${esc(r.usuario_nome || (r.usuario_id ? 'Usuário removido' : 'Sistema'))}</td>
            <td><span class="status-tag hist-${esc(r.grupo)}">${esc(GRUPOS[r.grupo] || 'Outros')}</span><br>${esc(r.texto)}</td>
            <td class="hist-detalhes">${esc(r.resumo) || '<span class="hint">-</span>'}</td>
          </tr>`;
        }).join('')
      : '<tr><td colspan="4">Nenhuma alteração registrada neste período.</td></tr>';
    if (resumo) {
      resumo.textContent = registros.length
        ? `${linhas.length} de ${registros.length} registro(s)${registros.mais ? ' — mostrando os 500 mais recentes; diminua o período para ver os demais' : ''}.`
        : '';
    }
  }

  async function buscar(evento) {
    evento?.preventDefault();
    const inicio = document.getElementById('histInicio').value;
    const fim = document.getElementById('histFim').value;
    const btn = document.getElementById('btnBuscarHistorico');
    if (!inicio || !fim) return;
    btn.disabled = true;
    try {
      const res = await DopinAPI.buscarHistorico(inicio, fim);
      registros = res.registros || [];
      registros.mais = Boolean(res.mais);
      renderizar();
    } catch (err) {
      alert(`Erro ao carregar o histórico: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  }

  function init() {
    const form = document.getElementById('formHistorico');
    if (!form) return;
    document.getElementById('histInicio').value = somarDias(hoje(), -6);
    document.getElementById('histFim').value = hoje();
    form.addEventListener('submit', buscar);
    document.getElementById('histGrupo')?.addEventListener('change', renderizar);
    document.getElementById('histBusca')?.addEventListener('input', renderizar);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.HistoricoModule = { buscar, renderizar };
})();
