// ==================== CLIENTE DA API CLOUDFLARE v2 (DÔPIN SAÚDE) ====================
const API_BASE_URL = 'https://dopinsaude-api.pedrosindeaux.workers.dev';
const TOKEN_KEY = 'dopin_saude_token_v1';

const DopinAPI = {
  getToken() {
    return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY) || '';
  },

  setToken(token, manterSessao = true) {
    localStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
    if (!token) return;
    if (manterSessao) localStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.setItem(TOKEN_KEY, token);
  },

  limparToken() {
    localStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
  },

  async request(rota, { method = 'GET', body = null, isFormData = false } = {}) {
    const headers = {};
    const token = this.getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (body && !isFormData) headers['Content-Type'] = 'application/json';
    const ehConsulta = method === 'GET';
    const offline = window.DopinOffline;

    // Alteração que pode ser feita sem internet (agenda, pacientes, prontuário, lançamentos)
    const enfileiravel = !ehConsulta && !isFormData && offline && offline.podeEnfileirar(method, rota);
    if (enfileiravel) {
      // Registro novo já leva o id definitivo: se a resposta se perder no caminho,
      // o reenvio não cria duplicado
      if (method === 'POST' && body && !body.id) body = { ...body, id: offline.novoId() };
      await offline.carregarFila();
      if (offline.pendentes().length && navigator.onLine) await offline.enviarPendentes();
      // Sem internet, ou ainda há alterações anteriores na fila: entra na fila para manter a ordem
      if (!navigator.onLine || offline.pendentes().length) return this.guardarSemInternet(method, rota, body);
    }

    let resp;
    try {
      // Consulta sem resposta em 15 s (internet ruim) usa a cópia guardada neste computador
      const ctrl = ehConsulta && typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 15000) : null;
      try {
        resp = await fetch(`${API_BASE_URL}${rota}`, {
          method,
          headers,
          body: body ? (isFormData ? body : JSON.stringify(body)) : null,
          signal: ctrl ? ctrl.signal : undefined
        });
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (errRede) {
      if (enfileiravel) return this.guardarSemInternet(method, rota, body);
      if (ehConsulta && offline) {
        const guardado = await offline.ler(rota);
        if (guardado) {
          offline.registrarUsoDoCache(guardado.salvoEm);
          return offline.aplicarPendentes(rota, guardado.dados);
        }
        const vazia = offline.respostaVaziaPara(rota);
        if (vazia) return offline.aplicarPendentes(rota, vazia);
      }
      const erro = new Error(ehConsulta
        ? 'Sem internet: estes dados ainda não foram guardados neste computador. Eles ficam disponíveis sem internet depois de abertos uma vez com conexão.'
        : 'Sem conexão com a internet. A alteração não foi salva.');
      erro.semRede = true;
      erro.original = errRede;
      throw erro;
    }

    const dados = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const erro = new Error(dados.erro || `Erro HTTP ${resp.status}`);
      erro.status = resp.status; // ex.: 409 = CPF já cadastrado
      erro.dados = dados;        // ex.: { erro, paciente_id }
      throw erro;
    }
    if (ehConsulta && offline) {
      offline.salvar(rota, dados);
      return offline.aplicarPendentes(rota, dados);
    }
    return dados;
  },

  // Guarda a alteração neste computador para enviar quando a internet voltar
  async guardarSemInternet(method, rota, body) {
    const offline = window.DopinOffline;
    const conflito = await offline.conflitoAgendaLocal(method, rota, body);
    if (conflito) {
      const erro = new Error(conflito);
      erro.status = 409;
      throw erro;
    }
    return offline.enfileirar(method, rota, body);
  },

  // Super Admin (Master)
  masterListarClinicas() { return this.request('/master/clinicas'); },
  masterCriarClinica(payload) { return this.request('/master/clinicas', { method: 'POST', body: payload }); },
  masterResetarSenha(payload) { return this.request('/master/reset-senha', { method: 'POST', body: payload }); },
  masterBuscarConta() { return this.request('/master/conta'); },
  masterAlterarSenha(payload) { return this.request('/master/conta/senha', { method: 'PUT', body: payload }); },
  masterSalvarEmail(payload) { return this.request('/master/conta/email', { method: 'PUT', body: payload }); },
  masterEmailTeste() { return this.request('/master/conta/email-teste', { method: 'POST', body: {} }); },
  masterEsqueciSenha(usuario) { return this.request('/auth/master/esqueci-senha', { method: 'POST', body: { usuario } }); },
  masterRedefinirSenha(payload) { return this.request('/auth/master/redefinir-senha', { method: 'POST', body: payload }); },

  // Auth & Senha
  login(usuario, senha, modalidade) { return this.request('/auth/login', { method: 'POST', body: { usuario, senha, modalidade } }); },
  alterarSenha(payload) { return this.request('/auth/alterar-senha', { method: 'PUT', body: payload }); },

  // Assinatura (Asaas)
  billingStatus() { return this.request('/billing/status'); },
  billingAssinar(payload) { return this.request('/billing/subscribe', { method: 'POST', body: payload }); },
  billingAtualizarCartao(payload) { return this.request('/billing/update-card', { method: 'POST', body: payload }); },
  masterExcluirClinica(clinicaId, confirmacao) {
    return this.request(`/master/clinicas/${encodeURIComponent(clinicaId)}`, { method: 'DELETE', body: { confirmacao } });
  },
  masterVerificarAsaas() { return this.request('/master/asaas/verificar', { method: 'POST', body: {} }); },
  masterImportar(clinicaId, tipo, itens) { return this.request('/master/importar', { method: 'POST', body: { clinica_id: clinicaId, tipo, itens } }); },
  masterAtualizarPlano(preco, aplicarAtuais, modalidade = 'clinica') {
    return this.request('/master/plano', { method: 'PUT', body: { preco, aplicarAtuais, modalidade } });
  },
  masterPrecoClinica(clinicaId, dados) {
    return this.request(`/master/clinicas/${encodeURIComponent(clinicaId)}/preco`, { method: 'PUT', body: dados });
  },
  masterAlternarCortesia(clinicaId, isExempt) {
    return this.request('/admin/toggle-exempt', { method: 'POST', body: { clinica_id: clinicaId, is_exempt: isExempt } });
  },

  // Dados Iniciais
  buscarDadosIniciais() { return this.request('/dados-iniciais'); },

  // Atendimentos, Saídas e Aprovações Retroativas
  criarAtendimento(payload) { return this.request('/atendimentos', { method: 'POST', body: payload }); },
  // Admin: exclui direto | Recepção: envia o motivo e cria pedido para a Administração (retorna { modo: 'pendente' })
  excluirAtendimento(id, motivo) {
    return this.request(`/atendimentos/${encodeURIComponent(id)}`, { method: 'DELETE', body: motivo ? { motivo } : null });
  },
  // Admin: aplica direto | Recepção: cria solicitação (retorna { modo: 'pendente' })
  atualizarAtendimento(id, payload) {
    return this.request(`/atendimentos/${encodeURIComponent(id)}`, { method: 'PUT', body: payload });
  },
  criarSaida(payload) { return this.request('/saidas', { method: 'POST', body: payload }); },
  // Admin: exclui | Recepção: cria pedido de exclusão (retorna { modo: 'pendente' })
  excluirSaida(id, motivo) {
    return this.request(`/saidas/${encodeURIComponent(id)}`, { method: 'DELETE', body: motivo ? { motivo } : null });
  },
  listarAprovacoes() { return this.request('/aprovacoes'); },
  decidirAprovacao(tipo, id, decisao) {
    return this.request(`/aprovacoes/${encodeURIComponent(tipo)}/${encodeURIComponent(id)}`, {
      method: 'POST',
      body: { decisao }
    });
  },

  // Repasses & Configurações & Logo (R2)
  registrarPagamento(payload) { return this.request('/pagamentos', { method: 'POST', body: payload }); },

  // Histórico de alterações (somente Administração)
  buscarHistorico(inicio, fim) {
    return this.request(`/historico?inicio=${encodeURIComponent(inicio)}&fim=${encodeURIComponent(fim)}`);
  },

  // Fechamento por período
  buscarFechamento(inicio, fim) {
    return this.request(`/fechamento?inicio=${encodeURIComponent(inicio)}&fim=${encodeURIComponent(fim)}`);
  },

  // Funcionários CLT (salário lançado automaticamente em Saídas)
  listarFuncionarios() { return this.request('/funcionarios'); },
  criarFuncionario(payload) { return this.request('/funcionarios', { method: 'POST', body: payload }); },
  atualizarFuncionario(id, payload) { return this.request(`/funcionarios/${encodeURIComponent(id)}`, { method: 'PUT', body: payload }); },
  desativarFuncionario(id) { return this.request(`/funcionarios/${encodeURIComponent(id)}`, { method: 'DELETE' }); },
  pagarFuncionario(id, payload) {
    return this.request(`/funcionarios/${encodeURIComponent(id)}/pagar`, { method: 'POST', body: payload });
  },
  estornarPagamentoFuncionario(id, competencia) {
    return this.request(`/funcionarios/${encodeURIComponent(id)}/pagamentos/${encodeURIComponent(competencia)}`, { method: 'DELETE' });
  },
  salvarClinica(payload) { return this.request('/config/clinica', { method: 'PUT', body: payload }); },
  uploadLogo(formData) { return this.request('/config/logo', { method: 'POST', body: formData, isFormData: true }); },
  async buscarLogoDataUrl() {
    const token = this.getToken();
    const offline = window.DopinOffline;
    let resp;
    try {
      resp = await fetch(`${API_BASE_URL}/config/logo`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
    } catch {
      // Sem internet: usa a logo guardada neste computador
      const guardado = offline ? await offline.ler('/config/logo') : null;
      return guardado?.dados?.dataUrl || null;
    }
    if (!resp.ok) return null;
    const blob = await resp.blob();
    const dataUrl = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.readAsDataURL(blob);
    });
    if (offline && dataUrl) offline.salvar('/config/logo', { dataUrl });
    return dataUrl;
  },
  criarEspecialidade(payload) { return this.request('/config/especialidades', { method: 'POST', body: payload }); },
  atualizarEspecialidade(id, percentual) {
    return this.request(`/config/especialidades/${encodeURIComponent(id)}`, { method: 'PUT', body: { percentual } });
  },
  excluirEspecialidade(id) {
    return this.request(`/config/especialidades/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
  atualizarTaxa(id, taxa) {
    return this.request(`/config/taxas/${encodeURIComponent(id)}`, { method: 'PUT', body: { taxa } });
  },
  criarUsuario(payload) { return this.request('/usuarios', { method: 'POST', body: payload }); },
  desativarUsuario(id) { return this.request(`/usuarios/${encodeURIComponent(id)}`, { method: 'DELETE' }); },

  // Pacientes & Anamnese
  listarPacientes() { return this.request('/pacientes'); },
  criarPaciente(payload) { return this.request('/pacientes', { method: 'POST', body: payload }); },
  atualizarPaciente(id, payload) { return this.request(`/pacientes/${encodeURIComponent(id)}`, { method: 'PUT', body: payload }); },
  excluirPaciente(id, motivo = '') {
    return this.request(`/pacientes/${encodeURIComponent(id)}`, { method: 'DELETE', body: motivo ? { motivo } : null });
  },

  // Odontograma / Procedimentos / Utilização do Orçamento
  listarProcedimentos(pacienteId) { return this.request(`/pacientes/${encodeURIComponent(pacienteId)}/procedimentos`); },
  criarProcedimento(pacienteId, payload) {
    return this.request(`/pacientes/${encodeURIComponent(pacienteId)}/procedimentos`, { method: 'POST', body: payload });
  },
  atualizarProcedimento(pacienteId, procId, payload) {
    return this.request(`/pacientes/${encodeURIComponent(pacienteId)}/procedimentos/${encodeURIComponent(procId)}`, {
      method: 'PUT',
      body: payload
    });
  },
  excluirProcedimento(pacienteId, procId) {
    return this.request(`/pacientes/${encodeURIComponent(pacienteId)}/procedimentos/${encodeURIComponent(procId)}`, {
      method: 'DELETE'
    });
  },
  utilizarProcedimento(pacienteId, procId, payload) {
    return this.request(`/pacientes/${encodeURIComponent(pacienteId)}/procedimentos/${encodeURIComponent(procId)}/utilizar`, {
      method: 'POST',
      body: payload
    });
  },

  desfazerUtilizacaoProcedimento(pacienteId, procId, payload = {}) {
    return this.request(`/pacientes/${encodeURIComponent(pacienteId)}/procedimentos/${encodeURIComponent(procId)}/desfazer-utilizacao`, {
      method: 'POST',
      body: payload
    });
  },

  // Pagamentos do Paciente (Orçamento / Saldo)
  listarPagamentosPaciente(pacienteId) { return this.request(`/pacientes/${encodeURIComponent(pacienteId)}/pagamentos`); },
  criarPagamentoPaciente(pacienteId, payload) {
    return this.request(`/pacientes/${encodeURIComponent(pacienteId)}/pagamentos`, { method: 'POST', body: payload });
  },
  excluirPagamentoPaciente(pacienteId, pagId, motivo) {
    return this.request(`/pacientes/${encodeURIComponent(pacienteId)}/pagamentos/${encodeURIComponent(pagId)}`, {
      method: 'DELETE', body: motivo ? { motivo } : null
    });
  },

  // Evoluções Clínicas
  listarEvolucoes(pacienteId) { return this.request(`/pacientes/${encodeURIComponent(pacienteId)}/evolucoes`); },
  criarEvolucao(pacienteId, payload) {
    return this.request(`/pacientes/${encodeURIComponent(pacienteId)}/evolucoes`, { method: 'POST', body: payload });
  },
  atualizarEvolucao(pacienteId, evolId, payload) {
    return this.request(`/pacientes/${encodeURIComponent(pacienteId)}/evolucoes/${encodeURIComponent(evolId)}`, {
      method: 'PUT',
      body: payload
    });
  },
  excluirEvolucao(pacienteId, evolId) {
    return this.request(`/pacientes/${encodeURIComponent(pacienteId)}/evolucoes/${encodeURIComponent(evolId)}`, {
      method: 'DELETE'
    });
  },

  // Agenda
  listarAgendamentos(inicio, fim) {
    return this.request(`/agendamentos?inicio=${encodeURIComponent(inicio)}&fim=${encodeURIComponent(fim)}`);
  },
  criarAgendamento(payload) { return this.request('/agendamentos', { method: 'POST', body: payload }); },
  atualizarAgendamento(id, payload) {
    return this.request(`/agendamentos/${encodeURIComponent(id)}`, { method: 'PUT', body: payload });
  },
  excluirAgendamento(id) { return this.request(`/agendamentos/${encodeURIComponent(id)}`, { method: 'DELETE' }); },

  // Banco de Medicamentos
  listarMedicamentos() { return this.request('/medicamentos'); },
  criarMedicamento(payload) { return this.request('/medicamentos', { method: 'POST', body: payload }); },
  atualizarMedicamento(id, payload) { return this.request(`/medicamentos/${encodeURIComponent(id)}`, { method: 'PUT', body: payload }); },
  excluirMedicamento(id) { return this.request(`/medicamentos/${encodeURIComponent(id)}`, { method: 'DELETE' }); },

  // Documentos Emitidos (Snapshot histórico)
  listarDocumentosEmitidos(pacienteId) { return this.request(`/pacientes/${encodeURIComponent(pacienteId)}/documentos-emitidos`); },
  salvarDocumentoEmitido(pacienteId, payload) {
    return this.request(`/pacientes/${encodeURIComponent(pacienteId)}/documentos-emitidos`, { method: 'POST', body: payload });
  },

  // Anexos Privados no R2
  listarDocumentos(pacienteId) { return this.request(`/documentos?paciente_id=${encodeURIComponent(pacienteId)}`); },
  uploadDocumento(formData) { return this.request('/documentos/upload', { method: 'POST', body: formData, isFormData: true }); },
  excluirDocumento(id) { return this.request(`/documentos/${encodeURIComponent(id)}`, { method: 'DELETE' }); },
  async baixarArquivoBlob(id) {
    const token = this.getToken();
    const resp = await fetch(`${API_BASE_URL}/documentos/${encodeURIComponent(id)}/arquivo`, {
      method: 'GET',
      headers: token ? { Authorization: `Bearer ${token}` } : {}
    });
    if (!resp.ok) {
      const errJson = await resp.json().catch(() => ({}));
      throw new Error(errJson.erro || `Erro HTTP ${resp.status}`);
    }
    return resp.blob();
  }
};
