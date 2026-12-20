// ==================== EXPORTAR DADOS EM PLANILHA (DÔPIN SAÚDE) ====================
// Gera arquivos .csv (abrem no Excel, Google Planilhas e LibreOffice) com os dados da
// clínica: pacientes, agenda, atendimentos e saídas. Tudo é montado no navegador a partir
// das mesmas consultas que o sistema já faz. Somente Administração (fica em Configurações).
(function () {
  const hoje = () => window.db?.dataServidor || window.hojeISO();
  const dataBR = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
  const numeroBR = (v) => (Number(v) || 0).toFixed(2).replace('.', ',');

  // CSV no padrão brasileiro: ";" separa colunas, vírgula decimal e BOM para o Excel ler os acentos
  function montarCSV(cabecalho, linhas) {
    const celula = (v) => {
      const t = v === null || v === undefined ? '' : String(v);
      // Evita que o Excel trate o texto como fórmula (=, +, -, @ no início)
      const seguro = /^[=+\-@\t\r]/.test(t) && !/^-?\d+(,\d+)?$/.test(t) ? `'${t}` : t;
      return /[";\n\r]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
    };
    return '﻿' + [cabecalho, ...linhas].map((l) => l.map(celula).join(';')).join('\r\n');
  }

  function baixar(nome, conteudo) {
    const blob = new Blob([conteudo], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  const nomeArquivo = (tipo, inicio, fim) => {
    const clinica = (window.db?.config?.clinica?.nome || 'clinica')
      .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
    return `${clinica}-${tipo}${inicio ? `-${inicio}_a_${fim}` : `-${hoje()}`}.csv`;
  };

  const nomeUsuario = (id) => {
    if (!id || id === 'AUSENTE') return '';
    const u = [...(window.db?.config?.dentistas || []), ...(window.db?.config?.recepcionistas || []), ...(window.db?.config?.usuariosInativos || [])].find((x) => x.id === id);
    return u ? u.nome : 'Removido';
  };
  const noPeriodo = (iso, inicio, fim) => iso && iso >= inicio && iso <= fim;

  // ---------- cada planilha ----------
  async function pacientes() {
    const res = await DopinAPI.listarPacientes();
    const lista = (res.pacientes || []).slice().sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
    return {
      nome: nomeArquivo('pacientes'),
      qtd: lista.length,
      csv: montarCSV(
        ['Nome', 'CPF', 'Nascimento', 'Telefone', 'E-mail', 'Endereço', 'CPF do responsável', 'Parentesco',
          'Histórico médico', 'Doenças sistêmicas', 'Alergias', 'Medicamentos em uso', 'Histórico odontológico',
          'Observações da anamnese', 'Cadastro', 'Última consulta', 'Próximo agendamento', 'Total orçado', 'Total pago', 'Cadastrado em'],
        lista.map((p) => [
          p.nome, p.cpf, dataBR(p.data_nascimento), p.telefone, p.email, p.endereco, p.responsavel_cpf, p.responsavel_parentesco,
          p.historico_medico, p.doencas_sistemicas, p.alergias, p.medicamentos_uso, p.historico_odontologico,
          p.observacoes_anamnese, p.cadastro_status === 'pendente' ? 'Pendente' : 'Completo', dataBR(p.ultima_consulta),
          p.proximo_agendamento ? `${dataBR(p.proximo_agendamento.slice(0, 10))} ${p.proximo_agendamento.slice(11)}` : '',
          numeroBR(p.total_orcado), numeroBR(p.total_pago), dataBR(p.criado_em)
        ])
      )
    };
  }

  // A agenda é consultada em blocos de até 62 dias (limite do servidor)
  async function agenda(inicio, fim) {
    const todos = [];
    let ini = inicio;
    while (ini <= fim) {
      const d = new Date(`${ini}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 61);
      const fimBloco = d.toISOString().slice(0, 10) < fim ? d.toISOString().slice(0, 10) : fim;
      const res = await DopinAPI.listarAgendamentos(ini, fimBloco);
      todos.push(...(res.agendamentos || []));
      const prox = new Date(`${fimBloco}T12:00:00Z`);
      prox.setUTCDate(prox.getUTCDate() + 1);
      ini = prox.toISOString().slice(0, 10);
    }
    const STATUS = { agendado: 'Agendado', confirmado: 'Confirmado', atendido: 'Atendido', faltou: 'Faltou', desmarcado: 'Desmarcado' };
    todos.sort((a, b) => `${a.data} ${a.hora}`.localeCompare(`${b.data} ${b.hora}`));
    return {
      nome: nomeArquivo('agenda', inicio, fim),
      qtd: todos.length,
      csv: montarCSV(
        ['Data', 'Hora', 'Duração (min)', 'Paciente', 'Profissional', 'Especialidade', 'Status', 'Observação'],
        todos.map((g) => [dataBR(g.data), g.hora, g.duracao_min, g.paciente_nome, nomeUsuario(g.profissional_id),
          g.especialidade, STATUS[g.status] || g.status, g.observacao])
      )
    };
  }

  function atendimentos(inicio, fim) {
    const lista = (window.db?.atendimentos || []).filter((a) => noPeriodo(a.data, inicio, fim))
      .sort((a, b) => a.data.localeCompare(b.data));
    return {
      nome: nomeArquivo('atendimentos', inicio, fim),
      qtd: lista.length,
      csv: montarCSV(
        ['Data', 'Paciente', 'Procedimento', 'Especialidade', 'Forma de pagamento', 'Taxa (%)', 'Valor pago', 'Valor líquido',
          'Vendedor', 'Comissão venda', 'Executor', 'Valor execução', 'Laboratório', 'Comissão execução', 'Comissão total'],
        lista.map((a) => [dataBR(a.data), a.paciente, a.procedimento, a.espNome, a.formaNome, numeroBR(a.taxaAplicada),
          numeroBR(a.valorPago), numeroBR(a.valorFinal), nomeUsuario(a.dentistaVendaId), numeroBR(a.comissaoVenda),
          nomeUsuario(a.dentistaExecId), numeroBR(a.valorExecBruto), numeroBR(a.valorLab), numeroBR(a.comissaoExec),
          numeroBR(a.comissaoTotal)])
      )
    };
  }

  function saidas(inicio, fim) {
    const lista = (window.db?.saidas || []).filter((s) => noPeriodo(s.data, inicio, fim))
      .sort((a, b) => a.data.localeCompare(b.data));
    return {
      nome: nomeArquivo('saidas', inicio, fim),
      qtd: lista.length,
      csv: montarCSV(
        ['Data', 'Categoria', 'Descrição', 'Dentista', 'Origem', 'Valor', 'Observação', 'Lançamento automático'],
        lista.map((s) => [dataBR(s.data), s.categoria, s.descricaoFinal, nomeUsuario(s.dentistaId), s.origem,
          numeroBR(s.valor), s.obs, s.vinculoTipo === 'salario' ? 'Salário' : s.vinculoTipo ? 'Pagamento dentista' : ''])
      )
    };
  }

  const GERADORES = { pacientes, agenda, atendimentos, saidas };

  async function exportar(tipo) {
    if (window.sessaoAtual?.perfil !== 'Administração') return;
    const inicio = document.getElementById('expInicio').value;
    const fim = document.getElementById('expFim').value;
    const aviso = document.getElementById('expAviso');
    if (tipo !== 'pacientes' && (!inicio || !fim || inicio > fim)) {
      aviso.textContent = 'Escolha a data inicial e a final (a inicial não pode ser depois da final).';
      return;
    }
    const btn = document.querySelector(`[data-exportar="${tipo}"]`);
    if (btn) btn.disabled = true;
    aviso.textContent = 'Gerando a planilha...';
    try {
      const r = await GERADORES[tipo](inicio, fim);
      baixar(r.nome, r.csv);
      aviso.textContent = `Planilha "${r.nome}" gerada com ${r.qtd} linha(s).`;
    } catch (err) {
      aviso.textContent = `Não foi possível gerar a planilha: ${err.message}`;
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function init() {
    const card = document.getElementById('cardExportar');
    if (!card) return;
    const h = hoje();
    document.getElementById('expInicio').value = `${h.slice(0, 4)}-01-01`;
    document.getElementById('expFim').value = h;
    card.addEventListener('click', (e) => {
      const b = e.target.closest('[data-exportar]');
      if (b) exportar(b.dataset.exportar);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.ExportarModule = { exportar, montarCSV };
})();
