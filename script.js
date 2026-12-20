// DôPin Saúde — script.js (atualizado com Painel Master)
// ==================== ESTADO EM MEMÓRIA (ALIMENTADO PELA NUVEM) ====================
const SESSION_KEY = 'dopin_saude_session_v1';

const DEFAULT_CONFIG = {
  percentualVenda: 5,
  clinica: {
    nome: '',
    razaoSocial: '',
    cnpj: '',
    cro: '',
    telefone: '',
    email: '',
    endereco: '',
    logoR2Key: ''
  },
  dentistas: [],
  recepcionistas: [],
  especialidades: [],
  taxas: [],
  categoriasSaida: []
};

window.db = {
  dataServidor: '',
  config: structuredClone(DEFAULT_CONFIG),
  atendimentos: [],
  saidas: [],
  pagamentosDentistas: {},
  pagamentosDentistasForma: {}, // "AAAA-MM-DD_<dentistaId>" -> Dinheiro | Pix | Transferência
  caixaMovimentos: [],          // abertura / suprimento / sangria da gaveta
  funcionarios: [],             // CLT (somente Administração)
  pagamentosFuncionarios: [],
  pacientes: [],
  aprovacoes: { atendimentos: [], saidas: [], pacientes: [], edicoes: [], exclusoes: [] },
  edicoesPendentes: new Set(), // ids de lançamentos com edição aguardando a Administração
  exclusoesPendentes: new Set(), // ids de lançamentos com exclusão aguardando a Administração
  masterClinicas: []
};

window.sessaoAtual = null;
window.clinicLogoDataUrl = null;
let abasDesbloqueadas = { geral: false, config: false };
let abaPendenteSenha = null;

// ==================== UTILITÁRIOS & SEGURANÇA ====================
window.escapeHTML = (str) =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// Formatador criado uma única vez (toLocaleString cria um novo a cada chamada e pesa em listas grandes)
const FORMATADOR_BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
window.fmtBRL = (val) => FORMATADOR_BRL.format(Number(val || 0));

window.hojeISO = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().split('T')[0];
};

const getDataAtiva = () => document.getElementById('dataAtiva')?.value || window.hojeISO();

function isDataRetroativa(dataStr) {
  // Administração lança em qualquer data sem justificativa nem aprovação
  if (window.sessaoAtual?.perfil === 'Administração') return false;
  const referencia = window.db.dataServidor || window.hojeISO();
  return Boolean(dataStr && dataStr < referencia);
}

function atualizarAlertasRetroativos() {
  const retro = isDataRetroativa(getDataAtiva());
  const boxMapa = document.getElementById('boxRetroMapa');
  const inpMapa = document.getElementById('mJustificativaRetro');
  const boxSaida = document.getElementById('boxRetroSaida');
  const inpSaida = document.getElementById('sJustificativaRetro');

  if (boxMapa) boxMapa.classList.toggle('hidden', !retro);
  if (inpMapa) inpMapa.required = retro;
  if (boxSaida) boxSaida.classList.toggle('hidden', !retro);
  if (inpSaida) inpSaida.required = retro;
}

function atualizarStatusNuvem(estado, texto) {
  const badge = document.getElementById('statusConexao');
  const txt = document.getElementById('statusTexto');
  const loginBadge = document.getElementById('loginStatusBadge');
  const loginTxt = document.getElementById('loginStatusTexto');

  const classe = estado === 'erro' || estado === 'offline' ? 'offline' : 'online';
  if (badge) badge.className = `status-badge ${classe}`;
  if (txt) txt.textContent = texto;
  if (loginBadge) loginBadge.className = `status-pill-light ${classe}`;
  if (loginTxt) loginTxt.textContent = estado === 'offline' ? 'Sem conexão com a internet' : 'Sistema online';
}

// ==================== LOGO DA CLÍNICA (R2) ====================
async function carregarLogoClinica() {
  try {
    const dataUrl = await DopinAPI.buscarLogoDataUrl();
    window.clinicLogoDataUrl = dataUrl;
    aplicarLogoNaInterface();
  } catch {
    window.clinicLogoDataUrl = null;
  }
  // Versão sem as margens brancas, usada no cabeçalho dos documentos
  window.clinicLogoDocDataUrl = null;
  try {
    if (window.clinicLogoDataUrl && window.PdfDocumentos?.recortarMargensLogo) {
      window.clinicLogoDocDataUrl = await window.PdfDocumentos.recortarMargensLogo(window.clinicLogoDataUrl);
    }
  } catch {
    window.clinicLogoDocDataUrl = null;
  }
}

function aplicarLogoNaInterface() {
  const preview = document.getElementById('cfgLogoPreview');
  const placeholder = document.getElementById('cfgLogoPlaceholder');
  const headerBadge = document.getElementById('headerLogoBadge');

  if (headerBadge && window.__logoPadraoHeader === undefined && !headerBadge.classList.contains('com-logo-clinica')) {
    window.__logoPadraoHeader = headerBadge.innerHTML;
  }
  if (window.clinicLogoDataUrl) {
    if (preview) {
      preview.src = window.clinicLogoDataUrl;
      preview.classList.remove('hidden');
    }
    if (placeholder) placeholder.classList.add('hidden');
    if (headerBadge) {
      headerBadge.innerHTML = `<img src="${window.clinicLogoDataUrl}" alt="Logo da clínica" />`;
      headerBadge.classList.add('com-logo-clinica'); // mostra a logo inteira, no formato original
    }
  } else {
    if (preview) preview.classList.add('hidden');
    if (placeholder) placeholder.classList.remove('hidden');
    // Sem logo própria: volta para a logo padrão do DôPin Saúde no cabeçalho
    if (headerBadge && headerBadge.classList.contains('com-logo-clinica')) {
      if (window.__logoPadraoHeader) headerBadge.innerHTML = window.__logoPadraoHeader;
      headerBadge.classList.remove('com-logo-clinica');
    }
  }
}

// ==================== CARREGAMENTO DOS DADOS DO D1 ====================
async function carregarDadosDaNuvem() {
  atualizarStatusNuvem('carregando', 'Sincronizando...');
  window.DopinOffline?.reiniciarIndicador();
  try {
    const promessas = [
      DopinAPI.buscarDadosIniciais(),
      DopinAPI.listarPacientes().catch(() => ({ pacientes: [] }))
    ];
    if (window.sessaoAtual?.perfil === 'Administração') {
      promessas.push(DopinAPI.listarAprovacoes().catch(() => ({ atendimentos: [], saidas: [], pacientes: [] })));
      promessas.push(DopinAPI.listarFuncionarios().catch(() => ({ funcionarios: [], pagamentos: [] })));
    }

    const [res, resPac, resAprov, resFunc] = await Promise.all(promessas);
    window.db.funcionarios = resFunc?.funcionarios || [];
    window.db.pagamentosFuncionarios = resFunc?.pagamentos || [];
    window.db.dataServidor = res.data_servidor || window.hojeISO();
    window.db.pacientes = resPac.pacientes || [];
    if (resAprov) {
      window.db.aprovacoes = {
        atendimentos: resAprov.atendimentos || [],
        saidas: resAprov.saidas || [],
        pacientes: resAprov.pacientes || [],
        edicoes: resAprov.edicoes || [],
        exclusoes: resAprov.exclusoes || []
      };
    }

    const c = res.clinica || {};
    const modalidadeClinica = c.modalidade === 'consultorio' ? 'consultorio' : 'clinica';
    if (window.sessaoAtual) {
      window.sessaoAtual.modalidade = modalidadeClinica;
      // Id do próprio usuário (sessões salvas antes desta versão não o tinham)
      if (!window.sessaoAtual.usuarioId) {
        const euMesmo = (res.usuarios || []).find((u) => u.usuario === window.sessaoAtual.loginUsuario);
        if (euMesmo) window.sessaoAtual.usuarioId = euMesmo.id;
      }
      // Consultório: o login único também é o profissional dos atendimentos e da agenda
      if (modalidadeClinica === 'consultorio' && !window.sessaoAtual.dentistaId) {
        const eu = (res.usuarios || []).find((u) => u.usuario === window.sessaoAtual.loginUsuario);
        if (eu) window.sessaoAtual.dentistaId = eu.id;
      }
    }
    window.db.config = {
      percentualVenda: Number(c.percentual_venda ?? 5),
      clinica: {
        nome: c.nome || '',
        razaoSocial: c.razao_social || '',
        cnpj: c.cnpj || '',
        cro: c.cro || '',
        telefone: c.telefone || '',
        email: c.email || '',
        endereco: c.endereco || '',
        logoR2Key: c.logo_r2_key || '',
        modalidade: modalidadeClinica,
        profissionalNome: c.profissional_nome || '',
        profissionalEspecialidade: c.profissional_especialidade || ''
      },
      dentistas: (res.usuarios || []).filter(
        (u) => u.perfil === 'Profissional' || (modalidadeClinica === 'consultorio' && u.perfil === 'Administração')
      ),
      recepcionistas: (res.usuarios || []).filter((u) => u.perfil === 'Recepção'),
      // Acessos desativados: não aparecem nas listas de escolha, só nos nomes do histórico e no repasse pendente
      usuariosInativos: res.usuarios_inativos || [],
      especialidades: (res.especialidades || []).map((e) => ({
        id: e.id,
        nome: e.nome,
        percentual: Number(e.percentual || 0)
      })),
      taxas: (res.taxas || []).map((t) => ({
        id: t.codigo,
        dbId: t.id,
        nome: t.nome,
        taxa: Number(t.taxa || 0)
      })),
      categoriasSaida: (res.categoriasSaida || []).map((cat) => cat.nome)
    };

    window.db.edicoesPendentes = new Set(res.edicoes_pendentes || []);
    window.db.exclusoesPendentes = new Set(res.exclusoes_pendentes || []);
    window.db.exclusoesSaidasPendentes = new Set(res.exclusoes_saidas_pendentes || []);

    window.db.atendimentos = (res.atendimentos || []).map((a) => ({
      id: a.id,
      data: a.data,
      pacienteId: a.paciente_id,
      paciente: a.paciente_nome,
      procedimento: a.procedimento,
      espNome: a.especialidade_nome,
      formaId: a.forma_pagamento_id,
      formaNome: a.forma_pagamento_nome,
      taxaAplicada: Number(a.taxa_aplicada || 0),
      percVenda: Number(a.perc_venda || 0),
      percEspecialidade: Number(a.perc_especialidade || 0),
      valorPago: Number(a.valor_pago || 0),
      valorFinal: Number(a.valor_final || 0),
      dentistaVendaId: a.dentista_venda_id,
      comissaoVenda: Number(a.comissao_venda || 0),
      dentistaExecId: a.dentista_exec_id,
      valorExecBruto: Number(a.valor_exec_bruto || 0),
      valorExecLiquido: Number(a.valor_exec_liquido || 0),
      valorLab: Number(a.valor_lab || 0),
      comissaoExec: Number(a.comissao_exec || 0),
      comissaoTotal: Number(a.comissao_total || 0)
    }));

    window.db.saidas = (res.saidas || []).map((s) => ({
      id: s.id,
      data: s.data,
      categoria: s.categoria,
      descricaoFinal: s.descricao_final,
      dentistaId: s.dentista_id || null,
      origem: s.origem,
      valor: Number(s.valor || 0),
      obs: s.obs || '',
      vinculoTipo: s.vinculo_tipo || null // lançada automaticamente (pagamento_dentista | salario)
    }));

    window.db.pagamentosDentistas = {};
    window.db.pagamentosDentistasForma = {};
    (res.pagamentos || []).forEach((p) => {
      window.db.pagamentosDentistas[`${p.data}_${p.dentista_id}`] = Number(p.valor_pago || 0);
      if (p.forma_pagamento) window.db.pagamentosDentistasForma[`${p.data}_${p.dentista_id}`] = p.forma_pagamento;
    });

    window.db.caixaMovimentos = (res.caixaMovimentos || []).map((m) => ({
      id: m.id,
      data: m.data,
      tipo: m.tipo,
      valor: Number(m.valor || 0),
      descricao: m.descricao || ''
    }));

    if (c.logo_r2_key) await carregarLogoClinica();
    else { window.clinicLogoDataUrl = null; window.clinicLogoDocDataUrl = null; aplicarLogoNaInterface(); }
    if (window.MedicamentosModule) await window.MedicamentosModule.carregar();

    aplicarModalidade(modalidadeClinica);
    atualizarCabecalhoClinica();
    popularSelects();
    atualizarAlertasRetroativos();
    atualizarPreviewMapa();
    renderizarTudo();
    if (window.DopinOffline?.estado.usouCache) {
      // Sem internet: a tela mostra a cópia guardada neste computador
      atualizarStatusNuvem('offline', `Offline · ${window.DopinOffline.textoDadosDe()}`);
    } else {
      atualizarStatusNuvem('online', 'Conectado');
      if (window.DopinOffline?.pendentes().length) window.DopinOffline.enviarPendentes();
      window.DopinOffline?.prepararUsoOffline();
    }
  } catch (err) {
    console.error('Erro ao carregar dados da nuvem:', err);
    if (err.semRede) {
      atualizarStatusNuvem('offline', 'Offline');
      alert('Sem conexão com a internet. Os dados desta clínica ainda não foram guardados neste computador; conecte-se à internet uma vez para que o DôPin funcione sem ela depois.');
      return;
    }
    atualizarStatusNuvem('erro', 'Erro de conexão');
    if (err.status === 402) {
      // Assinatura bloqueada: o billing.js já abriu a tela de regularização
      atualizarStatusNuvem('erro', 'Assinatura');
      return;
    }
    if (String(err.message).includes('Sessão expirada') || String(err.message).includes('autorizada')) {
      encerrarSessao();
    } else {
      alert(`Não foi possível carregar os dados: ${err.message}`);
    }
  }
}

// ==================== INICIALIZAÇÃO ====================
document.addEventListener('DOMContentLoaded', () => {
  if (typeof lucide !== 'undefined') lucide.createIcons();

  const inputData = document.getElementById('dataAtiva');
  if (inputData) {
    inputData.value = window.hojeISO();
    inputData.addEventListener('change', () => {
      atualizarAlertasRetroativos();
      renderizarTudo();
    });
  }

  configurarLogin();
  configurarNavegacao();
  configurarModalSenha();
  configurarSeletorPacienteMapa();
  configurarFormularios();
  configurarOrdenacaoMapa();
  document.getElementById('btnCancelarEdicaoMapa')?.addEventListener('click', sairModoEdicaoMapa);
  document.getElementById('btnNovoAtendimentoMapa')?.addEventListener('click', () => {
    abrirFormMapa(true);
    setTimeout(() => document.getElementById('mPacienteBusca')?.focus(), 250);
  });
  document.getElementById('btnFecharFormMapa')?.addEventListener('click', () => {
    if (document.getElementById('cardFormMapa')?.classList.contains('modo-edicao')) sairModoEdicaoMapa();
    abrirFormMapa(false);
  });
  if (window.AgendaModule) window.AgendaModule.init();
  configurarConexao();
  if (window.ProntuarioModule) window.ProntuarioModule.init();
  if (window.MedicamentosModule) window.MedicamentosModule.init();
  if (window.FinanceiroModule) window.FinanceiroModule.init();
  configurarPainelMaster();
  if (window.MasterContaModule) window.MasterContaModule.init();
  configurarTrocaSenhaObrigatoria();
  verificarSessaoSalva();
});

function atualizarCabecalhoClinica() {
  const badge = document.getElementById('headerClinicaNome');
  if (!badge) return;
  const nomeClinica = (window.db.config.clinica?.nome || '').trim();
  if (nomeClinica) {
    badge.textContent = nomeClinica;
    badge.classList.remove('hidden');
  } else {
    badge.textContent = '';
    badge.classList.add('hidden');
  }
}

// ==================== SELETOR PESQUISÁVEL DE PACIENTE NO MAPA DIÁRIO (ITEM 13) ====================
function configurarSeletorPacienteMapa() {
  const inputBusca = document.getElementById('mPacienteBusca');
  const inputId = document.getElementById('mPacienteId');
  const dropdown = document.getElementById('mPacienteDropdown');
  const hint = document.getElementById('mPacienteHint');
  const boxNovo = document.getElementById('boxPacienteNovoMapa');
  if (!inputBusca || !inputId || !dropdown) return;

  const PU = () => window.PacienteUtils || {};

  const mostrarLista = () => {
    const termo = inputBusca.value.trim().toLowerCase();
    const termoCpf = (PU().normalizarCPF || ((x) => x))(termo);
    const verContato = PU().podeVerContato ? PU().podeVerContato() : true;
    const filtrados = (window.db.pacientes || [])
      .filter(
        (p) =>
          String(p.nome || '').toLowerCase().includes(termo) ||
          String(p.cpf || '').toLowerCase().includes(termo) ||
          (termoCpf.length >= 3 && String(p.cpf || '').replace(/\D/g, '').includes(termoCpf))
      )
      .slice(0, 15);

    let html = filtrados
      .map(
        (p) => `
          <div class="paciente-picker-item" data-id="${window.escapeHTML(p.id)}" data-nome="${window.escapeHTML(p.nome)}">
            <strong>${window.escapeHTML(p.nome)}${PU().isCadastroPendente?.(p) ? ' ' + PU().tagPendente() : ''}</strong>
            <small>${p.cpf ? `CPF: ${window.escapeHTML(p.cpf)}` : 'Sem CPF'}${verContato && p.telefone ? ` • ${window.escapeHTML(p.telefone)}` : ''}</small>
          </div>`
      )
      .join('');

    if (filtrados.length === 0) {
      html = '<div class="paciente-picker-item"><strong>Nenhum paciente encontrado</strong><small>Você pode lançar o atendimento com um cadastro provisório.</small></div>';
    }
    if (inputBusca.value.trim().length >= 2) {
      html += `
        <div class="paciente-picker-item picker-novo" data-novo="1">
          <strong>+ Paciente não cadastrado: "${window.escapeHTML(inputBusca.value.trim())}"</strong>
          <small>Lançar atendimento e criar cadastro provisório (CADASTRO PENDENTE)</small>
        </div>`;
    }
    dropdown.innerHTML = html;
    dropdown.classList.remove('hidden');
  };

  const ativarModoNovo = (ativo) => {
    inputBusca.dataset.modoNovo = ativo ? '1' : '';
    boxNovo?.classList.toggle('hidden', !ativo);
    if (!ativo && boxNovo) boxNovo.querySelectorAll('input').forEach((i) => (i.value = ''));
    if (hint) {
      hint.textContent = ativo
        ? 'Novo paciente: será criado como CADASTRO PENDENTE ao lançar.'
        : 'Selecione um paciente cadastrado da lista.';
      hint.className = ativo ? 'hint text-danger' : 'hint';
    }
  };
  window.resetarSeletorPacienteMapa = () => {
    inputId.value = '';
    ativarModoNovo(false);
    if (hint) hint.textContent = 'Selecione um paciente da lista ou lance com cadastro provisório.';
  };

  inputBusca.addEventListener('focus', mostrarLista);
  inputBusca.addEventListener('input', () => {
    inputId.value = '';
    if (hint && inputBusca.dataset.modoNovo !== '1') {
      hint.textContent = 'Selecione um paciente cadastrado da lista.';
      hint.className = 'hint';
    }
    mostrarLista();
  });

  dropdown.addEventListener('click', (e) => {
    const item = e.target.closest('.paciente-picker-item');
    if (!item) return;
    if (item.dataset.novo === '1') {
      inputId.value = '';
      dropdown.classList.add('hidden');
      ativarModoNovo(true);
      document.getElementById('mNovoCpf')?.focus();
      return;
    }
    if (!item.dataset.id) return;
    ativarModoNovo(false);
    inputId.value = item.dataset.id;
    inputBusca.value = item.dataset.nome;
    dropdown.classList.add('hidden');
    if (hint) {
      hint.textContent = '✓ Paciente vinculado com sucesso.';
      hint.className = 'hint text-success';
    }
  });

  document.getElementById('btnCancelarPacienteNovo')?.addEventListener('click', () => {
    ativarModoNovo(false);
    inputBusca.focus();
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.paciente-picker-wrap')) {
      dropdown.classList.add('hidden');
    }
  });
}

// Cria (uma única vez) o cadastro provisório do paciente digitado no Mapa Diário.
// Retorna { id, nome } ou null se o usuário cancelar.
async function obterPacienteProvisorioMapa() {
  const PU = window.PacienteUtils;
  const inputBusca = document.getElementById('mPacienteBusca');
  const nome = inputBusca.value.trim();
  const cpfDigitado = document.getElementById('mNovoCpf')?.value.trim() || '';
  const telefone = document.getElementById('mNovoTelefone')?.value.trim() || '';
  const data_nascimento = document.getElementById('mNovoNascimento')?.value || '';

  if (nome.length < 3) {
    alert('Informe o nome completo do paciente (mínimo 3 letras).');
    return null;
  }

  let cpf = '';
  if (cpfDigitado) {
    if (!PU.cpfValido(cpfDigitado)) {
      alert('CPF inválido. Corrija ou deixe em branco para completar depois.');
      return null;
    }
    cpf = PU.formatarCPF(cpfDigitado);
    const existente = PU.buscarPorCPF(cpf);
    if (existente) {
      const usar = confirm(
        `Já existe um paciente com este CPF: ${existente.nome}.\n\nNão será criado outro cadastro. Deseja lançar o atendimento para "${existente.nome}"?`
      );
      return usar ? { id: existente.id, nome: existente.nome } : null;
    }
  } else {
    const nomeNorm = nome.toLowerCase().replace(/\s+/g, ' ');
    const parecido = (window.db.pacientes || []).find((p) => String(p.nome || '').toLowerCase().replace(/\s+/g, ' ') === nomeNorm);
    if (
      parecido &&
      !confirm(`Já existe um paciente chamado "${parecido.nome}". Sem CPF não é possível confirmar se é a mesma pessoa.\n\nOK = criar NOVO cadastro provisório\nCancelar = voltar e selecionar o paciente existente na lista`)
    ) {
      return null;
    }
  }

  const payload = { nome, cpf, telefone, data_nascimento, origem_cadastro: 'mapa_diario' };
  payload.cadastro_status = PU.calcularStatusCadastro(payload);

  try {
    const res = await DopinAPI.criarPaciente(payload);
    const novo = { id: res.id, ...payload };
    window.db.pacientes = [novo, ...(window.db.pacientes || [])];
    return { id: res.id, nome };
  } catch (err) {
    if (err.status === 409 && err.dados?.paciente_id) {
      const usar = confirm(`${err.message}\n\nDeseja lançar o atendimento para o paciente já cadastrado?`);
      return usar ? { id: err.dados.paciente_id, nome: err.dados.paciente_nome || nome } : null;
    }
    throw err;
  }
}

// ==================== AUTENTICAÇÃO & PERFIS ====================
function configurarLogin() {
  // Só usuário e senha: o servidor sabe se a conta é de clínica ou consultório e qual é o perfil
  ['loginUsuario', 'loginSenha'].forEach((id) =>
    document.getElementById(id).addEventListener('input', () => document.getElementById('loginErro').classList.add('hidden')));

  document.getElementById('btnToggleLoginSenha').addEventListener('click', () => {
    const inp = document.getElementById('loginSenha');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });

  document.getElementById('formLogin').addEventListener('submit', async (e) => {
    e.preventDefault();
    const usuarioDigitado = document.getElementById('loginUsuario').value.trim();
    const senhaDigitada = document.getElementById('loginSenha').value.trim();
    const manter = document.getElementById('loginManterSessao').checked;
    const erroEl = document.getElementById('loginErro');

    if (!usuarioDigitado || !senhaDigitada) {
      erroEl.textContent = 'Preencha usuário e senha para acessar.';
      erroEl.classList.remove('hidden');
      return;
    }

    erroEl.classList.add('hidden');
    const btnSubmit = e.target.querySelector('button[type="submit"]');
    btnSubmit.disabled = true;

    try {
      const res = await DopinAPI.login(usuarioDigitado, senhaDigitada);
      DopinAPI.setToken(res.token, manter);
      const u = res.usuario;
      await iniciarSessao(
        {
          usuario: u.nome,
          loginUsuario: u.usuario,
          usuarioId: u.id,
          perfil: u.perfil,
          modalidade: u.perfil === 'SuperAdmin' ? null : (u.modalidade || 'clinica'),
          dentistaId: u.perfil === 'Profissional' || u.modalidade === 'consultorio' ? u.id : null,
          recepcaoId: u.perfil === 'Recepção' ? u.id : null,
          trocarSenha: Boolean(u.trocar_senha)
        },
        manter
      );
    } catch (err) {
      erroEl.textContent = err.message || 'Usuário ou senha incorretos.';
      erroEl.classList.remove('hidden');
    } finally {
      btnSubmit.disabled = false;
    }
  });

  document.getElementById('btnSair').addEventListener('click', () => {
    const n = window.DopinOffline?.pendentes().length || 0;
    if (n && !confirm(`Há ${n} alteração(ões) feitas sem internet que ainda não foram enviadas.\n\nElas continuam guardadas neste computador e serão enviadas quando este mesmo usuário entrar de novo com internet.\n\nSair mesmo assim?`)) return;
    encerrarSessao();
  });
}

async function verificarSessaoSalva() {
  const token = DopinAPI.getToken();
  const salvo = localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY);
  // Sessão encerrada (ex.: aba fechada sem "manter conectado"): apaga a cópia local dos dados
  if (!token || !salvo) await window.DopinOffline?.limparTudo();
  if (token && salvo) {
    try {
      const dados = JSON.parse(salvo);
      if (dados && dados.usuario && dados.perfil) {
        await iniciarSessao(dados, false);
        return;
      }
    } catch {
      // ignora
    }
  }
  mostrarTelaLogin();
}

// Entrada no sistema (login ou sessão salva): a animação cobre o carregamento dos dados
function iniciarSessao(dados, salvarNoStorage = false) {
  return comTransicao(() => iniciarSessaoInterno(dados, salvarNoStorage));
}

async function iniciarSessaoInterno(dados, salvarNoStorage = false) {
  window.sessaoAtual = dados;
  // A cópia local dos dados é de um usuário só: outro usuário entrando apaga a anterior
  await window.DopinOffline?.definirEscopo(`${dados.loginUsuario || dados.usuario}|${dados.perfil}`);
  if (salvarNoStorage) {
    localStorage.setItem(SESSION_KEY, JSON.stringify(dados));
  } else if (!localStorage.getItem(SESSION_KEY)) {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(dados));
  }

  document.getElementById('usuarioLogadoInfo').textContent =
    `${dados.usuario} (${dados.modalidade === 'consultorio' ? 'Consultório' : dados.perfil})`;

  const tabMapa = document.getElementById('navTabMapa');
  const tabAgenda = document.getElementById('navTabAgenda');
  const tabPacientes = document.getElementById('navTabPacientes');
  const tabMedicamentos = document.getElementById('navTabMedicamentos');
  const tabSaidas = document.getElementById('navTabSaidas');
  const tabCaixa = document.getElementById('navTabCaixa');
  const tabPagamentos = document.getElementById('navTabPagamentos');
  const tabAprovacoes = document.getElementById('navTabAprovacoes');
  const tabGeral = document.getElementById('navTabGeral');
  const tabConfig = document.getElementById('navTabConfig');
  const tabMasterCriar = document.getElementById('navTabMasterCriar');
  const tabMasterAssin = document.getElementById('navTabMasterAssinaturas');
  const tabMasterReset = document.getElementById('navTabMasterReset');
  const tabMasterConta = document.getElementById('navTabMasterConta');

  const cardFormMapa = document.getElementById('cardFormMapa');
  const thAcoesMapa = document.getElementById('thAcoesMapa');
  const hintMapaProf = document.getElementById('hintMapaProfissional');

  // Fluxo exclusivo do SuperAdmin (Master)
  if (dados.perfil === 'SuperAdmin') {
    [tabMapa, tabAgenda, tabPacientes, tabMedicamentos, tabSaidas, tabCaixa, tabPagamentos, tabAprovacoes, tabGeral, tabConfig]
      .forEach((t) => t?.classList.add('hidden'));
    [tabMasterCriar, tabMasterAssin, tabMasterReset, tabMasterConta].forEach((t) => t?.classList.remove('hidden'));

    document.getElementById('headerClinicaNome')?.classList.add('hidden');
    document.getElementById('loginScreen').classList.add('hidden');
    document.getElementById('appShell').classList.remove('hidden');
    await carregarDadosMaster();
    ativarAba('master-assinaturas');
    return;
  }

  [tabMasterCriar, tabMasterAssin, tabMasterReset, tabMasterConta].forEach((t) => t?.classList.add('hidden'));
  tabPacientes?.classList.remove('hidden');
  tabAgenda?.classList.remove('hidden'); // todos os perfis da clínica (Profissional vê só a própria agenda)

  if (dados.perfil === 'Profissional') {
    tabMapa.classList.remove('hidden');
    tabPagamentos.classList.remove('hidden');
    tabMedicamentos?.classList.remove('hidden');
    tabSaidas.classList.add('hidden');
    tabCaixa.classList.add('hidden');
    tabAprovacoes?.classList.add('hidden');
    tabGeral.classList.add('hidden');
    tabConfig.classList.add('hidden');

    cardFormMapa.classList.add('hidden');
    thAcoesMapa.classList.add('hidden');
    hintMapaProf.classList.remove('hidden');
    abasDesbloqueadas = { geral: false, config: false };
  } else if (dados.perfil === 'Recepção') {
    tabMapa.classList.remove('hidden');
    tabSaidas.classList.remove('hidden');
    tabCaixa.classList.remove('hidden');
    tabPagamentos.classList.add('hidden');
    tabMedicamentos?.classList.add('hidden');
    tabAprovacoes?.classList.add('hidden');
    tabGeral.classList.add('hidden');
    tabConfig.classList.add('hidden');

    cardFormMapa.classList.remove('hidden');
    thAcoesMapa.classList.remove('hidden');
    hintMapaProf.classList.add('hidden');
    abasDesbloqueadas = { geral: false, config: false };
  } else {
    tabMapa.classList.remove('hidden');
    tabSaidas.classList.remove('hidden');
    tabCaixa.classList.remove('hidden');
    tabPagamentos.classList.remove('hidden');
    tabAprovacoes?.classList.remove('hidden');
    tabMedicamentos?.classList.remove('hidden');
    tabGeral.classList.remove('hidden');
    tabConfig.classList.remove('hidden');

    cardFormMapa.classList.remove('hidden');
    thAcoesMapa.classList.remove('hidden');
    hintMapaProf.classList.add('hidden');
    abasDesbloqueadas = { geral: true, config: true };
  }

  // Botão "Novo atendimento" só para quem pode lançar; formulário começa fechado
  abrirFormMapa(false);
  sincronizarMenuAgrupado();

  if (window.FinanceiroModule) window.FinanceiroModule.aplicarPerfil(dados.perfil);
  aplicarModalidade(dados.modalidade);

  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');
  await carregarDadosDaNuvem();
  ativarAba(abaInicial());
  if (dados.trocarSenha) {
    document.getElementById('modalTrocarSenhaObrigatoria')?.classList.remove('hidden');
  }
}

// ==================== MODALIDADE: CLÍNICA x CONSULTÓRIO ====================
function isConsultorio() {
  return window.sessaoAtual?.modalidade === 'consultorio';
}

// Ajusta a interface para a modalidade da conta. No Consultório não existem recepção,
// dentistas prestadores, repasses, comissões nem aprovações: um único login faz tudo.
function aplicarModalidade(modalidade) {
  const consultorio = modalidade === 'consultorio' && window.sessaoAtual?.perfil !== 'SuperAdmin';
  document.body.classList.toggle('modo-consultorio', consultorio);
  const infoUsuario = document.getElementById('usuarioLogadoInfo');
  if (infoUsuario && window.sessaoAtual?.usuario) {
    infoUsuario.textContent = `${window.sessaoAtual.usuario} (${consultorio ? 'Consultório' : window.sessaoAtual.perfil})`;
  }

  // Textos com versão própria para o Consultório (data-txt-consultorio)
  document.querySelectorAll('[data-txt-consultorio]').forEach((el) => {
    if (el.dataset.txtClinica === undefined) el.dataset.txtClinica = el.textContent;
    el.textContent = consultorio ? el.dataset.txtConsultorio : el.dataset.txtClinica;
  });

  // Opções de select que só existem na Clínica (ex.: desconto em folha do dentista)
  document.querySelectorAll('option.so-clinica-opcao').forEach((op) => {
    op.hidden = consultorio;
    op.disabled = consultorio;
    if (consultorio && op.selected) op.parentElement.selectedIndex = 0;
  });

  const perc = document.getElementById('cfgEspPerc');
  if (perc) perc.required = !consultorio;
  const profNome = document.getElementById('cfgProfNome');
  if (profNome) profNome.required = consultorio;

  if (consultorio) carregarLogoPadraoDopin();
  window.ConsultorioModule?.aplicar(consultorio);
  if (consultorio) {
    const ativa = document.querySelector('.tab-btn.active');
    const permitidas = ['agenda', 'pacientes', 'resumo', 'config'];
    if (ativa && !permitidas.includes(ativa.dataset.tab)) {
      // Só troca a aba visível; os dados são renderizados no carregamento seguinte
      const inicial = abaInicial();
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === inicial && !b.dataset.visao));
      document.querySelectorAll('.tab-content').forEach((sec) => sec.classList.toggle('active', sec.id === `tab-${inicial}`));
    }
  }

  if (consultorio && window.sessaoAtual?.perfil === 'Administração') {
    document.getElementById('navTabPagamentos')?.classList.add('hidden');
    document.getElementById('navTabAprovacoes')?.classList.add('hidden');
    const ativa = document.querySelector('.tab-btn.active');
    if (ativa && ['pagamentos', 'aprovacoes'].includes(ativa.dataset.tab)) ativarAba(abaInicial());
  }
  sincronizarMenuAgrupado();
}

// Logo padrão do DôPin (data URL) para os documentos do Consultório sem logo própria
async function carregarLogoPadraoDopin() {
  if (window.logoPadraoDopinDataUrl) return;
  try {
    const blob = await (await fetch('icon-192.png')).blob();
    window.logoPadraoDopinDataUrl = await new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.onerror = rej;
      r.readAsDataURL(blob);
    });
  } catch {
    window.logoPadraoDopinDataUrl = '';
  }
}

function encerrarSessao() {
  window.sessaoAtual = null;
  window.AgendaModule?.limpar();
  window.BillingModule?.limpar();
  window.ConsultorioModule?.limpar();
  if (document.getElementById('mEditId')?.value) sairModoEdicaoMapa();
  window.clinicLogoDataUrl = null;
  window.clinicLogoDocDataUrl = null;
  aplicarModalidade('clinica');
  abasDesbloqueadas = { geral: false, config: false };
  DopinAPI.limparToken();
  window.DopinOffline?.limparTudo();
  localStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(SESSION_KEY);
  document.getElementById('loginSenha').value = '';
  mostrarTelaLogin();
}

function mostrarTelaLogin() {
  document.getElementById('appShell').classList.add('hidden');
  document.getElementById('loginScreen').classList.remove('hidden');
}

// ==================== CONEXÃO & NAVEGAÇÃO ====================
function configurarConexao() {
  const atualizarRede = () => {
    if (!navigator.onLine) {
      const txt = window.DopinOffline?.estado.usouCache ? `Offline · ${window.DopinOffline.textoDadosDe()}` : 'Offline';
      atualizarStatusNuvem('offline', txt);
      return;
    }
    atualizarStatusNuvem('online', 'Conectado');
  };
  window.addEventListener('online', () => {
    atualizarRede();
    // A internet voltou: se a tela estava com a cópia local, busca os dados atualizados
    const sessao = window.sessaoAtual;
    if (sessao && sessao.perfil !== 'SuperAdmin' && window.DopinOffline?.estado.usouCache) carregarDadosDaNuvem();
  });
  window.addEventListener('offline', atualizarRede);

  // Selo de conexão: mostra quantas alterações feitas sem internet esperam envio; clique abre a lista
  const badge = document.getElementById('statusConexao');
  const abrirPainelOffline = () => { if (window.sessaoAtual) window.DopinOffline?.abrirPainel(); };
  badge?.addEventListener('click', abrirPainelOffline);
  badge?.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrirPainelOffline(); } });
  const atualizarPendencias = () => {
    const el = document.getElementById('statusPendencias');
    const off = window.DopinOffline;
    if (!el || !off) return;
    const n = off.pendentes().length;
    const f = off.falhas().length;
    el.classList.toggle('hidden', !n && !f);
    el.classList.toggle('falha', f > 0);
    el.textContent = f ? `${f} não enviada${f > 1 ? 's' : ''}` : `${n} aguardando envio`;
  };
  window.DopinOffline?.aoMudar(atualizarPendencias);
  atualizarPendencias();

  // Alterações feitas sem internet chegaram à nuvem: recarrega os dados da tela
  window.addEventListener('dopin:sincronizado', () => {
    const sessao = window.sessaoAtual;
    if (sessao && sessao.perfil !== 'SuperAdmin') carregarDadosDaNuvem();
  });
  document.getElementById('btnSincronizar').addEventListener('click', async () => {
    if (!window.sessaoAtual) return;
    await comTransicao(() => (window.sessaoAtual.perfil === 'SuperAdmin' ? carregarDadosMaster() : carregarDadosDaNuvem()));
  });
  atualizarRede();
}

function configurarNavegacao() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      if (!target) return; // botões de grupo (ex.: Financeiro) têm o próprio clique
      const isProtected = btn.dataset.protected === 'true';
      if (isProtected && !abasDesbloqueadas[target]) {
        abaPendenteSenha = target;
        comTransicao(() => abrirModalSenha());
        return;
      }
      comTransicao(() => {
        ativarAba(target);
        // Consultório: "Pacientes" e "Prontuários" são visões da mesma aba
        if (target === 'pacientes' && isConsultorio()) window.ConsultorioModule?.definirVisaoPacientes(btn.dataset.visao || '');
        window.CelularModule?.sincronizar();
      });
    });
  });

  document.getElementById('btnBloquearGeral')?.addEventListener('click', () => {
    abasDesbloqueadas.geral = false;
    comTransicao(() => ativarAba(abaInicial()));
  });

  document.getElementById('btnBloquearConfig')?.addEventListener('click', () => {
    abasDesbloqueadas.config = false;
    comTransicao(() => ativarAba(abaInicial()));
  });
}

// Primeira tela após o login (o Consultório não tem Mapa Diário)
function abaInicial() {
  return window.ConsultorioModule && isConsultorio() ? window.ConsultorioModule.abaInicial() : 'mapa';
}

// Transição DôPin entre o clique e a tela pronta (transicao.js). Sem o módulo, executa direto.
function comTransicao(fn) {
  return window.DopinTransicao ? window.DopinTransicao.executar(fn) : Promise.resolve().then(fn);
}

// ---------- Configurações em subabas ----------
// Cada card de Configurações tem data-cfg-sub; a seção mostra só os da subaba escolhida.
// Subaba sem nenhum card disponível para o perfil/modalidade some da barra.
let subabaConfig = 'clinica';
const navDisponivel = (id) => {
  const b = document.getElementById(id);
  return !!b && !b.classList.contains('hidden');
};
function cardConfigDisponivel(card) {
  if (card.classList.contains('hidden')) return false;
  const consultorio = document.body.classList.contains('modo-consultorio');
  if (consultorio && card.classList.contains('so-clinica')) return false;
  if (!consultorio && card.classList.contains('so-consultorio')) return false;
  return true;
}
function aplicarSubabaConfig(sub) {
  const sec = document.getElementById('tab-config');
  if (!sec) return;
  const consultorio = document.body.classList.contains('modo-consultorio');
  const disponiveis = new Set(
    [...sec.querySelectorAll('[data-cfg-sub]')].filter(cardConfigDisponivel).map((c) => c.dataset.cfgSub)
  );
  // Na clínica o Banco de Medicamentos tem tela própria, aberta pela subaba "Medicamentos"
  if (!consultorio && navDisponivel('navTabMedicamentos')) disponiveis.add('medicamentos');
  const botoes = [...document.querySelectorAll('.config-subabas [data-cfg-aba]')];
  botoes.forEach((b) => b.classList.toggle('hidden', !disponiveis.has(b.dataset.cfgAba)));
  if (sub) subabaConfig = sub;
  if (!consultorio && subabaConfig === 'medicamentos') subabaConfig = 'clinica';
  if (!disponiveis.has(subabaConfig)) subabaConfig = botoes.map((b) => b.dataset.cfgAba).find((k) => disponiveis.has(k)) || 'clinica';
  sec.dataset.cfgAba = subabaConfig;
  botoes.forEach((b) => {
    const ativo = b.dataset.cfgAba === subabaConfig;
    b.classList.toggle('active', ativo);
    b.setAttribute('aria-selected', ativo ? 'true' : 'false');
  });
}
window.abrirSubabaConfig = function (sub) {
  aplicarSubabaConfig(sub);
  if (!document.getElementById('tab-config')?.classList.contains('active')) document.getElementById('navTabConfig')?.click();
};
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('.config-subabas [data-cfg-aba]');
  if (!b) return;
  if (b.dataset.cfgAba === 'medicamentos' && !document.body.classList.contains('modo-consultorio')) {
    document.getElementById('navTabMedicamentos')?.click();
    return;
  }
  window.abrirSubabaConfig(b.dataset.cfgAba);
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

// ---------- Menu agrupado: Financeiro reúne Caixa, Saídas, Pagamento Dentista e Geral ----------
// Os botões originais continuam existindo (escondidos com .agrupada) e são eles que abrem cada tela,
// então permissões, senha da aba Geral e renderização seguem exatamente o mesmo caminho.
const ABAS_FINANCEIRO = [
  ['caixa', 'navTabCaixa', 'Diário de Caixa'],
  ['saidas', 'navTabSaidas', 'Saídas'],
  ['pagamentos', 'navTabPagamentos', 'Pagamento Dentista'],
  ['geral', 'navTabGeral', 'Geral (Anual)'],
];
const ABAS_COM_DATA = ['mapa', 'saidas', 'caixa', 'pagamentos', 'resumo'];
let ultimaAbaFinanceiro = 'caixa';

(function montarMenuAgrupado() {
  ABAS_FINANCEIRO.forEach(([tab]) => {
    const sec = document.getElementById(`tab-${tab}`);
    if (!sec) return;
    const barra = document.createElement('div');
    barra.className = 'caixa-modo subabas-financeiro no-print';
    barra.setAttribute('role', 'tablist');
    barra.setAttribute('aria-label', 'Financeiro');
    barra.innerHTML = ABAS_FINANCEIRO
      .map(([k, , rotulo]) => `<button type="button" class="caixa-modo-btn" data-fin-aba="${k}">${rotulo}</button>`)
      .join('');
    sec.prepend(barra);
  });
  // Banco de Medicamentos (clínica) mostra a mesma barra de Configurações
  const secMed = document.getElementById('tab-medicamentos');
  const barraCfg = document.getElementById('cfgSubabas');
  if (secMed && barraCfg) {
    const copia = barraCfg.cloneNode(true);
    copia.id = 'cfgSubabasMed';
    copia.classList.add('hidden');
    secMed.prepend(copia);
  }
})();

document.addEventListener('click', (e) => {
  const sub = e.target.closest?.('.subabas-financeiro [data-fin-aba]');
  const grupo = e.target.closest?.('#navTabFinanceiro');
  if (!sub && !grupo) return;
  let alvo = sub ? sub.dataset.finAba : ultimaAbaFinanceiro;
  const item = (k) => ABAS_FINANCEIRO.find(([x]) => x === k);
  if (!item(alvo) || !navDisponivel(item(alvo)[1])) alvo = (ABAS_FINANCEIRO.find(([, id]) => navDisponivel(id)) || [])[0];
  if (!alvo) return;
  document.getElementById(item(alvo)[1])?.click();
});

function sincronizarMenuAgrupado() {
  const ativa = document.querySelector('.tab-content.active')?.id?.replace('tab-', '') || '';
  const fin = ABAS_FINANCEIRO.find(([k]) => k === ativa);
  if (fin) ultimaAbaFinanceiro = fin[0];
  const btnFin = document.getElementById('navTabFinanceiro');
  if (btnFin) {
    btnFin.classList.toggle('hidden', !ABAS_FINANCEIRO.some(([, id]) => navDisponivel(id)));
    btnFin.classList.toggle('active', !!fin);
  }
  document.querySelectorAll('.subabas-financeiro [data-fin-aba]').forEach((b) => {
    const [, id] = ABAS_FINANCEIRO.find(([k]) => k === b.dataset.finAba);
    b.classList.toggle('hidden', !navDisponivel(id));
    b.classList.toggle('active', b.dataset.finAba === ativa);
    b.setAttribute('aria-selected', b.dataset.finAba === ativa ? 'true' : 'false');
  });
  // Medicamentos fica dentro de Configurações para quem tem Configurações; sem ela, mantém botão próprio
  const cfgOk = navDisponivel('navTabConfig');
  document.getElementById('navTabMedicamentos')?.classList.toggle('agrupada', cfgOk);
  document.getElementById('cfgSubabasMed')?.classList.toggle('hidden', !cfgOk);
  if (ativa === 'medicamentos' && cfgOk) {
    aplicarSubabaConfig();
    document.getElementById('navTabConfig')?.classList.add('active');
    document.querySelectorAll('#cfgSubabasMed [data-cfg-aba]').forEach((b) => {
      b.classList.toggle('active', b.dataset.cfgAba === 'medicamentos');
      b.setAttribute('aria-selected', b.dataset.cfgAba === 'medicamentos' ? 'true' : 'false');
    });
  }
  // A data do topo só aparece nas telas que usam a data
  document.querySelector('.date-picker-box')?.classList.toggle('fora-de-uso', !ABAS_COM_DATA.includes(ativa));
  window.CelularModule?.sincronizar();
}

function ativarAba(tabName) {
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName && !b.dataset.visao));
  document.querySelectorAll('.tab-content').forEach((s) => s.classList.toggle('active', s.id === `tab-${tabName}`));
  renderizarTudo();
  if (tabName === 'config') aplicarSubabaConfig();
  sincronizarMenuAgrupado();
  if (tabName === 'pacientes') window.ConsultorioModule?.marcarNav();
  if (tabName === 'resumo' && window.ConsultorioModule) window.ConsultorioModule.aoAtivarResumo();
  if (tabName === 'agenda' && window.AgendaModule) window.AgendaModule.aoAtivar();
  if (tabName === 'master-conta' && window.MasterContaModule) window.MasterContaModule.carregar();
}

function configurarModalSenha() {
  const modal = document.getElementById('modalSenha');
  const input = document.getElementById('inputSenhaAcesso');
  const erro = document.getElementById('erroSenha');

  const validar = async () => {
    const senhaDigitada = input.value.trim();
    if (!window.sessaoAtual?.loginUsuario || !senhaDigitada) {
      erro.classList.remove('hidden');
      return;
    }
    try {
      await DopinAPI.login(window.sessaoAtual.loginUsuario, senhaDigitada);
      abasDesbloqueadas[abaPendenteSenha] = true;
      modal.classList.add('hidden');
      erro.classList.add('hidden');
      input.value = '';
      comTransicao(() => ativarAba(abaPendenteSenha));
    } catch {
      erro.classList.remove('hidden');
    }
  };

  document.getElementById('btnConfirmarSenha').addEventListener('click', validar);
  input.addEventListener('keypress', (e) => { if (e.key === 'Enter') validar(); });
  document.getElementById('btnCancelarSenha').addEventListener('click', () => {
    modal.classList.add('hidden');
    erro.classList.add('hidden');
    input.value = '';
  });
}

function abrirModalSenha() {
  const modal = document.getElementById('modalSenha');
  modal.classList.remove('hidden');
  setTimeout(() => document.getElementById('inputSenhaAcesso').focus(), 50);
}

// ==================== LISTAS SUSPENSAS E CÁLCULOS (COM EXCEÇÃO ORTO) ====================
function popularSelects() {
  const opcoesDentistas = window.db.config.dentistas
    .map((dent) => `<option value="${window.escapeHTML(dent.id)}">${window.escapeHTML(dent.nome)}</option>`)
    .join('');
  // Consultório: o próprio profissional é vendedor e executor (sem opção "Ausente")
  const dentistasComAusente = isConsultorio()
    ? opcoesDentistas
    : `<option value="AUSENTE">Ausente (Sem comissão)</option>${opcoesDentistas}`;

  document.getElementById('mDentistaVenda').innerHTML = dentistasComAusente;
  document.getElementById('mDentistaExec').innerHTML = dentistasComAusente;
  document.getElementById('sDentista').innerHTML =
    `<option value="">-- Nenhum (Despesa Geral) --</option>${window.db.config.dentistas
      .map((dent) => `<option value="${window.escapeHTML(dent.id)}">${window.escapeHTML(dent.nome)}</option>`)
      .join('')}`;

  document.getElementById('mEspecialidade').innerHTML = window.db.config.especialidades
    .map((esp) => `<option value="${window.escapeHTML(esp.nome)}">${window.escapeHTML(esp.nome)}</option>`)
    .join('');

  document.getElementById('mFormaPagamento').innerHTML = window.db.config.taxas
    .map((tx) => `<option value="${window.escapeHTML(tx.id)}">${window.escapeHTML(tx.nome)} (-${tx.taxa}%)</option>`)
    .join('');

  document.getElementById('sDescricao').innerHTML = window.db.config.categoriasSaida
    .map((cat) => `<option value="${window.escapeHTML(cat)}">${window.escapeHTML(cat)}</option>`)
    .join('');

  const selectAno = document.getElementById('filtroAno');
  if (selectAno && selectAno.options.length === 0) {
    const anoCorrente = new Date().getFullYear();
    const anosOpcoes = [];
    for (let y = anoCorrente; y >= anoCorrente - 3; y--) {
      anosOpcoes.push(`<option value="${y}">${y}</option>`);
    }
    selectAno.innerHTML = anosOpcoes.join('');
    selectAno.addEventListener('change', renderizarGeral);
  }
}

function calcularValoresMapa() {
  const espNome = document.getElementById('mEspecialidade').value;
  const formaId = document.getElementById('mFormaPagamento').value;
  const valorPago = Number(document.getElementById('mValorPago').value) || 0;
  const valorExecBruto = Number(document.getElementById('mValorExecBruto').value) || 0;
  const valorLab = Number(document.getElementById('mValorLab').value) || 0;

  let espItem = window.db.config.especialidades.find((item) => item.nome === espNome) || { percentual: 0 };
  let formaItem = window.db.config.taxas.find((item) => item.id === formaId) || { taxa: 0, nome: '' };
  let percVenda = Number(window.db.config.percentualVenda ?? 5);
  // Edição: mantém a taxa e os percentuais gravados no dia do lançamento (o servidor faz o mesmo);
  // só usa os atuais se a forma de pagamento ou a especialidade for trocada
  const editId = document.getElementById('mEditId')?.value;
  const original = editId ? window.db.atendimentos.find((a) => a.id === editId) : null;
  if (original) {
    percVenda = original.percVenda;
    if (original.formaId === formaId) formaItem = { ...formaItem, taxa: original.taxaAplicada };
    if (original.espNome === espNome) espItem = { ...espItem, percentual: original.percEspecialidade };
  }

  const dentVendaId = document.getElementById('mDentistaVenda')?.value || '';
  const dentExecId = document.getElementById('mDentistaExec')?.value || '';

  const fatorLiquido = 1 - formaItem.taxa / 100;
  const valorFinal = valorPago * fatorLiquido;
  const comissaoVenda = dentVendaId === 'AUSENTE' ? 0 : valorFinal * (percVenda / 100);

  // Exceção da Ortodontia (Item 11): ORTO não sofre desconto de maquineta na comissão de execução
  const espNorm = String(espNome || '').trim().toUpperCase();
  const isOrto = espNorm === 'ORTO' || espNorm === 'ORTODONTIA';
  const valorExecLiquido = isOrto ? valorExecBruto : valorExecBruto * fatorLiquido;
  const baseLiquidaExec = Math.max(0, valorExecLiquido - valorLab);
  const comissaoExec = dentExecId === 'AUSENTE' ? 0 : baseLiquidaExec * (espItem.percentual / 100);

  return {
    espNome,
    isOrto,
    formaId,
    formaNome: formaItem.nome,
    taxaAplicada: formaItem.taxa,
    percVenda,
    percEspecialidade: espItem.percentual,
    valorPago,
    valorFinal,
    comissaoVenda,
    valorExecBruto,
    valorExecLiquido,
    valorLab,
    comissaoExec,
    comissaoTotal: comissaoVenda + comissaoExec
  };
}

function atualizarPreviewMapa() {
  const resumo = calcularValoresMapa();
  document.getElementById('prevValorFinal').textContent = window.fmtBRL(resumo.valorFinal);
  document.getElementById('prevComVenda').textContent = window.fmtBRL(resumo.comissaoVenda);
  document.getElementById('prevExecLiq').textContent = window.fmtBRL(resumo.valorExecLiquido);
  document.getElementById('prevComExec').textContent = window.fmtBRL(resumo.comissaoExec);
  document.getElementById('prevComTotal').textContent = window.fmtBRL(resumo.comissaoTotal);
  document.getElementById('prevOrtoTag')?.classList.toggle('hidden', !resumo.isOrto);
}

// ==================== EVENTOS DOS FORMULÁRIOS ====================
function configurarFormularios() {
  const campoPago = document.getElementById('mValorPago');
  const campoExec = document.getElementById('mValorExecBruto');

  campoPago.addEventListener('input', () => {
    if (!campoExec.dataset.editadoManualmente) campoExec.value = campoPago.value;
    atualizarPreviewMapa();
  });

  campoExec.addEventListener('input', () => {
    campoExec.dataset.editadoManualmente = 'true';
    atualizarPreviewMapa();
  });

  ['mEspecialidade', 'mFormaPagamento', 'mValorLab', 'mDentistaVenda', 'mDentistaExec'].forEach((campoId) => {
    const el = document.getElementById(campoId);
    el.addEventListener('change', atualizarPreviewMapa);
    el.addEventListener('input', atualizarPreviewMapa);
  });

  document.getElementById('formMapa').addEventListener('submit', async (evento) => {
    evento.preventDefault();
    if (window.sessaoAtual?.perfil === 'Profissional') return;

    let pacienteId = document.getElementById('mPacienteId').value;
    let pacienteNome = document.getElementById('mPacienteBusca').value.trim();
    const modoNovo = document.getElementById('mPacienteBusca').dataset.modoNovo === '1';
    if (!pacienteId && !modoNovo) {
      alert('Selecione um paciente cadastrado na lista, ou escolha "+ Paciente não cadastrado" para lançar com cadastro provisório.');
      return;
    }

    const dentVenda = document.getElementById('mDentistaVenda').value;
    const dentExec = document.getElementById('mDentistaExec').value;
    if (!dentVenda || !dentExec) {
      alert('Cadastre pelo menos um dentista na aba Configurações antes de lançar atendimentos.');
      return;
    }

    const editId = document.getElementById('mEditId').value;
    const dataAtiva = getDataAtiva();
    const justificativaRetroativa = document.getElementById('mJustificativaRetro')?.value.trim() || '';
    // Na edição a data do lançamento não muda, então a regra de retroativo não se aplica
    if (!editId && isDataRetroativa(dataAtiva) && !justificativaRetroativa) {
      alert('Informe a justificativa para lançamento em data retroativa.');
      return;
    }

    if (!pacienteId && modoNovo) {
      try {
        const prov = await obterPacienteProvisorioMapa();
        if (!prov) return;
        pacienteId = prov.id;
        pacienteNome = prov.nome;
        // Guarda o id: se o lançamento falhar, uma nova tentativa reutiliza o mesmo cadastro
        document.getElementById('mPacienteId').value = pacienteId;
        document.getElementById('mPacienteBusca').value = pacienteNome;
        window.resetarSeletorPacienteMapa?.();
        document.getElementById('mPacienteId').value = pacienteId;
        if (window.ProntuarioModule) window.ProntuarioModule.renderizarListaPacientes();
      } catch (err) {
        alert(`Erro ao criar cadastro provisório do paciente: ${err.message}`);
        return;
      }
    }

    if (editId) {
      await salvarEdicaoAtendimento(editId, {
        pacienteId,
        procedimento: document.getElementById('mProcedimento').value.trim(),
        dentistaVendaId: dentVenda,
        dentistaExecId: dentExec,
        ...calcularValoresMapa()
      });
      return;
    }

    const valores = calcularValoresMapa();
    const registroAtendimento = {
      data: dataAtiva,
      pacienteId,
      paciente: pacienteNome,
      procedimento: document.getElementById('mProcedimento').value.trim(),
      dentistaVendaId: dentVenda,
      dentistaExecId: dentExec,
      justificativaRetroativa,
      ...valores
    };

    try {
      const res = await DopinAPI.criarAtendimento(registroAtendimento);
      evento.target.reset();
      document.getElementById('mPacienteId').value = '';
      window.resetarSeletorPacienteMapa?.();
      document.getElementById('mValorLab').value = '0';
      delete campoExec.dataset.editadoManualmente;
      atualizarPreviewMapa();

      if (res.status_aprovacao === 'pendente') {
        alert('Lançamento retroativo enviado para APROVAÇÃO ADMINISTRATIVA. Ele entrará nos cálculos somente após aprovado.');
        await carregarDadosDaNuvem();
      } else {
        // Valores oficiais calculados pelo servidor (taxas e percentuais do banco)
        window.db.atendimentos.unshift({
          id: res.id,
          ...registroAtendimento,
          valorFinal: Number(res.valorFinal ?? registroAtendimento.valorFinal),
          comissaoVenda: Number(res.comissaoVenda ?? registroAtendimento.comissaoVenda),
          valorExecLiquido: Number(res.valorExecLiquido ?? registroAtendimento.valorExecLiquido),
          comissaoExec: Number(res.comissaoExec ?? registroAtendimento.comissaoExec),
          comissaoTotal: Number(res.comissaoTotal ?? registroAtendimento.comissaoTotal)
        });
        renderizarTudo();
      }
    } catch (err) {
      alert(`Erro ao salvar atendimento: ${err.message}`);
    }
  });

  const selectSaida = document.getElementById('sDescricao');
  const selectDentistaSaida = document.getElementById('sDentista');
  const inputOutrosTexto = document.getElementById('sOutrosTexto');

  const atualizarCamposSaida = () => {
    const escolha = selectSaida.value;
    const isOutros = escolha === 'OUTROS';
    const isPagDentista = escolha === 'PAG. DENTISTAS';
    document.getElementById('boxOutros').classList.toggle('hidden', !isOutros);
    document.getElementById('boxDentistaDesconto').classList.toggle('hidden', !isPagDentista);
    if (inputOutrosTexto) inputOutrosTexto.required = isOutros;
    if (selectDentistaSaida) selectDentistaSaida.required = isPagDentista;
  };
  selectSaida.addEventListener('change', atualizarCamposSaida);

  // Saídas: lista primeiro, formulário completo no botão "Nova saída"
  const abrirFormSaida = (abrir) => {
    const card = document.getElementById('cardFormSaida');
    if (!card) return;
    card.classList.toggle('fechado', !abrir);
    document.getElementById('saidaBarraNova')?.classList.toggle('hidden', abrir);
    if (abrir) setTimeout(() => card.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  };
  document.getElementById('btnNovaSaida')?.addEventListener('click', () => {
    abrirFormSaida(true);
    setTimeout(() => document.getElementById('sDescricao')?.focus(), 250);
  });
  document.getElementById('btnFecharFormSaida')?.addEventListener('click', () => abrirFormSaida(false));

  document.getElementById('formSaidas').addEventListener('submit', async (evento) => {
    evento.preventDefault();
    const categoria = selectSaida.value;
    const textoOutros = inputOutrosTexto.value.trim();
    const dentistaId = selectDentistaSaida.value;
    const dataAtiva = getDataAtiva();
    const justificativaRetroativa = document.getElementById('sJustificativaRetro')?.value.trim() || '';

    if (isDataRetroativa(dataAtiva) && !justificativaRetroativa) {
      alert('Informe a justificativa para saída em data retroativa.');
      return;
    }
    if (!(Number(document.getElementById('sValor').value) > 0)) {
      alert('Informe um valor maior que zero para a saída.');
      document.getElementById('sValor').focus();
      return;
    }

    const registroSaida = {
      data: dataAtiva,
      categoria,
      descricaoFinal: categoria === 'OUTROS' && textoOutros ? `OUTROS: ${textoOutros}` : categoria,
      dentistaId: dentistaId || null,
      origem: document.getElementById('sOrigem').value,
      valor: Number(document.getElementById('sValor').value) || 0,
      obs: document.getElementById('sObs').value.trim(),
      justificativaRetroativa
    };

    try {
      const res = await DopinAPI.criarSaida(registroSaida);
      evento.target.reset();
      atualizarCamposSaida();
      if (res.status_aprovacao === 'pendente') {
        alert('Saída retroativa enviada para APROVAÇÃO ADMINISTRATIVA.');
        await carregarDadosDaNuvem();
      } else {
        window.db.saidas.unshift({ id: res.id, ...registroSaida });
        renderizarTudo();
      }
    } catch (err) {
      alert(`Erro ao salvar saída: ${err.message}`);
    }
  });

  document.getElementById('btnAtualizarAprovacoes')?.addEventListener('click', carregarDadosDaNuvem);

  // Upload de Logo da Clínica (R2)
  document.getElementById('formUploadLogo')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const arq = document.getElementById('cfgLogoArquivo')?.files?.[0];
    if (!arq) return;
    const btn = document.getElementById('btnEnviarLogo');
    btn.disabled = true;
    btn.textContent = 'Enviando...';
    try {
      const fd = new FormData();
      fd.append('logo', arq);
      await DopinAPI.uploadLogo(fd);
      await carregarLogoClinica();
      e.target.reset();
      alert('Logomarca atualizada com sucesso!');
    } catch (err) {
      alert(`Erro ao enviar logo: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i data-lucide="image"></i> Enviar Logo';
      if (typeof lucide !== 'undefined') lucide.createIcons();
    }
  });

  // Dados da Clínica
  document.getElementById('formDadosClinica').addEventListener('submit', async (evento) => {
    evento.preventDefault();
    const dadosClinica = {
      nome: document.getElementById('cfgClinicaNome').value.trim(),
      razaoSocial: document.getElementById('cfgClinicaRazao').value.trim(),
      cnpj: document.getElementById('cfgClinicaCnpj').value.trim(),
      cro: document.getElementById('cfgClinicaCro').value.trim(),
      telefone: document.getElementById('cfgClinicaTelefone').value.trim(),
      email: document.getElementById('cfgClinicaEmail').value.trim(),
      endereco: document.getElementById('cfgClinicaEndereco').value.trim()
    };
    if (isConsultorio()) {
      dadosClinica.profissionalNome = document.getElementById('cfgProfNome').value.trim();
      dadosClinica.profissionalEspecialidade = document.getElementById('cfgProfEspecialidade').value.trim();
    }
    try {
      await DopinAPI.salvarClinica(dadosClinica);
      window.db.config.clinica = { ...window.db.config.clinica, ...dadosClinica };
      atualizarCabecalhoClinica();
      alert(isConsultorio() ? 'Perfil profissional salvo com sucesso!' : 'Dados da clínica salvos com sucesso!');
    } catch (err) {
      alert(`Erro ao salvar: ${err.message}`);
    }
  });

  // Alterar Senha Administrativa (Item 15)
  document.getElementById('formAlterarSenha')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const senha_atual = document.getElementById('cfgSenhaAtual').value;
    const nova_senha = document.getElementById('cfgNovaSenha').value;
    const confirmacao_senha = document.getElementById('cfgConfirmaSenha').value;
    if (nova_senha !== confirmacao_senha) {
      alert('A nova senha e a confirmação não coincidem.');
      return;
    }
    const btn = document.getElementById('btnAlterarSenha');
    btn.disabled = true;
    try {
      await DopinAPI.alterarSenha({ senha_atual, nova_senha, confirmacao_senha });
      e.target.reset();
      alert('Senha alterada com sucesso!');
    } catch (err) {
      alert(`Erro ao alterar senha: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('formAddDentista').addEventListener('submit', async (evento) => {
    evento.preventDefault();
    const nome = document.getElementById('cfgDentistaNome').value.trim();
    const usuario = document.getElementById('cfgDentistaUsuario').value.trim().toLowerCase();
    const senha = document.getElementById('cfgDentistaSenha').value.trim();
    if (!nome || !usuario || !senha) return;
    try {
      await DopinAPI.criarUsuario({ nome, usuario, senha, perfil: 'Profissional' });
      evento.target.reset();
      await carregarDadosDaNuvem();
    } catch (err) {
      alert(`Erro ao adicionar dentista: ${err.message}`);
    }
  });

  document.getElementById('formAddRecepcao').addEventListener('submit', async (evento) => {
    evento.preventDefault();
    const nome = document.getElementById('cfgRecepcaoNome').value.trim();
    const usuario = document.getElementById('cfgRecepcaoUsuario').value.trim().toLowerCase();
    const senha = document.getElementById('cfgRecepcaoSenha').value.trim();
    if (!nome || !usuario || !senha) return;
    try {
      await DopinAPI.criarUsuario({ nome, usuario, senha, perfil: 'Recepção' });
      evento.target.reset();
      await carregarDadosDaNuvem();
    } catch (err) {
      alert(`Erro ao adicionar acesso da recepção: ${err.message}`);
    }
  });

  document.getElementById('formAddEspecialidade')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nome = document.getElementById('cfgEspNome').value.trim().toUpperCase();
    const percentual = Number(document.getElementById('cfgEspPerc').value) || 0;
    if (!nome) return;
    try {
      await DopinAPI.criarEspecialidade({ nome, percentual });
      e.target.reset();
      await carregarDadosDaNuvem();
    } catch (err) {
      alert(`Erro ao adicionar especialidade: ${err.message}`);
    }
  });

  document.getElementById('btnSalvarComissaoVenda').addEventListener('click', async () => {
    const novoPerc = Number(document.getElementById('cfgComissaoVenda').value);
    const percentualVenda = Number.isNaN(novoPerc) || novoPerc < 0 ? 0 : novoPerc;
    try {
      await DopinAPI.salvarClinica({ ...window.db.config.clinica, percentualVenda });
      window.db.config.percentualVenda = percentualVenda;
      atualizarPreviewMapa();
      alert(`Comissão de venda atualizada para ${percentualVenda}%!`);
    } catch (err) {
      alert(`Erro ao atualizar comissão: ${err.message}`);
    }
  });
}

// ==================== RENDERIZAÇÃO GERAL ====================
// Desempenho: só a aba aberta é redesenhada (ao trocar de aba, ativarAba chama esta função de novo).
// Aprovações (contador do menu), Configuração (logo do cabeçalho) e alertas de salário continuam sempre.
function abaAberta(nome) {
  return Boolean(document.getElementById(`tab-${nome}`)?.classList.contains('active'));
}

function renderizarTudo() {
  if (abaAberta('mapa')) renderizarMapa();
  if (window.ProntuarioModule) window.ProntuarioModule.renderizarListaPacientes(); // só desenha com a aba aberta
  if (abaAberta('saidas')) renderizarSaidas();
  if (abaAberta('caixa')) renderizarDiarioCaixa();
  if (abaAberta('pagamentos')) renderizarPagamentosDentistas();
  renderizarAprovacoes();
  if (abaAberta('resumo')) window.ConsultorioModule?.renderizarResumo();
  if (abasDesbloqueadas.geral && abaAberta('geral')) renderizarGeral();
  if (abasDesbloqueadas.config) renderizarConfig();
  if (window.FinanceiroModule) window.FinanceiroModule.renderizarAlertasSalarios();
}

// Dentistas ativos + desativados que têm movimento nos lançamentos informados (relatórios do período)
function dentistasParaRelatorio(atendimentos, saidas) {
  const ids = new Set();
  (atendimentos || []).forEach((a) => { ids.add(a.dentistaVendaId); ids.add(a.dentistaExecId); });
  (saidas || []).forEach((sd) => ids.add(sd.dentistaId));
  const inativos = (window.db.config.usuariosInativos || []).filter((u) => ids.has(u.id));
  return [...window.db.config.dentistas, ...inativos];
}

function nomeDentista(dentistaId) {
  if (dentistaId === 'AUSENTE') return 'Ausente';
  const encontrado = window.db.config.dentistas.find((item) => item.id === dentistaId)
    || (window.db.config.usuariosInativos || []).find((item) => item.id === dentistaId);
  return encontrado ? encontrado.nome : 'Removido';
}

function renderizarMapa() {
  const dataSelecionada = getDataAtiva();
  const modoLeitura = window.sessaoAtual?.perfil === 'Profissional';

  const registrosDia = window.db.atendimentos.filter((item) => {
    if (item.data !== dataSelecionada) return false;
    if (modoLeitura && window.sessaoAtual.dentistaId) {
      return item.dentistaVendaId === window.sessaoAtual.dentistaId || item.dentistaExecId === window.sessaoAtual.dentistaId;
    }
    return true;
  });

  const corpoTabela = document.querySelector('#tabelaMapa tbody');
  if (!corpoTabela) return;

  ordenarRegistrosMapa(registrosDia);
  atualizarIndicadoresOrdenacao();
  const podeEditar = ['Administração', 'Recepção'].includes(window.sessaoAtual?.perfil);
  const editandoId = document.getElementById('mEditId')?.value || '';

  // Comissão que pertence a quem está vendo: o profissional vê só a própria parte
  // (venda e/ou execução); a administração/recepção vê a comissão total do atendimento.
  // Usa os mesmos campos gravados (comissaoVenda / comissaoExec) do fechamento e repasse.
  const meuId = modoLeitura ? window.sessaoAtual?.dentistaId : null;
  const comissaoDaLinha = (atend) =>
    meuId
      ? (atend.dentistaVendaId === meuId ? Number(atend.comissaoVenda) || 0 : 0) +
        (atend.dentistaExecId === meuId ? Number(atend.comissaoExec) || 0 : 0)
      : (Number(atend.comissaoVenda) || 0) + (Number(atend.comissaoExec) || 0);

  let somaComissoes = 0;
  corpoTabela.innerHTML = registrosDia
    .map((atend) => {
      const comissaoLinha = comissaoDaLinha(atend);
      somaComissoes += comissaoLinha;
      const idSeguro = window.escapeHTML(atend.id);
      const edicaoPendente = window.db.edicoesPendentes?.has(atend.id);
      const exclusaoPendente = window.db.exclusoesPendentes?.has(atend.id);
      const ehRecepcao = window.sessaoAtual?.perfil === 'Recepção';
      const colunaAcao = modoLeitura
        ? ''
        : `<td class="col-acoes"><div class="acoes-mapa">
            ${podeEditar ? `<button type="button" class="btn-edit-sm" onclick="editarAtendimento('${idSeguro}')" ${(edicaoPendente || exclusaoPendente) && ehRecepcao ? 'disabled title="Já existe um pedido aguardando aprovação"' : ''}>Editar</button>` : ''}
            <button type="button" class="btn-danger-sm" onclick="excluirAtendimento('${idSeguro}')" ${exclusaoPendente && ehRecepcao ? 'disabled title="A exclusão já aguarda aprovação"' : ''}>Excluir</button>
          </div></td>`;
      return `
      <tr class="${editandoId === atend.id ? 'linha-editando' : ''}">
        <td><strong>${window.escapeHTML(atend.paciente)}</strong>${edicaoPendente && !modoLeitura ? '<br><span class="status-tag pendente">Edição aguardando aprovação</span>' : ''}${exclusaoPendente && !modoLeitura ? '<br><span class="status-tag pendente">Exclusão aguardando aprovação</span>' : ''}${!modoLeitura && window.PacienteUtils?.isCadastroPendente((window.db.pacientes || []).find((p) => p.id === atend.pacienteId)) ? '<br>' + window.PacienteUtils.tagPendente() : ''}</td>
        <td>${window.escapeHTML(atend.procedimento)}<br><small class="hint">${window.escapeHTML(atend.espNome)}</small></td>
        <td>${window.escapeHTML(atend.formaNome)}<br><small class="hint">Taxa: ${Number(atend.taxaAplicada) || 0}%</small></td>
        <td>${window.fmtBRL(atend.valorPago)}</td>
        <td><strong>${window.fmtBRL(atend.valorFinal)}</strong></td>
        <td>${window.escapeHTML(nomeDentista(atend.dentistaVendaId))}<br><span class="text-success">${window.fmtBRL(atend.comissaoVenda)}</span></td>
        <td>${window.fmtBRL(atend.valorExecLiquido)}</td>
        <td>${window.fmtBRL(atend.valorLab)}</td>
        <td>${window.escapeHTML(nomeDentista(atend.dentistaExecId))}<br><span class="text-success">${window.fmtBRL(atend.comissaoExec)}</span></td>
        <td><strong class="text-success">${window.fmtBRL(comissaoLinha)}</strong></td>
        ${colunaAcao}
      </tr>`;
    })
    .join('');

  const totalColunas = modoLeitura ? 10 : 11;
  if (registrosDia.length === 0) {
    corpoTabela.innerHTML = `<tr><td colspan="${totalColunas}">Nenhum atendimento aprovado nesta data.</td></tr>`;
  }

  const rodape = document.getElementById('tabelaMapaFoot');
  if (rodape) {
    const rotuloTotal = modoLeitura ? 'Total das minhas comissões no dia' : 'Total de comissões do dia (todos os profissionais)';
    rodape.innerHTML = registrosDia.length
      ? `<tr class="row-total">
           <td colspan="9" data-rotulo="">${rotuloTotal} — ${registrosDia.length} atendimento(s)</td>
           <td data-rotulo="Total de Comissões">${window.fmtBRL(somaComissoes)}</td>
           ${modoLeitura ? '' : '<td data-rotulo=""></td>'}
         </tr>`
      : '';
  }
}

// ==================== MAPA: ORDENAÇÃO POR COLUNA ====================
// Clique no cabeçalho alterna A–Z / Z–A. "Procedimento / Esp." ordena pela especialidade.
const ordenacaoMapa = { coluna: '', direcao: 'asc' };
const collatorPt = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
const CHAVES_ORDENACAO_MAPA = {
  paciente: (a) => [a.paciente],
  especialidade: (a) => [a.espNome, a.procedimento, a.paciente],
  pagamento: (a) => [a.formaNome, a.paciente]
};

function ordenarRegistrosMapa(lista) {
  const chave = CHAVES_ORDENACAO_MAPA[ordenacaoMapa.coluna];
  if (!chave) return lista;
  const fator = ordenacaoMapa.direcao === 'desc' ? -1 : 1;
  return lista.sort((x, y) => {
    const kx = chave(x), ky = chave(y);
    for (let i = 0; i < kx.length; i++) {
      const c = collatorPt.compare(String(kx[i] || ''), String(ky[i] || ''));
      if (c) return c * fator;
    }
    return 0;
  });
}

function atualizarIndicadoresOrdenacao() {
  document.querySelectorAll('#tabelaMapa th[data-sort-col]').forEach((th) => {
    const ativa = th.dataset.sortCol === ordenacaoMapa.coluna;
    th.classList.toggle('sort-asc', ativa && ordenacaoMapa.direcao === 'asc');
    th.classList.toggle('sort-desc', ativa && ordenacaoMapa.direcao === 'desc');
    th.setAttribute('aria-sort', ativa ? (ordenacaoMapa.direcao === 'asc' ? 'ascending' : 'descending') : 'none');
  });
  const sel = document.getElementById('ordenarMapaMobile');
  if (sel) sel.value = ordenacaoMapa.coluna ? `${ordenacaoMapa.coluna}:${ordenacaoMapa.direcao}` : '';
}

function configurarOrdenacaoMapa() {
  document.querySelectorAll('#tabelaMapa .th-sort').forEach((btn) => {
    btn.addEventListener('click', () => {
      const col = btn.dataset.sort;
      if (ordenacaoMapa.coluna === col) {
        ordenacaoMapa.direcao = ordenacaoMapa.direcao === 'asc' ? 'desc' : 'asc';
      } else {
        ordenacaoMapa.coluna = col;
        ordenacaoMapa.direcao = 'asc';
      }
      renderizarMapa();
    });
  });
  document.getElementById('ordenarMapaMobile')?.addEventListener('change', (e) => {
    const [col, dir] = String(e.target.value || '').split(':');
    ordenacaoMapa.coluna = col || '';
    ordenacaoMapa.direcao = dir || 'asc';
    renderizarMapa();
  });
}

// ==================== MAPA: EDIÇÃO DE LANÇAMENTOS ====================
// Administração: salva direto. Recepção: envia solicitação para a Administração aprovar.
function definirSelect(sel, valor, rotuloSeAusente) {
  if (!sel) return;
  if (valor && ![...sel.options].some((o) => o.value === valor)) {
    const opt = document.createElement('option');
    opt.value = valor;
    opt.textContent = `${rotuloSeAusente || valor} (removido)`;
    sel.appendChild(opt);
  }
  sel.value = valor;
}

window.editarAtendimento = function (atendimentoId) {
  const perfil = window.sessaoAtual?.perfil;
  if (perfil !== 'Administração' && perfil !== 'Recepção') return;
  const a = window.db.atendimentos.find((x) => x.id === atendimentoId);
  if (!a) return;
  if (perfil === 'Recepção' && window.db.edicoesPendentes?.has(a.id)) {
    alert('Já existe uma solicitação de edição deste lançamento aguardando a Administração.');
    return;
  }

  window.resetarSeletorPacienteMapa?.();
  document.getElementById('mEditId').value = a.id;
  document.getElementById('mPacienteId').value = a.pacienteId || '';
  document.getElementById('mPacienteBusca').value = a.paciente || '';
  document.getElementById('mProcedimento').value = a.procedimento || '';
  definirSelect(document.getElementById('mEspecialidade'), a.espNome);
  definirSelect(document.getElementById('mFormaPagamento'), a.formaId, a.formaNome);
  definirSelect(document.getElementById('mDentistaVenda'), a.dentistaVendaId);
  definirSelect(document.getElementById('mDentistaExec'), a.dentistaExecId);
  document.getElementById('mValorPago').value = Number(a.valorPago || 0);
  const campoExec = document.getElementById('mValorExecBruto');
  campoExec.value = Number(a.valorExecBruto ?? a.valorPago ?? 0);
  campoExec.dataset.editadoManualmente = 'true';
  document.getElementById('mValorLab').value = Number(a.valorLab || 0);

  const isAdmin = perfil === 'Administração';
  document.getElementById('mapaEdicaoTitulo').textContent =
    `Editando lançamento de ${a.paciente} — ${a.data.split('-').reverse().join('/')}`;
  document.getElementById('mapaEdicaoHint').textContent = isAdmin
    ? 'As alterações são salvas imediatamente. A data do lançamento não é alterada.'
    : 'Sua alteração será enviada para APROVAÇÃO da Administração e só valerá depois de aprovada. A data não é alterada.';
  document.getElementById('mapaEdicaoBanner').classList.remove('hidden');
  document.getElementById('boxRetroMapa')?.classList.add('hidden');
  const inpRetro = document.getElementById('mJustificativaRetro');
  if (inpRetro) inpRetro.required = false;
  document.querySelector('#btnSubmitMapa span').textContent = isAdmin ? 'Salvar alterações' : 'Solicitar alteração';
  document.getElementById('cardFormMapa').classList.add('modo-edicao');
  atualizarPreviewMapa();
  renderizarMapa();
  abrirFormMapa(true);
};

// Atendimentos do Dia: a lista aparece primeiro; o formulário (completo, com todos os campos)
// abre pelo botão "Novo atendimento" ou pelo "Editar" de um lançamento.
function abrirFormMapa(abrir) {
  const card = document.getElementById('cardFormMapa');
  if (!card) return;
  card.classList.toggle('fechado', !abrir);
  document.getElementById('mapaBarraNovo')?.classList.toggle('hidden', abrir || card.classList.contains('hidden'));
  if (abrir) setTimeout(() => card.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
}

function sairModoEdicaoMapa() {
  const form = document.getElementById('formMapa');
  form?.reset();
  document.getElementById('mEditId').value = '';
  document.getElementById('mPacienteId').value = '';
  window.resetarSeletorPacienteMapa?.();
  document.getElementById('mValorLab').value = '0';
  delete document.getElementById('mValorExecBruto').dataset.editadoManualmente;
  document.getElementById('mapaEdicaoBanner').classList.add('hidden');
  document.getElementById('cardFormMapa').classList.remove('modo-edicao');
  document.querySelector('#btnSubmitMapa span').textContent = 'Lançar no Mapa';
  popularSelects(); // remove opções "(removido)" que possam ter sido adicionadas
  atualizarAlertasRetroativos();
  atualizarPreviewMapa();
  renderizarMapa();
}

async function salvarEdicaoAtendimento(atendimentoId, payload) {
  const isAdmin = window.sessaoAtual?.perfil === 'Administração';
  if (!isAdmin) {
    const motivo = prompt('Informe o motivo da alteração (será enviado para aprovação da Administração):');
    if (!motivo || !motivo.trim()) return;
    payload.motivo = motivo.trim();
  }
  const btn = document.getElementById('btnSubmitMapa');
  btn.disabled = true;
  try {
    const res = await DopinAPI.atualizarAtendimento(atendimentoId, payload);
    sairModoEdicaoMapa();
    await carregarDadosDaNuvem();
    alert(
      res.modo === 'pendente'
        ? 'Solicitação de alteração enviada. O lançamento só será alterado após aprovação da Administração.'
        : 'Lançamento atualizado com sucesso.'
    );
  } catch (err) {
    alert(`Erro ao editar lançamento: ${err.message}`);
  } finally {
    btn.disabled = false;
  }
}

window.excluirAtendimento = async function (atendimentoId) {
  if (window.sessaoAtual?.perfil === 'Profissional') return;
  // Recepção: a exclusão precisa da aprovação da Administração (como a edição)
  if (window.sessaoAtual?.perfil === 'Recepção') {
    const motivo = (prompt('A exclusão será enviada para aprovação da Administração.\n\nInforme o motivo:') || '').trim();
    if (!motivo) return;
    try {
      await DopinAPI.excluirAtendimento(atendimentoId, motivo);
      window.db.exclusoesPendentes.add(atendimentoId);
      renderizarTudo();
      alert('Pedido de exclusão enviado. O lançamento continua no Mapa até a Administração aprovar.');
    } catch (err) {
      alert(`Erro ao pedir a exclusão: ${err.message}`);
    }
    return;
  }
  if (!confirm('Deseja excluir este atendimento?')) return;
  try {
    await DopinAPI.excluirAtendimento(atendimentoId);
    if (document.getElementById('mEditId')?.value === atendimentoId) sairModoEdicaoMapa();
    window.db.atendimentos = window.db.atendimentos.filter((item) => item.id !== atendimentoId);
    renderizarTudo();
  } catch (err) {
    alert(`Erro ao excluir atendimento: ${err.message}`);
  }
};

// Mesmo nome da origem no formulário e na tabela (o valor gravado não muda)
const ROTULOS_ORIGEM_SAIDA = { Gaveta: 'Gaveta (dinheiro)', 'Conta/Pix': 'Conta bancária / Pix', 'Desconto Produção': 'Desconto na produção' };
const rotuloOrigemSaida = (origem) => ROTULOS_ORIGEM_SAIDA[origem] || origem || '';
window.rotuloOrigemSaida = rotuloOrigemSaida;

function renderizarSaidas() {
  const dataSelecionada = getDataAtiva();
  const saidasDia = window.db.saidas.filter((item) => item.data === dataSelecionada);
  const corpoTabela = document.querySelector('#tabelaSaidas tbody');
  if (!corpoTabela) return;

  let somaSaidas = 0;
  corpoTabela.innerHTML = saidasDia
    .map((saida) => {
      somaSaidas += Number(saida.valor) || 0;
      const dentistaLabel = saida.dentistaId ? nomeDentista(saida.dentistaId) : '-';
      return `
      <tr>
        <td><strong>${window.escapeHTML(saida.descricaoFinal)}</strong></td>
        <td>${window.escapeHTML(dentistaLabel)}</td>
        <td>${window.escapeHTML(rotuloOrigemSaida(saida.origem))}</td>
        <td class="text-danger"><strong>${window.fmtBRL(saida.valor)}</strong></td>
        <td>${window.escapeHTML(saida.obs || '-')}</td>
        <td>${saida.vinculoTipo
          ? `<span class="status-tag andamento" title="${saida.vinculoTipo === 'salario' ? 'Para desfazer, use Estornar em Configurações › Funcionários CLT' : 'Para desfazer, zere o pagamento na aba Pagamento Dentista'}">Automático</span>`
          : window.db.exclusoesSaidasPendentes?.has(saida.id)
            ? '<span class="status-tag andamento" title="A Administração ainda vai aprovar ou rejeitar">Exclusão pendente</span>'
            : `<button type="button" class="btn-danger-sm" onclick="excluirSaida('${window.escapeHTML(saida.id)}')">Excluir</button>`}</td>
      </tr>`;
    })
    .join('');
  document.getElementById('saidasTotalDia').textContent = window.fmtBRL(somaSaidas);
}

window.excluirSaida = async function (saidaId) {
  // Recepção: a exclusão precisa da aprovação da Administração (como a do atendimento)
  if (window.sessaoAtual?.perfil === 'Recepção') {
    const motivo = (prompt('A exclusão será enviada para aprovação da Administração.\n\nInforme o motivo:') || '').trim();
    if (!motivo) return;
    try {
      await DopinAPI.excluirSaida(saidaId, motivo);
      window.db.exclusoesSaidasPendentes = window.db.exclusoesSaidasPendentes || new Set();
      window.db.exclusoesSaidasPendentes.add(saidaId);
      renderizarTudo();
      alert('Pedido de exclusão enviado. A saída continua lançada até a Administração aprovar.');
    } catch (err) {
      alert(`Erro ao pedir a exclusão: ${err.message}`);
    }
    return;
  }
  if (!confirm('Deseja excluir esta saída?')) return;
  try {
    await DopinAPI.excluirSaida(saidaId);
    window.db.saidas = window.db.saidas.filter((item) => item.id !== saidaId);
    renderizarTudo();
  } catch (err) {
    alert(`Erro ao excluir saída: ${err.message}`);
  }
};

// ==================== APROVAÇÕES RETROATIVAS ====================
// "2026-12-17 02:11:46" (horário UTC gravado pelo servidor) -> "16/12 às 23:11" no horário de quem está usando
function fmtDataHoraLocal(txt) {
  const m = String(txt || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return String(txt || '');
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  const p2 = (n) => String(n).padStart(2, '0');
  return `${p2(d.getDate())}/${p2(d.getMonth() + 1)} às ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
const fmtDataBR = (iso) => String(iso || '').split('-').reverse().join('/');

function renderizarAprovacoes() {
  const atendPend = window.db.aprovacoes?.atendimentos || [];
  const saidasPend = window.db.aprovacoes?.saidas || [];
  const pacPend = window.db.aprovacoes?.pacientes || [];
  const edicoesPend = window.db.aprovacoes?.edicoes || [];
  const exclusoesPend = window.db.aprovacoes?.exclusoes || [];
  const total = atendPend.length + saidasPend.length + pacPend.length + edicoesPend.length + exclusoesPend.length;

  const tbodyExc = document.getElementById('listaAprovExclusaoBody');
  if (tbodyExc) {
    tbodyExc.innerHTML = exclusoesPend.length
      ? exclusoesPend.map((ex) => {
          let a = {};
          try { a = JSON.parse(ex.dados_anteriores_json || '{}'); } catch { /* ignora */ }
          const esc = window.escapeHTML;
          // Atendimento do Mapa, saída ou pagamento do paciente (aba Orçamento)
          const col = ex.tipo === 'exclusao_saida'
            ? { tipo: 'Saída', titulo: a.descricao, data: a.data, detalhe: a.categoria, sub: rotuloOrigemSaida(a.origem), valor: a.valor }
            : ex.tipo === 'exclusao_pagamento_paciente'
              ? { tipo: 'Pagamento do paciente', titulo: a.paciente_nome, data: a.data, detalhe: 'Pagamento do paciente', sub: a.forma_pagamento, valor: a.valor }
              : { tipo: 'Atendimento', titulo: a.paciente_nome, data: ex.atendimento_data, detalhe: a.procedimento, sub: a.forma_pagamento_nome, valor: a.valor_pago };
          return `
          <tr>
            <td><small class="hint">${esc(col.tipo)}</small><br><strong>${esc(col.titulo || '-')}</strong><br><small class="hint">${esc(fmtDataBR(col.data))}</small></td>
            <td>${esc(col.detalhe || '-')}<br><small class="hint">${esc(col.sub || '')}</small></td>
            <td><strong>${window.fmtBRL(col.valor)}</strong></td>
            <td>${window.escapeHTML(ex.solicitado_por_nome || '-')}<br><small class="hint">${window.escapeHTML(fmtDataHoraLocal(ex.criado_em))}</small></td>
            <td>${window.escapeHTML(ex.motivo || '-')}</td>
            <td class="item-actions">
              <button type="button" class="btn-success-sm" onclick="decidirAprovacao('exclusao','${window.escapeHTML(ex.id)}','aprovado')">Aprovar</button>
              <button type="button" class="btn-danger-sm" onclick="decidirAprovacao('exclusao','${window.escapeHTML(ex.id)}','rejeitado')">Rejeitar</button>
            </td>
          </tr>`;
        }).join('')
      : '<tr><td colspan="6">Nenhuma exclusão de lançamento aguardando aprovação.</td></tr>';
  }

  const tbodyEdic = document.getElementById('listaAprovEdicaoBody');
  if (tbodyEdic) {
    tbodyEdic.innerHTML = edicoesPend.length
      ? edicoesPend.map((ed) => {
          let antes = {}, depois = {};
          try { antes = JSON.parse(ed.dados_anteriores_json || '{}'); } catch { /* ignora */ }
          try { depois = JSON.parse(ed.previa_json || '{}'); } catch { /* ignora */ }
          const campos = [
            ['Paciente', 'paciente_nome'], ['Procedimento', 'procedimento'], ['Especialidade', 'especialidade_nome'],
            ['Pagamento', 'forma_pagamento_nome'], ['Valor pago', 'valor_pago', 'R$'], ['Vendedor', 'dentista_venda_id', 'dent'],
            ['Executor', 'dentista_exec_id', 'dent'], ['Exec. bruto', 'valor_exec_bruto', 'R$'], ['Lab.', 'valor_lab', 'R$'],
            ['Comissão total', 'comissao_total', 'R$']
          ];
          const fmt = (v, t) => (t === 'R$' ? window.fmtBRL(v) : t === 'dent' ? nomeDentista(v) : String(v ?? '-'));
          const mudancas = campos
            .filter(([, k, t]) => (t === 'R$' ? Math.abs(Number(antes[k] || 0) - Number(depois[k] || 0)) > 0.004 : String(antes[k] ?? '') !== String(depois[k] ?? '')))
            .map(([rot, k, t]) => `<div><small class="hint">${rot}:</small> ${window.escapeHTML(fmt(antes[k], t))} → <strong>${window.escapeHTML(fmt(depois[k], t))}</strong></div>`)
            .join('') || '<span class="hint">Sem diferença nos valores.</span>';
          return `
          <tr>
            <td><strong>${window.escapeHTML(antes.paciente_nome || '-')}</strong><br><small class="hint">${window.escapeHTML(String(ed.atendimento_data || '').split('-').reverse().join('/'))}</small></td>
            <td class="col-mudancas">${mudancas}</td>
            <td>${window.escapeHTML(ed.solicitado_por_nome || '-')}<br><small class="hint">${window.escapeHTML(fmtDataHoraLocal(ed.criado_em))}</small></td>
            <td>${window.escapeHTML(ed.motivo || '-')}</td>
            <td class="item-actions">
              <button type="button" class="btn-success-sm" onclick="decidirAprovacao('edicao','${window.escapeHTML(ed.id)}','aprovado')">Aprovar</button>
              <button type="button" class="btn-danger-sm" onclick="decidirAprovacao('edicao','${window.escapeHTML(ed.id)}','rejeitado')">Rejeitar</button>
            </td>
          </tr>`;
        }).join('')
      : '<tr><td colspan="5">Nenhuma edição de lançamento aguardando aprovação.</td></tr>';
  }

  const badge = document.getElementById('badgeAprovacoes');
  if (badge) {
    badge.textContent = total;
    badge.classList.toggle('hidden', total === 0);
  }

  const tbodyAtend = document.getElementById('listaAprovAtendBody');
  if (tbodyAtend) {
    tbodyAtend.innerHTML = atendPend.length
      ? atendPend
          .map(
            (a) => `
          <tr>
            <td><strong>${window.escapeHTML(fmtDataBR(a.data))}</strong></td>
            <td>${window.escapeHTML(a.paciente_nome)}</td>
            <td>${window.escapeHTML(a.procedimento)}</td>
            <td><strong>${window.fmtBRL(a.valor_pago)}</strong></td>
            <td>${window.escapeHTML(a.criado_por_nome || '-')}<br><small class="hint">${window.escapeHTML(fmtDataHoraLocal(a.criado_em))}</small></td>
            <td>${window.escapeHTML(a.justificativa_retroativa || '-')}</td>
            <td class="item-actions">
              <button type="button" class="btn-success-sm" onclick="decidirAprovacao('atendimento','${window.escapeHTML(a.id)}','aprovado')">Aprovar</button>
              <button type="button" class="btn-danger-sm" onclick="decidirAprovacao('atendimento','${window.escapeHTML(a.id)}','rejeitado')">Rejeitar</button>
            </td>
          </tr>`
          )
          .join('')
      : '<tr><td colspan="7">Nenhum atendimento retroativo aguardando aprovação.</td></tr>';
  }

  const tbodySaida = document.getElementById('listaAprovSaidaBody');
  if (tbodySaida) {
    tbodySaida.innerHTML = saidasPend.length
      ? saidasPend
          .map(
            (s) => `
          <tr>
            <td><strong>${window.escapeHTML(fmtDataBR(s.data))}</strong></td>
            <td>${window.escapeHTML(s.descricao_final)}</td>
            <td>${window.escapeHTML(s.origem)}</td>
            <td class="text-danger"><strong>${window.fmtBRL(s.valor)}</strong></td>
            <td>${window.escapeHTML(s.criado_por_nome || '-')}<br><small class="hint">${window.escapeHTML(fmtDataHoraLocal(s.criado_em))}</small></td>
            <td>${window.escapeHTML(s.justificativa_retroativa || '-')}</td>
            <td class="item-actions">
              <button type="button" class="btn-success-sm" onclick="decidirAprovacao('saida','${window.escapeHTML(s.id)}','aprovado')">Aprovar</button>
              <button type="button" class="btn-danger-sm" onclick="decidirAprovacao('saida','${window.escapeHTML(s.id)}','rejeitado')">Rejeitar</button>
            </td>
          </tr>`
          )
          .join('')
      : '<tr><td colspan="7">Nenhuma saída retroativa aguardando aprovação.</td></tr>';
  }

  const tbodyPac = document.getElementById('listaAprovPacBody');
  if (tbodyPac) {
    tbodyPac.innerHTML = pacPend.length
      ? pacPend
          .map(
            (p) => `
          <tr>
            <td><strong>${window.escapeHTML(p.nome)}</strong></td>
            <td>${window.escapeHTML(p.cpf || '-')}</td>
            <td>${window.escapeHTML(p.solicitado_por_nome || '-')}<br><small class="hint">${window.escapeHTML(fmtDataHoraLocal(p.exclusao_solicitada_em))}</small></td>
            <td>${window.escapeHTML(p.motivo_exclusao || '-')}</td>
            <td class="item-actions">
              <button type="button" class="btn-danger-sm" onclick="decidirAprovacao('paciente','${window.escapeHTML(p.id)}','aprovado')">Aprovar Exclusão</button>
              <button type="button" class="btn-edit-sm" onclick="decidirAprovacao('paciente','${window.escapeHTML(p.id)}','rejeitado')">Rejeitar</button>
            </td>
          </tr>`
          )
          .join('')
      : '<tr><td colspan="5">Nenhuma solicitação de exclusão de paciente pendente.</td></tr>';
  }

  // Só aparece o que tem pedido esperando; sem nada, "Tudo em dia"
  [['aprovGrupoAtend', atendPend], ['aprovGrupoEdicao', edicoesPend], ['aprovGrupoExclusao', exclusoesPend],
    ['aprovGrupoSaida', saidasPend], ['aprovGrupoPac', pacPend]].forEach(([id, lista]) => {
    const grupo = document.getElementById(id);
    if (!grupo) return;
    grupo.classList.toggle('hidden', lista.length === 0);
    const qtd = grupo.querySelector('.aprov-qtd');
    if (qtd) qtd.textContent = lista.length ? `(${lista.length})` : '';
  });
  document.getElementById('aprovTudoEmDia')?.classList.toggle('hidden', total > 0);
}

window.decidirAprovacao = async function (tipo, id, decisao) {
  const verbo = decisao === 'aprovado' ? 'aprovar' : 'rejeitar';
  const alvo = { atendimento: 'este lançamento retroativo', saida: 'esta saída retroativa', paciente: 'esta exclusão de paciente', edicao: 'esta edição de lançamento', exclusao: 'esta exclusão de lançamento' }[tipo] || 'esta solicitação';
  if (!confirm(`Deseja realmente ${verbo} ${alvo}?`)) return;
  try {
    await DopinAPI.decidirAprovacao(tipo, id, decisao);
    await carregarDadosDaNuvem();
  } catch (err) {
    alert(`Erro ao processar aprovação: ${err.message}`);
  }
};

// ==================== DIÁRIO DE CAIXA, REPASSES, GERAL E CONFIG ====================
function renderizarDiarioCaixa() {
  const dataSelecionada = getDataAtiva();
  const atendimentosDia = window.db.atendimentos.filter((item) => item.data === dataSelecionada);
  const saidasDia = window.db.saidas.filter((item) => item.data === dataSelecionada);

  let totalBruto = 0, totalLiquido = 0, entradasDinheiro = 0;
  const resumoModalidades = {};

  atendimentosDia.forEach((atend) => {
    totalBruto += Number(atend.valorPago) || 0;
    totalLiquido += Number(atend.valorFinal) || 0;
    if (atend.formaId === 'dinheiro') entradasDinheiro += Number(atend.valorPago) || 0;
    if (!resumoModalidades[atend.formaNome]) resumoModalidades[atend.formaNome] = { bruto: 0, liquido: 0 };
    resumoModalidades[atend.formaNome].bruto += Number(atend.valorPago) || 0;
    resumoModalidades[atend.formaNome].liquido += Number(atend.valorFinal) || 0;
  });

  const saidasGaveta = saidasDia.filter((s) => s.origem === 'Gaveta').reduce((soma, s) => soma + (Number(s.valor) || 0), 0);
  const saidasReais = saidasDia.filter((s) => s.origem !== 'Desconto Produção').reduce((soma, s) => soma + (Number(s.valor) || 0), 0);

  document.getElementById('cxBruto').textContent = window.fmtBRL(totalBruto);
  document.getElementById('cxLiquido').textContent = window.fmtBRL(totalLiquido);
  if (window.FinanceiroModule) {
    window.FinanceiroModule.renderizarGaveta(dataSelecionada);
  } else {
    document.getElementById('cxGaveta').textContent = window.fmtBRL(entradasDinheiro - saidasGaveta);
  }
  document.getElementById('cxSaidas').textContent = window.fmtBRL(saidasReais);
  const resultadoDia = totalLiquido - saidasReais;
  const elResultado = document.getElementById('cxResultado');
  if (elResultado) {
    elResultado.textContent = window.fmtBRL(resultadoDia);
    const card = document.getElementById('cardResultadoDia');
    card?.classList.toggle('negativo', resultadoDia < 0);
    card?.classList.toggle('positivo', resultadoDia > 0);
  }

  document.getElementById('cxModalidadesBody').innerHTML =
    Object.entries(resumoModalidades)
      .map(([m, vals]) => `<tr><td>${window.escapeHTML(m)}</td><td>${window.fmtBRL(vals.bruto)}</td><td><strong>${window.fmtBRL(vals.liquido)}</strong></td></tr>`)
      .join('') || '<tr><td colspan="3">Sem movimentação nesta data.</td></tr>';

  const acumuladoCredito = {};
  window.db.atendimentos
    .filter((a) => String(a.formaId || '').startsWith('credito'))
    .forEach((a) => {
      if (!acumuladoCredito[a.formaNome]) acumuladoCredito[a.formaNome] = { qtd: 0, total: 0 };
      acumuladoCredito[a.formaNome].qtd += 1;
      acumuladoCredito[a.formaNome].total += Number(a.valorPago) || 0;
    });

  document.getElementById('cxRankingCreditoBody').innerHTML =
    Object.entries(acumuladoCredito)
      .sort((a, b) => b[1].qtd - a[1].qtd)
      .map(([m, d]) => `<tr><td><strong>${window.escapeHTML(m)}</strong></td><td>${d.qtd} vendas</td><td>${window.fmtBRL(d.total)}</td></tr>`)
      .join('') || '<tr><td colspan="3">Nenhuma venda no crédito registrada ainda.</td></tr>';
}

// ==================== SALDO ACUMULADO DOS DENTISTAS (TRANSPORTE ENTRE DIAS) ====================
// O saldo não é gravado: é recalculado a partir dos lançamentos (atendimentos aprovados,
// saídas/descontos e pagamentos diários já registrados). Assim:
//  • nenhuma comissão é contada duas vezes (cada dia entra uma única vez);
//  • aprovações retroativas e exclusões corrigem o saldo automaticamente;
//  • o histórico de cada dia continua sendo o próprio pagamento salvo naquela data.
// Regra (por dentista, dia a dia, em ordem cronológica):
//   aReceber(d) = max(0, saldoAnterior + produção(d) − descontos(d))
//   saldo(d)    = max(0, aReceber(d) − pago(d))   → vira o saldoAnterior do próximo dia
function montarMovimentoDentistas() {
  const mov = {};
  const dia = (dentId, data) => {
    if (!dentId || dentId === 'AUSENTE' || !data) return null;
    if (!mov[dentId]) mov[dentId] = {};
    if (!mov[dentId][data]) mov[dentId][data] = { vendido: 0, comVenda: 0, comExec: 0, desc: 0, pago: 0 };
    return mov[dentId][data];
  };

  window.db.atendimentos.forEach((a) => {
    const v = dia(a.dentistaVendaId, a.data);
    if (v) {
      v.vendido += Number(a.valorFinal) || 0;
      v.comVenda += Number(a.comissaoVenda) || 0;
    }
    const e = dia(a.dentistaExecId, a.data);
    if (e) e.comExec += Number(a.comissaoExec) || 0;
  });

  window.db.saidas.forEach((s) => {
    if (s.vinculoTipo) return; // repasse/salário lançado automaticamente não é desconto na produção
    const d = dia(s.dentistaId, s.data);
    if (d) d.desc += Number(s.valor) || 0;
  });

  Object.entries(window.db.pagamentosDentistas || {}).forEach(([chave, valor]) => {
    // chave = "AAAA-MM-DD_<dentistaId>"
    const d = dia(chave.slice(11), chave.slice(0, 10));
    if (d) d.pago += Number(valor) || 0;
  });

  return mov;
}

function calcularSaldoDentista(mov, dentId, dataRef) {
  const dias = mov[dentId] || {};
  let saldo = 0;
  Object.keys(dias)
    .filter((d) => d < dataRef)
    .sort()
    .forEach((d) => {
      const m = dias[d];
      const aReceber = Math.max(0, saldo + m.comVenda + m.comExec - m.desc);
      saldo = Math.max(0, aReceber - m.pago);
    });

  const hoje = dias[dataRef] || { vendido: 0, comVenda: 0, comExec: 0, desc: 0, pago: 0 };
  const producaoDia = hoje.comVenda + hoje.comExec;
  const totalReceber = Math.max(0, saldo + producaoDia - hoje.desc);
  return {
    saldoAnterior: saldo,
    vendidoDia: hoje.vendido,
    comissaoVendaDia: hoje.comVenda,
    comissaoExecDia: hoje.comExec,
    producaoDia,
    descontosDia: hoje.desc,
    totalReceber,
    pagoDia: hoje.pago,
    saldoRestante: Math.max(0, totalReceber - hoje.pago)
  };
}

// Cards por profissional: clicar abre os detalhes do dia e (Administração) o registro do pagamento,
// que é lançado automaticamente em Saídas com a forma de pagamento escolhida.
const FORMAS_PAGAMENTO_REPASSE = ['Dinheiro', 'Pix', 'Transferência'];
const cardsDentistaAbertos = new Set();

function renderizarPagamentosDentistas() {
  const dataSelecionada = getDataAtiva();
  const container = document.getElementById('pagamentosCards');
  if (!container) return;

  const isProfissional = window.sessaoAtual?.perfil === 'Profissional';
  document.getElementById('tituloPagamentosDentista').textContent = isProfissional
    ? `Minha Produção & Repasse — ${window.sessaoAtual.usuario}`
    : 'Fechamento & Repasse aos Dentistas (Dia)';

  const mov = montarMovimentoDentistas();
  // Dentista desativado continua aparecendo enquanto houver valor a receber ou pagamento no dia
  const inativosComValor = isProfissional ? [] : (window.db.config.usuariosInativos || [])
    .filter((u) => mov[u.id])
    .filter((u) => {
      const r = calcularSaldoDentista(mov, u.id, dataSelecionada);
      return r.totalReceber > 0 || r.pagoDia > 0;
    })
    .map((u) => ({ ...u, desativado: true }));
  const dentistasExibidos = isProfissional
    ? window.db.config.dentistas.filter((d) => d.id === window.sessaoAtual.dentistaId)
    : [...window.db.config.dentistas, ...inativosComValor];

  if (dentistasExibidos.length === 0) {
    container.innerHTML = '<p class="hint">Nenhum profissional cadastrado.</p>';
    return;
  }

  const esc = window.escapeHTML;
  const brl = window.fmtBRL;

  container.innerHTML = dentistasExibidos
    .map((dent) => {
      const r = calcularSaldoDentista(mov, dent.id, dataSelecionada);
      const chave = `${dataSelecionada}_${dent.id}`;
      const formaAtual = window.db.pagamentosDentistasForma[chave] || '';
      const aberto = isProfissional || cardsDentistaAbertos.has(dent.id);
      const idSeguro = esc(dent.id);
      const statusClasse = r.totalReceber <= 0 ? 'neutro' : r.saldoRestante > 0 ? 'pendente' : 'quitado';
      const statusTexto = r.totalReceber <= 0 ? 'Sem valores' : r.saldoRestante > 0 ? `Falta ${brl(r.saldoRestante)}` : 'Quitado';

      const linha = (rotulo, valor, classe = '') =>
        `<div class="dent-info"><span>${rotulo}</span><strong class="${classe}">${valor}</strong></div>`;

      const pagoTexto = r.pagoDia > 0
        ? `${brl(r.pagoDia)}${formaAtual ? ` <small class="hint">(${esc(formaAtual)})</small>` : ''}`
        : brl(0);

      const formPagamento = isProfissional
        ? ''
        : `
        <form class="dent-pagar" onsubmit="registrarPagamentoDentista(event, '${idSeguro}', ${r.totalReceber.toFixed(2)})">
          <div class="form-group">
            <label for="pgValor-${idSeguro}">Valor pago no dia (R$)</label>
            <input type="number" id="pgValor-${idSeguro}" step="0.01" min="0" max="${r.totalReceber.toFixed(2)}" inputmode="decimal" value="${r.pagoDia || ''}" placeholder="0,00" />
          </div>
          <div class="form-group">
            <label for="pgForma-${idSeguro}">Forma de pagamento</label>
            <select id="pgForma-${idSeguro}">
              ${FORMAS_PAGAMENTO_REPASSE.map((f) => `<option value="${f}" ${f === (formaAtual || 'Pix') ? 'selected' : ''}>${f}${f === 'Dinheiro' ? ' (sai da gaveta)' : ''}</option>`).join('')}
            </select>
          </div>
          <div class="dent-pagar-acoes">
            <button type="submit" class="btn btn-primary btn-sm"><i data-lucide="check-circle-2"></i> ${r.pagoDia > 0 ? 'Atualizar pagamento' : 'Registrar pagamento'}</button>
            ${r.pagoDia > 0 ? `<button type="button" class="btn-danger-sm" onclick="removerPagamentoDentista('${idSeguro}')">Remover pagamento</button>` : ''}
          </div>
          <small class="hint">O valor é lançado em Saídas (PAG. DENTISTAS). Alterar ou remover aqui atualiza a saída automaticamente.</small>
        </form>`;

      return `
      <article class="dent-card ${aberto ? 'aberto' : ''}">
        <button type="button" class="dent-card-head" aria-expanded="${aberto}" ${isProfissional ? 'disabled' : `onclick="alternarCardDentista('${idSeguro}')"`}>
          <span class="dent-avatar" aria-hidden="true">${esc(String(dent.nome || '?').replace(/^(dra?\.?\s+)/i, '').charAt(0).toUpperCase())}</span>
          <span class="dent-ident">
            <strong>${esc(dent.nome)}</strong>
            <small class="hint">@${esc(dent.usuario)}${dent.desativado ? ' • acesso desativado' : ''}</small>
          </span>
          <span class="dent-resumo">
            <small>A receber</small>
            <strong>${brl(r.totalReceber)}</strong>
          </span>
          <span class="dent-status ${statusClasse}">${statusTexto}</span>
          ${isProfissional ? '' : '<span class="dent-seta" aria-hidden="true">▾</span>'}
        </button>
        <div class="dent-card-corpo" ${aberto ? '' : 'hidden'}>
          <div class="dent-info-grid">
            ${linha('Total vendido (líq.)', brl(r.vendidoDia))}
            ${linha('Comissão de venda', brl(r.comissaoVendaDia))}
            ${linha('Comissão de execução', brl(r.comissaoExecDia))}
            ${linha('Produção do dia', brl(r.producaoDia))}
            ${linha('Saídas / descontos', brl(r.descontosDia), r.descontosDia > 0 ? 'text-danger' : '')}
            ${linha('Saldo anterior (pendente)', brl(r.saldoAnterior), r.saldoAnterior > 0 ? 'text-danger' : '')}
            ${linha('Total a receber', brl(r.totalReceber))}
            ${linha('Pago no dia', pagoTexto)}
            ${linha('Saldo restante', brl(r.saldoRestante), r.saldoRestante > 0 ? 'text-danger' : 'text-success')}
          </div>
          ${formPagamento}
        </div>
      </article>`;
    })
    .join('');

  if (typeof lucide !== 'undefined') lucide.createIcons();
}

window.alternarCardDentista = function (dentistaId) {
  if (cardsDentistaAbertos.has(dentistaId)) cardsDentistaAbertos.delete(dentistaId);
  else cardsDentistaAbertos.add(dentistaId);
  renderizarPagamentosDentistas();
};

async function salvarPagamentoDentista(dentistaId, valorNumerico, forma) {
  const dataSelecionada = getDataAtiva();
  const chave = `${dataSelecionada}_${dentistaId}`;
  await DopinAPI.registrarPagamento({
    data: dataSelecionada,
    dentistaId,
    valorPago: valorNumerico,
    formaPagamento: valorNumerico > 0 ? forma : null
  });
  // Recarrega da nuvem: a saída automática criada/atualizada/removida precisa aparecer em Saídas e na gaveta
  window.db.pagamentosDentistas[chave] = valorNumerico;
  cardsDentistaAbertos.add(dentistaId);
  await carregarDadosDaNuvem();
}

window.registrarPagamentoDentista = async function (evento, dentistaId, tetoMaximo) {
  evento.preventDefault();
  const inputValor = document.getElementById(`pgValor-${dentistaId}`);
  const forma = document.getElementById(`pgForma-${dentistaId}`)?.value || '';
  let valorNumerico = Math.round(Math.max(0, Number(inputValor?.value) || 0) * 100) / 100;
  if (valorNumerico > tetoMaximo) {
    alert(`O valor pago (${window.fmtBRL(valorNumerico)}) não pode exceder o total a receber (${window.fmtBRL(tetoMaximo)}).`);
    return;
  }
  if (valorNumerico > 0 && !FORMAS_PAGAMENTO_REPASSE.includes(forma)) {
    alert('Selecione a forma de pagamento.');
    return;
  }
  const botao = evento.submitter;
  if (botao) botao.disabled = true;
  try {
    await salvarPagamentoDentista(dentistaId, valorNumerico, forma);
  } catch (err) {
    alert(`Erro ao registrar pagamento: ${err.message}`);
  } finally {
    if (botao) botao.disabled = false;
  }
};

window.removerPagamentoDentista = async function (dentistaId) {
  if (!confirm('Remover o pagamento deste dia? A saída lançada automaticamente também será removida.')) return;
  try {
    await salvarPagamentoDentista(dentistaId, 0, null);
  } catch (err) {
    alert(`Erro ao remover pagamento: ${err.message}`);
  }
};

window.abrirDemonstrativoDoMes = function (mesNumero) {
  const seletorMes = document.getElementById('filtroMesDemo');
  if (seletorMes) {
    seletorMes.value = mesNumero;
    renderizarDemonstrativoMensal(document.getElementById('filtroAno')?.value || String(new Date().getFullYear()));
    const card = document.getElementById('cardDemonstrativoMensal');
    card?.classList.remove('fechado');
    card?.scrollIntoView({ behavior: 'smooth' });
  }
};

function renderizarGeral() {
  const anoSelecionado = document.getElementById('filtroAno')?.value || String(new Date().getFullYear());
  const rotulosMeses = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

  const atendimentosAno = window.db.atendimentos.filter((i) => String(i.data || '').startsWith(anoSelecionado));
  const saidasAno = window.db.saidas.filter((i) => String(i.data || '').startsWith(anoSelecionado));
  const saidasOpAno = saidasAno.filter((i) => i.origem !== 'Desconto Produção');

  const receitaBrutaTotal = atendimentosAno.reduce((s, i) => s + (Number(i.valorPago) || 0), 0);
  const receitaLiquidaTotal = atendimentosAno.reduce((s, i) => s + (Number(i.valorFinal) || 0), 0);
  const custoLabTotal = atendimentosAno.reduce((s, i) => s + (Number(i.valorLab) || 0), 0);
  const despesaOpTotal = saidasOpAno.reduce((s, i) => s + (Number(i.valor) || 0), 0);
  const taxasTotal = Math.max(0, receitaBrutaTotal - receitaLiquidaTotal);
  const lucroAnual = receitaLiquidaTotal - despesaOpTotal;
  const margemLucro = receitaLiquidaTotal > 0 ? (lucroAnual / receitaLiquidaTotal) * 100 : 0;
  const ticketMedio = atendimentosAno.length > 0 ? receitaBrutaTotal / atendimentosAno.length : 0;

  document.getElementById('kpiAnualLiquido').textContent = window.fmtBRL(receitaLiquidaTotal);
  document.getElementById('kpiAnualBrutoSub').textContent = `Bruto: ${window.fmtBRL(receitaBrutaTotal)}`;
  const elLucro = document.getElementById('kpiAnualLucro');
  elLucro.textContent = window.fmtBRL(lucroAnual);
  elLucro.className = lucroAnual >= 0 ? 'text-success' : 'text-danger';
  document.getElementById('kpiAnualMargem').textContent = `Margem: ${margemLucro.toFixed(1)}%`;
  document.getElementById('kpiAnualTaxas').textContent = window.fmtBRL(taxasTotal);
  document.getElementById('kpiAnualTicket').textContent = window.fmtBRL(ticketMedio);
  document.getElementById('kpiAnualAtendimentos').textContent = `${atendimentosAno.length} atendimentos no ano`;
  document.getElementById('kpiAnualLab').textContent = window.fmtBRL(custoLabTotal);

  const resumoMensal = [];
  let maiorValor = 1, totDin = 0, totPix = 0, totDeb = 0, totCred = 0;

  for (let idx = 0; idx < 12; idx++) {
    const mesNumero = String(idx + 1).padStart(2, '0');
    const prefixo = `${anoSelecionado}-${mesNumero}`;
    const aMes = atendimentosAno.filter((a) => String(a.data || '').startsWith(prefixo));
    const sMes = saidasOpAno.filter((s) => String(s.data || '').startsWith(prefixo));
    const liq = aMes.reduce((s, a) => s + (Number(a.valorFinal) || 0), 0);
    const desp = sMes.reduce((s, x) => s + (Number(x.valor) || 0), 0);
    const din = aMes.filter((a) => a.formaId === 'dinheiro').reduce((s, a) => s + (Number(a.valorFinal) || 0), 0);
    const pix = aMes.filter((a) => a.formaId === 'pix').reduce((s, a) => s + (Number(a.valorFinal) || 0), 0);
    const deb = aMes.filter((a) => a.formaId === 'debito').reduce((s, a) => s + (Number(a.valorFinal) || 0), 0);
    const cred = aMes.filter((a) => String(a.formaId || '').startsWith('credito')).reduce((s, a) => s + (Number(a.valorFinal) || 0), 0);
    totDin += din; totPix += pix; totDeb += deb; totCred += cred;
    if (liq > maiorValor) maiorValor = liq;
    if (desp > maiorValor) maiorValor = desp;
    resumoMensal.push({ mesNumero, mesNome: rotulosMeses[idx], liquido: liq, despesas: desp, resultado: liq - desp, dinheiro: din, pix, debito: deb, credito: cred });
  }

  // Só os meses com movimento (receita ou despesa)
  const mesesComMovimento = resumoMensal.filter((m) => m.liquido || m.despesas);
  document.getElementById('graficoAnualBarras').innerHTML = mesesComMovimento.length === 0
    ? `<p class="bar-chart-vazio">Nenhum movimento em ${anoSelecionado}.</p>`
    : mesesComMovimento
    .map((m) => `
      <div class="bar-col" title="${m.mesNome}/${anoSelecionado} — Receita: ${window.fmtBRL(m.liquido)} | Despesa: ${window.fmtBRL(m.despesas)}">
        <div class="bar-pair">
          <div class="bar-item rev" style="height:${Math.max(3, Math.round((m.liquido / maiorValor) * 145))}px;"></div>
          <div class="bar-item exp" style="height:${Math.max(3, Math.round((m.despesas / maiorValor) * 145))}px;"></div>
        </div>
        <span class="bar-label">${m.mesNome}</span>
      </div>`).join('');

  document.querySelector('#tabelaGeralMeses tbody').innerHTML = mesesComMovimento.length === 0
    ? `<tr><td colspan="9">Nenhum movimento em ${anoSelecionado}.</td></tr>`
    : mesesComMovimento
    .map((m) => `
      <tr>
        <td><strong>${m.mesNome}/${anoSelecionado}</strong></td>
        <td>${window.fmtBRL(m.liquido)}</td>
        <td class="text-danger">${window.fmtBRL(m.despesas)}</td>
        <td class="${m.resultado >= 0 ? 'text-success' : 'text-danger'}"><strong>${window.fmtBRL(m.resultado)}</strong></td>
        <td>${window.fmtBRL(m.dinheiro)}</td><td>${window.fmtBRL(m.pix)}</td><td>${window.fmtBRL(m.debito)}</td><td>${window.fmtBRL(m.credito)}</td>
        <td><button type="button" class="btn-edit-sm" onclick="abrirDemonstrativoDoMes('${m.mesNumero}')">Demonstrativo</button></td>
      </tr>`).join('');

  document.getElementById('tabelaGeralMesesFoot').innerHTML = `
    <tr class="row-total">
      <td>TOTAL ${anoSelecionado}</td><td>${window.fmtBRL(receitaLiquidaTotal)}</td><td class="text-danger">${window.fmtBRL(despesaOpTotal)}</td>
      <td class="${lucroAnual >= 0 ? 'text-success' : 'text-danger'}">${window.fmtBRL(lucroAnual)}</td>
      <td>${window.fmtBRL(totDin)}</td><td>${window.fmtBRL(totPix)}</td><td>${window.fmtBRL(totDeb)}</td><td>${window.fmtBRL(totCred)}</td><td>-</td>
    </tr>`;

  const movDent = montarMovimentoDentistas();
  const hojeRef = window.db.dataServidor || window.hojeISO();
  const fimAno = `${anoSelecionado}-12-31`;
  // Saldo pendente no fim do ano (ou hoje, se o ano estiver em curso), já com o transporte entre dias
  const dataCorteSaldo = fimAno < hojeRef ? fimAno : hojeRef;

  document.querySelector('#tabelaGeralDentistas tbody').innerHTML = dentistasParaRelatorio(atendimentosAno, saidasAno)
    .map((dent) => {
      const vendido = atendimentosAno.filter((a) => a.dentistaVendaId === dent.id).reduce((s, a) => s + (Number(a.valorFinal) || 0), 0);
      const comV = atendimentosAno.filter((a) => a.dentistaVendaId === dent.id).reduce((s, a) => s + (Number(a.comissaoVenda) || 0), 0);
      const comE = atendimentosAno.filter((a) => a.dentistaExecId === dent.id).reduce((s, a) => s + (Number(a.comissaoExec) || 0), 0);
      const prod = comV + comE;
      const desc = saidasAno.filter((s) => s.dentistaId === dent.id).reduce((s, a) => s + (Number(a.valor) || 0), 0);
      const pago = Object.entries(window.db.pagamentosDentistas || {})
        .filter(([k]) => k.startsWith(anoSelecionado) && k.endsWith(`_${dent.id}`))
        .reduce((s, [, v]) => s + (Number(v) || 0), 0);
      const pend = calcularSaldoDentista(movDent, dent.id, dataCorteSaldo).saldoRestante;
      return `<tr><td><strong>${window.escapeHTML(dent.nome)}</strong></td><td>${window.fmtBRL(vendido)}</td><td>${window.fmtBRL(comV)}</td><td>${window.fmtBRL(comE)}</td><td><strong>${window.fmtBRL(prod)}</strong></td><td class="text-danger">${window.fmtBRL(desc)}</td><td>${window.fmtBRL(pago)}</td><td class="${pend > 0 ? 'text-danger' : 'text-success'}"><strong>${window.fmtBRL(pend)}</strong></td></tr>`;
    }).join('');

  const mapaCat = {};
  let somaCat = 0;
  saidasOpAno.forEach((s) => {
    const c = s.categoria || 'OUTROS';
    mapaCat[c] = (mapaCat[c] || 0) + (Number(s.valor) || 0);
    somaCat += Number(s.valor) || 0;
  });
  document.getElementById('geralDespesasBody').innerHTML =
    Object.entries(mapaCat).sort((a, b) => b[1] - a[1])
      .map(([c, t]) => `<tr><td><strong>${window.escapeHTML(c)}</strong></td><td class="text-danger">${window.fmtBRL(t)}</td><td>${somaCat > 0 ? ((t / somaCat) * 100).toFixed(1) : '0.0'}%</td></tr>`)
      .join('') || '<tr><td colspan="3">Nenhuma despesa registrada neste ano.</td></tr>';

  const mapaEsp = {};
  atendimentosAno.forEach((a) => {
    const e = a.espNome || 'OUTROS';
    if (!mapaEsp[e]) mapaEsp[e] = { qtd: 0, total: 0 };
    mapaEsp[e].qtd += 1;
    mapaEsp[e].total += Number(a.valorFinal) || 0;
  });
  document.getElementById('geralEspecialidadesBody').innerHTML =
    Object.entries(mapaEsp).sort((a, b) => b[1].total - a[1].total)
      .map(([e, d]) => `<tr><td><strong>${window.escapeHTML(e)}</strong></td><td>${d.qtd}</td><td class="text-success"><strong>${window.fmtBRL(d.total)}</strong></td></tr>`)
      .join('') || '<tr><td colspan="3">Nenhum atendimento registrado neste ano.</td></tr>';

  renderizarDemonstrativoMensal(anoSelecionado);
}

function renderizarDemonstrativoMensal(anoSelecionado) {
  const seletorMes = document.getElementById('filtroMesDemo');
  if (!seletorMes) return;
  if (seletorMes.options.length === 0) {
    const meses = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
    seletorMes.innerHTML = meses.map((n, i) => `<option value="${String(i + 1).padStart(2, '0')}">${n}</option>`).join('');
    seletorMes.value = String(new Date().getMonth() + 1).padStart(2, '0');
    seletorMes.addEventListener('change', () => renderizarDemonstrativoMensal(document.getElementById('filtroAno')?.value || String(new Date().getFullYear())));
    document.getElementById('btnImprimirDemo')?.addEventListener('click', () => window.print());
    document.getElementById('btnFecharDemo')?.addEventListener('click', () => document.getElementById('cardDemonstrativoMensal')?.classList.add('fechado'));
  }

  const mes = seletorMes.value || '01';
  const prefixo = `${anoSelecionado}-${mes}`;
  const ultimoDia = new Date(Number(anoSelecionado), Number(mes), 0).getDate();
  const dataFech = `${String(ultimoDia).padStart(2, '0')}/${mes}/${anoSelecionado}`;

  // Mesmo cabeçalho dos documentos emitidos: logo grande à esquerda, nome, CRO, detalhes e contato
  const cab = window.DocumentosModule?.dadosCabecalhoPadrao?.() || {};
  const L = window.PdfDocumentos?.linhasCabecalho?.(cab) || { nome: cab.clinicaNome || 'DôPin Saúde' };
  const logoHtml = cab.logoDataUrl ? `<img src="${cab.logoDataUrl}" class="demo-clinic-logo" alt="Logo" />` : '';
  const esc = window.escapeHTML;

  const aMes = window.db.atendimentos.filter((a) => String(a.data || '').startsWith(prefixo));
  const sMes = window.db.saidas.filter((s) => String(s.data || '').startsWith(prefixo));
  const sOp = sMes.filter((s) => s.origem !== 'Desconto Produção');

  const bruto = aMes.reduce((s, a) => s + (Number(a.valorPago) || 0), 0);
  const liq = aMes.reduce((s, a) => s + (Number(a.valorFinal) || 0), 0);
  const taxas = Math.max(0, bruto - liq);
  const desp = sOp.reduce((s, x) => s + (Number(x.valor) || 0), 0);
  const resLiq = liq - desp;

  const despCat = {};
  sOp.forEach((s) => { const c = s.categoria || 'OUTROS'; despCat[c] = (despCat[c] || 0) + (Number(s.valor) || 0); });
  const linhasDesp = Object.entries(despCat).sort((a, b) => b[1] - a[1])
    .map(([c, v]) => `<tr><td>${window.escapeHTML(c)}</td><td><strong>${window.fmtBRL(v)}</strong></td></tr>`).join('') || '<tr><td colspan="2">Nenhuma despesa lançada neste mês.</td></tr>';

  const linhasDent = dentistasParaRelatorio(aMes, sMes).map((d) => {
    const cv = aMes.filter((a) => a.dentistaVendaId === d.id).reduce((s, a) => s + (Number(a.comissaoVenda) || 0), 0);
    const ce = aMes.filter((a) => a.dentistaExecId === d.id).reduce((s, a) => s + (Number(a.comissaoExec) || 0), 0);
    const dc = sMes.filter((s) => s.dentistaId === d.id).reduce((s, x) => s + (Number(x.valor) || 0), 0);
    return `<tr><td><strong>${window.escapeHTML(d.nome)}</strong></td><td>${window.fmtBRL(cv)}</td><td>${window.fmtBRL(ce)}</td><td class="text-danger">${window.fmtBRL(dc)}</td><td><strong>${window.fmtBRL(Math.max(0, cv + ce - dc))}</strong></td></tr>`;
  }).join('');

  document.getElementById('demonstrativoMensalConteudo').innerHTML = `
    <div class="demo-header-doc">
      <div class="demo-header-brand">
        ${logoHtml}
        <div>
          <h4>${esc(L.nome)}</h4>
          ${L.cro ? `<p class="demo-cro">${esc(L.cro)}</p>` : ''}
          ${L.detalhe ? `<p>${esc(L.detalhe)}</p>` : ''}
          ${L.contato ? `<p class="demo-contato">${esc(L.contato)}</p>` : ''}
          ${!L.cro && !L.detalhe && !L.contato ? '<p>Configure os dados institucionais da clínica na aba Configurações.</p>' : ''}
        </div>
      </div>
      <div class="demo-meta-box">
        <strong>Demonstrativo Mensal de Fechamento</strong><br>
        Competência: ${mes}/${anoSelecionado}<br>
        Fechado em: ${dataFech}
      </div>
    </div>
    <div class="demo-summary-grid">
      <div class="demo-box"><span>Receita Bruta</span><strong>${window.fmtBRL(bruto)}</strong></div>
      <div class="demo-box"><span>Taxas de Cartão</span><strong class="text-danger">${window.fmtBRL(taxas)}</strong></div>
      <div class="demo-box"><span>Receita Líquida</span><strong>${window.fmtBRL(liq)}</strong></div>
      <div class="demo-box"><span>Despesas Operacionais</span><strong class="text-danger">${window.fmtBRL(desp)}</strong></div>
      <div class="demo-box"><span>Resultado Líquido</span><strong class="${resLiq >= 0 ? 'text-success' : 'text-danger'}">${window.fmtBRL(resLiq)}</strong></div>
    </div>
    <h5 class="demo-section-title">Despesas por Categoria</h5>
    <div class="table-responsive"><table><thead><tr><th>Categoria</th><th>Total no Mês</th></tr></thead><tbody>${linhasDesp}</tbody></table></div>
    <h5 class="demo-section-title">Resumo de Repasses aos Profissionais</h5>
    <div class="table-responsive"><table><thead><tr><th>Profissional</th><th>Comissão Venda</th><th>Comissão Execução</th><th>Descontos</th><th>Líquido a Repassar</th></tr></thead><tbody>${linhasDent}</tbody></table></div>
    <div class="demo-signatures">
      <div class="sig-line">Assinatura da Administração / Direção</div>
      <div class="sig-line">Conferência Financeira — ${dataFech}</div>
    </div>`;
}

function renderizarConfig() {
  const c = window.db.config.clinica || {};
  document.getElementById('cfgClinicaNome').value = c.nome || '';
  document.getElementById('cfgClinicaRazao').value = c.razaoSocial || '';
  document.getElementById('cfgClinicaCnpj').value = c.cnpj || '';
  document.getElementById('cfgClinicaCro').value = c.cro || '';
  document.getElementById('cfgClinicaTelefone').value = c.telefone || '';
  document.getElementById('cfgClinicaEmail').value = c.email || '';
  document.getElementById('cfgClinicaEndereco').value = c.endereco || '';
  const profNomeEl = document.getElementById('cfgProfNome');
  if (profNomeEl) profNomeEl.value = c.profissionalNome || window.sessaoAtual?.usuario || '';
  const profEspEl = document.getElementById('cfgProfEspecialidade');
  if (profEspEl) profEspEl.value = c.profissionalEspecialidade || '';
  document.getElementById('cfgComissaoVenda').value = window.db.config.percentualVenda ?? 5;
  aplicarLogoNaInterface();
  if (window.FinanceiroModule) window.FinanceiroModule.renderizarFuncionarios();
  if (window.BillingModule) window.BillingModule.renderizarCard();

  document.getElementById('listaDentistas').innerHTML =
    window.db.config.dentistas
      .map((d) => `<li><div><strong>${window.escapeHTML(d.nome)}</strong><br><small class="hint">Usuário: <code>${window.escapeHTML(d.usuario)}</code></small></div><button type="button" class="btn-danger-sm" onclick="removerUsuarioNuvem('${window.escapeHTML(d.id)}')">Desativar</button></li>`)
      .join('') || '<li><span class="hint">Nenhum dentista cadastrado.</span></li>';

  document.getElementById('listaRecepcao').innerHTML =
    window.db.config.recepcionistas
      .map((r) => `<li><div><strong>${window.escapeHTML(r.nome)}</strong><br><small class="hint">Usuário: <code>${window.escapeHTML(r.usuario)}</code></small></div><button type="button" class="btn-danger-sm" onclick="removerUsuarioNuvem('${window.escapeHTML(r.id)}')">Desativar</button></li>`)
      .join('') || '<li><span class="hint">Nenhuma recepção cadastrada.</span></li>';

  document.getElementById('listaEspecialidades').innerHTML =
    window.db.config.especialidades
      .map(
        (e) => `
        <li>
          <span><strong>${window.escapeHTML(e.nome)}</strong></span>
          <div class="item-actions">
            <span class="so-clinica"><input type="number" step="0.1" min="0" max="100" class="inline-edit"
              value="${Number(e.percentual) || 0}"
              onchange="atualizarEspecialidadeNuvem('${window.escapeHTML(e.id)}', this.value)" /> %</span>
            <button type="button" class="btn-danger-sm" onclick="excluirEspecialidadeNuvem('${window.escapeHTML(e.id)}')">Excluir</button>
          </div>
        </li>`
      )
      .join('');

  document.getElementById('listaTaxas').innerHTML =
    window.db.config.taxas
      .map(
        (t) => `
        <li>
          <span><strong>${window.escapeHTML(t.nome)}</strong></span>
          <div class="item-actions">
            <input type="number" step="0.1" min="0" max="100" class="inline-edit"
              value="${Number(t.taxa) || 0}"
              onchange="atualizarTaxaNuvem('${window.escapeHTML(t.dbId)}', this.value)" /> %
          </div>
        </li>`
      )
      .join('');
}

window.atualizarEspecialidadeNuvem = async function (id, novoValor) {
  const perc = Math.max(0, Number(novoValor) || 0);
  try {
    await DopinAPI.atualizarEspecialidade(id, perc);
    const esp = window.db.config.especialidades.find((e) => e.id === id);
    if (esp) esp.percentual = perc;
    atualizarPreviewMapa();
  } catch (err) {
    alert(`Erro ao atualizar especialidade: ${err.message}`);
  }
};

window.excluirEspecialidadeNuvem = async function (id) {
  if (!confirm('Deseja excluir esta especialidade?')) return;
  try {
    await DopinAPI.excluirEspecialidade(id);
    await carregarDadosDaNuvem();
  } catch (err) {
    alert(`Erro ao excluir especialidade: ${err.message}`);
  }
};

window.atualizarTaxaNuvem = async function (dbId, novaTaxa) {
  const taxa = Math.max(0, Number(novaTaxa) || 0);
  try {
    await DopinAPI.atualizarTaxa(dbId, taxa);
    const tx = window.db.config.taxas.find((t) => t.dbId === dbId);
    if (tx) tx.taxa = taxa;
    popularSelects();
    atualizarPreviewMapa();
  } catch (err) {
    alert(`Erro ao atualizar taxa da maquineta: ${err.message}`);
  }
};

window.removerUsuarioNuvem = async function (id) {
  if (!confirm('Desativar este acesso?')) return;
  try {
    await DopinAPI.desativarUsuario(id);
    await carregarDadosDaNuvem();
  } catch (err) {
    alert(`Erro ao desativar usuário: ${err.message}`);
  }
};

// ==================== PAINEL MASTER (SUPER ADMIN) ====================
// Formulário de criação do Master: Consultório não tem plano Básico/Profissional/Premium
function atualizarFormCriarMaster() {
  const consultorio = document.getElementById('mCadModalidade')?.value === 'consultorio';
  document.getElementById('grpMCadPlano')?.classList.toggle('hidden', consultorio);
  const lbl = document.getElementById('mCadNomeClinicaLabel');
  if (lbl) lbl.textContent = consultorio ? 'Nome do Consultório *' : 'Nome da Clínica *';
  const hint = document.getElementById('mCadModalidadeHint');
  const preco = consultorio ? window.db?.masterPrecoBaseConsultorio : window.db?.masterPrecoBase;
  if (hint) {
    hint.textContent = Number(preco) > 0
      ? `Valor mensal: ${window.fmtBRL(preco)} (preço base da modalidade).`
      : 'O valor mensal segue o preço base da modalidade escolhida.';
  }
  const btn = document.getElementById('btnMasterCriar');
  if (btn && !btn.disabled) {
    btn.innerHTML = `<i data-lucide="plus-circle"></i> ${consultorio ? 'Criar Consultório e Liberar Acesso' : 'Criar Clínica e Liberar Acesso'}`;
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }
}

function configurarPainelMaster() {
  document.getElementById('btnMasterAtualizar')?.addEventListener('click', carregarDadosMaster);
  document.getElementById('mCadModalidade')?.addEventListener('change', atualizarFormCriarMaster);

  document.getElementById('formMasterCriarClinica')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btnMasterCriar');
    btn.disabled = true;
    btn.textContent = 'Criando...';

    try {
      const payload = {
        modalidade: document.getElementById('mCadModalidade')?.value || 'clinica',
        nome_clinica: document.getElementById('mCadNomeClinica').value.trim(),
        cnpj: document.getElementById('mCadCnpj').value.trim(),
        telefone: document.getElementById('mCadTelefone').value.trim(),
        email: document.getElementById('mCadEmail').value.trim(),
        plano: document.getElementById('mCadPlano').value,
        nome_admin: document.getElementById('mCadNomeAdmin').value.trim(),
        usuario: document.getElementById('mCadUsuarioAdmin').value.trim().toLowerCase(),
        senha_provisoria: document.getElementById('mCadSenhaProv').value.trim()
      };

      await DopinAPI.masterCriarClinica(payload);
      const ehConsultorio = payload.modalidade === 'consultorio';
      alert(
        `${ehConsultorio ? 'Consultório' : 'Clínica'} "${payload.nome_clinica}" criado(a) com sucesso!\n\nLogin: ${payload.usuario}\nSenha provisória: ${payload.senha_provisoria}\n\n${ehConsultorio ? 'Na tela inicial, o profissional deve escolher "Consultório". ' : ''}No primeiro acesso, deverá definir a senha definitiva.`
      );
      e.target.reset();
      atualizarFormCriarMaster();
      await carregarDadosMaster();
      ativarAba('master-assinaturas');
    } catch (err) {
      alert(`Erro ao criar clínica: ${err.message}`);
    } finally {
      btn.disabled = false;
      atualizarFormCriarMaster();
    }
  });

  document.getElementById('formMasterResetSenha')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const clinica_id = document.getElementById('mResetClinicaId').value;
    const nova_senha_provisoria = document.getElementById('mResetNovaSenha').value.trim();
    if (!clinica_id || !nova_senha_provisoria) return;

    const btn = document.getElementById('btnMasterResetar');
    btn.disabled = true;
    try {
      const res = await DopinAPI.masterResetarSenha({ clinica_id, nova_senha_provisoria });
      alert(
        `Senha redefinida com sucesso!\n\nLogin do Admin: ${res.usuario}\nNova senha provisória: ${nova_senha_provisoria}`
      );
      e.target.reset();
    } catch (err) {
      alert(`Erro ao redefinir senha: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });
}

async function carregarDadosMaster() {
  atualizarStatusNuvem('carregando', 'Sincronizando...');
  try {
    const res = await DopinAPI.masterListarClinicas();
    window.db.masterClinicas = res.clinicas || [];
    window.db.masterPrecoBase = res.preco_base || null;
    window.db.masterPrecoBaseConsultorio = res.preco_base_consultorio || 89;
    window.MasterPrecos?.atualizarBarra(res.preco_base, window.db.masterPrecoBaseConsultorio);
    window.MasterPrecos?.atualizarAsaas(res.asaas);
    atualizarFormCriarMaster();
    renderizarPainelMaster();
    atualizarStatusNuvem('online', 'Master OK');
  } catch (err) {
    atualizarStatusNuvem('erro', 'Erro Master');
    alert(`Erro ao carregar clínicas: ${err.message}`);
  }
}

function renderizarPainelMaster() {
  const lista = window.db.masterClinicas || [];

  // Tabela de Assinaturas
  const tbody = document.getElementById('tabelaMasterClinicasBody');
  if (tbody) {
    tbody.innerHTML = lista.length
      ? lista
          .map((c) => {
            return `
            <tr>
              <td><strong>${window.escapeHTML(c.nome)}</strong><br><span class="tag-modalidade ${c.modalidade === 'consultorio' ? 'consultorio' : ''}">${c.modalidade === 'consultorio' ? 'CONSULTÓRIO' : 'CLÍNICA'}</span><br><small class="hint">${window.escapeHTML(c.email || c.telefone || '-')}</small></td>
              <td>${window.escapeHTML(c.admin_nome || '-')}<br><small class="hint"><code>${window.escapeHTML(c.admin_usuario || '-')}</code></small></td>
              <td>${Number(c.total_usuarios || 0)} usuários • ${Number(c.total_pacientes || 0)} pacientes</td>
              <td>${rotuloCobrancaMaster(c)}</td>
              <td class="item-actions">
                ${Number(c.assin_isenta) === 1 ? '' : `<button type="button" class="btn-edit-sm" onclick="masterAbrirPreco('${window.escapeHTML(c.id)}')">Preço</button>`}
                <button type="button" class="${Number(c.assin_isenta) === 1 ? 'btn-danger-sm' : 'btn-edit-sm'}" onclick="masterAlternarCortesia('${window.escapeHTML(c.id)}', ${Number(c.assin_isenta) === 1 ? 'false' : 'true'})">${Number(c.assin_isenta) === 1 ? 'Tirar cortesia' : 'Dar cortesia'}</button>
                <button type="button" class="btn-danger-sm" title="Excluir clínica" onclick="masterAbrirExclusao('${window.escapeHTML(c.id)}')">Excluir</button>
              </td>
            </tr>`;
          })
          .join('')
      : '<tr><td colspan="5">Nenhuma clínica cadastrada ainda.</td></tr>';
  }

  // Select da aba Reset de Senha
  const selReset = document.getElementById('mResetClinicaId');
  if (selReset) {
    selReset.innerHTML =
      '<option value="">-- Selecione uma clínica --</option>' +
      lista
        .map(
          (c) =>
            `<option value="${window.escapeHTML(c.id)}">${window.escapeHTML(c.nome)} (Admin: ${window.escapeHTML(c.admin_usuario || 'sem admin')})</option>`
        )
        .join('');
  }
}

// Situação da cobrança recorrente (Asaas) de cada clínica no painel Master
function rotuloCobrancaMaster(c) {
  const br = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
  if (Number(c.assin_isenta) === 1) return '<span class="status-tag realizado">CORTESIA</span>';
  const mapa = {
    TRIAL: ['andamento', 'TESTE', c.assin_trial_ate ? `até ${br(c.assin_trial_ate)}` : ''],
    ACTIVE: ['realizado', 'EM DIA', c.assin_proxima ? `próx. ${br(c.assin_proxima)}${c.assin_cartao_final ? ` • final ${c.assin_cartao_final}` : ''}` : ''],
    OVERDUE_GRACE: ['pendente', 'CARÊNCIA', c.assin_carencia_ate ? `até ${br(c.assin_carencia_ate)}` : ''],
    SUSPENDED: ['cadastro-pendente', 'BLOQUEADA', c.assin_motivo ? String(c.assin_motivo).replace(/_/g, ' ') : '']
  };
  const [classe, rotulo, extra] = mapa[c.assin_status] || ['andamento', 'TESTE', ''];
  // Preço que a clínica paga: especial (desconto) ou cheio
  const hojeISO = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const especialAtivo = Number(c.assin_preco_especial) > 0 && (!c.assin_especial_ate || hojeISO <= c.assin_especial_ate);
  const baseMod = c.modalidade === 'consultorio' ? window.db?.masterPrecoBaseConsultorio : window.db?.masterPrecoBase;
  const cheio = Number(c.assin_valor) > 0 ? Number(c.assin_valor) : Number(baseMod || 0);
  const moeda = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const preco = especialAtivo
    ? `<br><span class="preco-especial-tag">${moeda(c.assin_preco_especial)}/mês${c.assin_especial_ate ? ` até ${br(c.assin_especial_ate)}` : ''}</span>`
    : cheio > 0 ? `<br><small class="hint">${moeda(cheio)}/mês</small>` : '';
  return `<span class="status-tag ${classe}">${rotulo}</span>${extra ? `<br><small class="hint">${window.escapeHTML(extra)}</small>` : ''}${preco}`;
}

window.masterAlternarCortesia = async function (clinicaId, darCortesia) {
  const msg = darCortesia
    ? 'Dar CORTESIA VITALÍCIA para esta clínica? Ela usa o sistema de graça, sem cobrança nem bloqueio.'
    : 'Tirar a cortesia desta clínica? Sem assinatura cadastrada, ela recebe um novo período de teste e depois precisa assinar.';
  if (!confirm(msg)) return;
  try {
    await DopinAPI.masterAlternarCortesia(clinicaId, darCortesia);
    await carregarDadosMaster();
  } catch (err) {
    alert(`Erro ao alterar a cortesia: ${err.message}`);
  }
};

// ==================== TROCA OBRIGATÓRIA DE SENHA (1º ACESSO) ====================
function configurarTrocaSenhaObrigatoria() {
  const form = document.getElementById('formTrocaObrigatoria');
  if (!form) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const erroEl = document.getElementById('obrigSenhaErro');
    erroEl.classList.add('hidden');

    const senha_atual = document.getElementById('obrigSenhaAtual').value;
    const nova_senha = document.getElementById('obrigNovaSenha').value;
    const confirmacao_senha = document.getElementById('obrigConfirmaSenha').value;

    if (nova_senha !== confirmacao_senha) {
      erroEl.textContent = 'A nova senha e a confirmação não conferem.';
      erroEl.classList.remove('hidden');
      return;
    }

    const btn = document.getElementById('btnSalvarTrocaObrig');
    btn.disabled = true;
    try {
      await DopinAPI.alterarSenha({ senha_atual, nova_senha, confirmacao_senha });
      if (window.sessaoAtual) {
        window.sessaoAtual.trocarSenha = false;
        localStorage.setItem(SESSION_KEY, JSON.stringify(window.sessaoAtual));
      }
      form.reset();
      document.getElementById('modalTrocarSenhaObrigatoria').classList.add('hidden');
      alert('Senha definitiva cadastrada com sucesso!');
    } catch (err) {
      erroEl.textContent = err.message || 'Erro ao alterar senha.';
      erroEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  });
}
