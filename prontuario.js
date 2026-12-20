// ==================== MÓDULO DE PACIENTES, ANAMNESE, ODONTOGRAMA, ORÇAMENTO E EVOLUÇÃO ====================
(function () {
  // Dentição decídua (FDI quadrantes 5–8): divide a linha com o permanente da mesma posição (15 / 55).
  // Os molares 16–18, 26–28, 36–38 e 46–48 não têm decíduo correspondente.
  function deciduoDe(num) {
    const q = Number(String(num)[0]);
    const pos = Number(String(num)[1]);
    return q >= 1 && q <= 4 && pos >= 1 && pos <= 5 ? `${q + 4}${pos}` : null;
  }
  // Posição na tela (número do permanente) de um dente salvo: 55 -> 15
  function posicaoDoDente(num) {
    const s = String(num || '');
    const q = Number(s[0]);
    return q >= 5 && q <= 8 && s.length === 2 ? `${q - 4}${s[1]}` : s;
  }
  // Qual número está escolhido em cada linha (permanente ou decíduo), por posição
  const denteEscolhido = {};
  let pacienteDasEscolhas = null;

  const ARCADA_SUP = ['18','17','16','15','14','13','12','11','21','22','23','24','25','26','27','28'];
  const ARCADA_INF = ['48','47','46','45','44','43','42','41','31','32','33','34','35','36','37','38'];

  let pacienteAtualId = null;
  let procedimentosAtuais = [];
  let pagamentosAtuais = [];
  let evolucoesAtuais = [];
  let documentosAtuais = [];

  function fmtDataBR(iso) {
    if (!iso) return '-';
    const partes = String(iso).slice(0, 10).split('-');
    return partes.length === 3 ? `${partes[2]}/${partes[1]}/${partes[0]}` : iso;
  }

  function fmtTamanhoBytes(bytes) {
    const b = Number(bytes || 0);
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  }

  function classeStatus(status) {
    if (status === 'Realizado') return 'realizado';
    if (status === 'Em andamento') return 'andamento';
    return 'pendente';
  }

  // ==================== UTILITÁRIOS DE PACIENTE (CPF, PERMISSÕES, STATUS) ====================
  // Campos exigidos para o cadastro deixar de ser "CADASTRO PENDENTE".
  // Mantenha esta lista igual à do backend (função statusCadastro no Worker).
  const CAMPOS_OBRIGATORIOS_CADASTRO = [
    { campo: 'nome', rotulo: 'Nome completo' },
    { campo: 'cpf', rotulo: 'CPF válido' },
    { campo: 'data_nascimento', rotulo: 'Data de nascimento' },
    { campo: 'telefone', rotulo: 'Telefone' }
  ];

  const normalizarCPF = (cpf) => String(cpf || '').replace(/\D/g, '');

  function cpfValido(cpf) {
    const d = normalizarCPF(cpf);
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    for (let t = 9; t < 11; t++) {
      let soma = 0;
      for (let i = 0; i < t; i++) soma += Number(d[i]) * (t + 1 - i);
      const dv = ((soma * 10) % 11) % 10;
      if (dv !== Number(d[t])) return false;
    }
    return true;
  }

  function formatarCPF(cpf) {
    const d = normalizarCPF(cpf).slice(0, 11);
    if (d.length !== 11) return String(cpf || '').trim();
    return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  }

  // Máscara leve enquanto digita (aceita colar com ou sem pontuação)
  function aplicarMascaraCPF(input) {
    input.addEventListener('input', () => {
      const d = normalizarCPF(input.value).slice(0, 11);
      let v = d;
      if (d.length > 9) v = `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
      else if (d.length > 6) v = `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
      else if (d.length > 3) v = `${d.slice(0, 3)}.${d.slice(3)}`;
      input.value = v;
    });
  }

  const normalizarNome = (nome) =>
    String(nome || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();

  function buscarPorCPF(cpf, ignorarId = null) {
    const alvo = normalizarCPF(cpf);
    if (!alvo) return null;
    return (window.db?.pacientes || []).find((p) => p.id !== ignorarId && normalizarCPF(p.cpf) === alvo) || null;
  }

  // ==================== MENOR DE IDADE SEM CPF PRÓPRIO (RESPONSÁVEL) ====================
  // Idade em anos completos na data de hoje (Brasília). null se a data for inválida ou futura.
  function calcularIdade(dataISO, hojeIso = window.hojeISO ? window.hojeISO() : new Date().toISOString().slice(0, 10)) {
    const m = String(dataISO || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const h = String(hojeIso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m || !h) return null;
    const [ano, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const [hAno, hMes, hDia] = [Number(h[1]), Number(h[2]), Number(h[3])];
    if (ano < 1900 || dataISO > hojeIso) return null;
    let idade = hAno - ano;
    if (hMes < mes || (hMes === mes && hDia < dia)) idade -= 1;
    return idade;
  }

  const isMenorDeIdade = (dataISO) => {
    const idade = calcularIdade(dataISO);
    return idade !== null && idade < 18;
  };

  // Mesma regra do backend (precisaResponsavel no Worker)
  const precisaResponsavel = (dados) => isMenorDeIdade(dados?.data_nascimento) && !normalizarCPF(dados?.cpf);

  function camposPendentes(dados) {
    const pend = CAMPOS_OBRIGATORIOS_CADASTRO.filter(({ campo }) => {
      if (campo === 'cpf') {
        // Menor sem CPF próprio: o CPF do responsável (com o parentesco) cumpre a exigência
        if (precisaResponsavel(dados)) return false;
        return !cpfValido(dados.cpf);
      }
      return !String(dados[campo] || '').trim();
    });
    if (precisaResponsavel(dados)) {
      if (!cpfValido(dados.responsavel_cpf)) pend.push({ campo: 'responsavel_cpf', rotulo: 'CPF do responsável' });
      if (!String(dados.responsavel_parentesco || '').trim()) {
        pend.push({ campo: 'responsavel_parentesco', rotulo: 'Grau de parentesco do responsável' });
      }
    }
    return pend;
  }

  const calcularStatusCadastro = (dados) => (camposPendentes(dados).length === 0 ? 'completo' : 'pendente');
  const isCadastroPendente = (p) => Boolean(p) && p.cadastro_status === 'pendente';
  const podeVerContato = () => window.sessaoAtual?.perfil !== 'Profissional';
  const tagPendente = () => '<span class="status-tag cadastro-pendente" style="margin-left:6px;">CADASTRO PENDENTE</span>';

  // Aviso de CPF duplicado com atalho para o cadastro existente
  function avisarCPFDuplicado(existente) {
    const abrir = confirm(
      `Já existe um paciente cadastrado com este CPF:\n\n${existente.nome}${existente.cpf ? ` — CPF ${formatarCPF(existente.cpf)}` : ''}\n\nNão é permitido criar um segundo cadastro com o mesmo CPF.\n\nDeseja abrir o cadastro existente?`
    );
    if (abrir) abrirProntuario(existente.id);
  }

  // ==================== FILTROS DA LISTA DE PACIENTES ====================
  // Cada filtro é independente; para criar um novo, adicione o campo na barra
  // (index.html) e uma condição em pacientePassaFiltros().
  const filtrosPac = { meses: null };

  function isoMesesAtras(meses) {
    const d = new Date();
    const dia = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() - meses);
    const ultimo = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(dia, ultimo));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  const saldoDevedor = (p) =>
    p.total_pago === undefined ? 0 : Math.max(0, (Number(p.total_orcado) || 0) - (Number(p.total_pago) || 0));

  function lerFiltrosPac() {
    const val = (id) => document.getElementById(id);
    return {
      termo: (val('buscaPaciente')?.value || '').trim().toLowerCase(),
      especialidade: val('filtroEspecialidadePac')?.value || '',
      meses: filtrosPac.meses,
      incluirNunca: Boolean(val('filtroIncluirNunca')?.checked),
      orcamentoAberto: Boolean(val('filtroOrcamentoAberto')?.checked),
      pendenciaFinanceira: Boolean(val('filtroPendenciaFinanceira')?.checked),
      semRetorno: Boolean(val('filtroSemRetorno')?.checked),
      cadastroPendente: Boolean(val('filtroCadastroPendente')?.checked),
      exclusaoPendente: Boolean(val('filtroExclusaoPendente')?.checked)
    };
  }

  function pacientePassaFiltros(p, f, gestao) {
    if (f.termo) {
      const dig = f.termo.replace(/\D/g, '');
      const ok =
        String(p.nome || '').toLowerCase().includes(f.termo) ||
        String(p.cpf || '').toLowerCase().includes(f.termo) ||
        (dig.length >= 3 && normalizarCPF(p.cpf).includes(dig)) ||
        (gestao && dig.length >= 4 && String(p.telefone || '').replace(/\D/g, '').includes(dig));
      if (!ok) return false;
    }
    if (f.especialidade && p.ultima_especialidade !== f.especialidade) return false;
    if (f.meses) {
      const limite = isoMesesAtras(f.meses);
      const ok = p.ultima_consulta ? p.ultima_consulta <= limite : f.incluirNunca;
      if (!ok) return false;
    }
    if (f.orcamentoAberto && !(Number(p.procedimentos_abertos) > 0)) return false;
    if (f.semRetorno && p.proximo_agendamento) return false;
    if (gestao) {
      if (f.pendenciaFinanceira && !(saldoDevedor(p) > 0.009)) return false;
      if (f.cadastroPendente && !isCadastroPendente(p)) return false;
      if (f.exclusaoPendente && p.status_exclusao !== 'pendente') return false;
    }
    return true;
  }

  function atualizarChipsMeses() {
    const custom = document.getElementById('filtroMesesCustom');
    document.querySelectorAll('#filtrosPacientes .filtro-chip').forEach((c) => {
      const m = c.dataset.meses ? Number(c.dataset.meses) : null;
      c.classList.toggle('ativo', m === filtrosPac.meses && !(custom && custom.value && m !== Number(custom.value)));
    });
    const nunca = document.getElementById('filtroIncluirNunca');
    if (nunca) {
      nunca.disabled = !filtrosPac.meses;
      nunca.closest('label')?.classList.toggle('desativado', !filtrosPac.meses);
    }
  }

  function configurarFiltrosPacientes() {
    const raiz = document.getElementById('filtrosPacientes');
    if (!raiz) return;
    raiz.addEventListener('click', (e) => {
      const chip = e.target.closest('.filtro-chip');
      if (!chip) return;
      filtrosPac.meses = chip.dataset.meses ? Number(chip.dataset.meses) : null;
      const custom = document.getElementById('filtroMesesCustom');
      if (custom) custom.value = '';
      atualizarChipsMeses();
      renderizarListaPacientes();
    });
    document.getElementById('filtroMesesCustom')?.addEventListener('input', (e) => {
      const n = Math.floor(Number(e.target.value));
      filtrosPac.meses = n >= 1 ? Math.min(n, 240) : null;
      atualizarChipsMeses();
      renderizarListaPacientes();
    });
    raiz.querySelectorAll('input[type="checkbox"], select').forEach((x) => x.addEventListener('change', renderizarListaPacientes));
    document.getElementById('btnLimparFiltrosPac')?.addEventListener('click', () => {
      raiz.querySelectorAll('input[type="checkbox"]').forEach((c) => (c.checked = false));
      raiz.querySelectorAll('input[type="search"], input[type="number"]').forEach((i) => (i.value = ''));
      const esp = document.getElementById('filtroEspecialidadePac');
      if (esp) esp.value = '';
      filtrosPac.meses = null;
      atualizarChipsMeses();
      renderizarListaPacientes();
    });
    atualizarChipsMeses();
    document.getElementById('btnFiltrosPac')?.addEventListener('click', () => {
      const aberto = raiz.classList.toggle('hidden') === false;
      document.getElementById('btnFiltrosPac').setAttribute('aria-expanded', String(aberto));
      atualizarBotaoFiltros();
    });
  }

  // Botão "Filtros": destaca quando o painel está aberto e mostra quantos filtros estão ligados
  function atualizarBotaoFiltros() {
    const btn = document.getElementById('btnFiltrosPac');
    const texto = document.getElementById('btnFiltrosPacTexto');
    const raiz = document.getElementById('filtrosPacientes');
    if (!btn || !texto || !raiz) return;
    const f = lerFiltrosPac();
    const gestao = window.sessaoAtual?.perfil !== 'Profissional';
    const ativos = [
      f.especialidade, f.meses, f.orcamentoAberto, f.semRetorno,
      gestao && f.pendenciaFinanceira, gestao && f.cadastroPendente, gestao && f.exclusaoPendente
    ].filter(Boolean).length;
    texto.textContent = ativos ? `Filtros (${ativos})` : 'Filtros';
    const aberto = !raiz.classList.contains('hidden');
    btn.classList.toggle('btn-primary', aberto || ativos > 0);
    btn.classList.toggle('btn-outline', !(aberto || ativos > 0));
  }

  // Formulário de cadastro: fica fechado e abre pelo botão "Novo paciente" ou por "Editar"
  function abrirFormPaciente() {
    const card = document.getElementById('cardCadastroPaciente');
    if (!card) return;
    card.classList.remove('fechado');
    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => document.getElementById('pacNome')?.focus({ preventScroll: true }), 300);
  }

  function novoPaciente() {
    resetarFormPaciente();
    // Consultório: o cadastro fica na visão "Cadastro"
    if (document.body.classList.contains('visao-prontuarios')) window.ConsultorioModule?.definirVisaoPacientes('');
    abrirFormPaciente();
  }

  // ==================== WHATSAPP (somente Recepção e Administração) ====================
  // Telefone brasileiro → número internacional (55 + DDD + número)
  function telefoneWhatsApp(tel) {
    let d = String(tel || '').replace(/\D/g, '').replace(/^0+/, '');
    if (d.length === 10 || d.length === 11) d = `55${d}`;
    if (/^55\d{10,11}$/.test(d)) return d;
    if (d.length >= 11 && d.length <= 15 && !d.startsWith('55')) return d; // número estrangeiro já com DDI
    return null;
  }

  function abrirWhatsApp() {
    if (!podeVerContato()) return;
    const pac = getPacienteAtual();
    const numero = telefoneWhatsApp(pac?.telefone);
    if (!numero) {
      alert('Telefone do paciente ausente ou inválido. Cadastre com DDD, ex.: (85) 99999-9999.');
      return;
    }
    abrirConversaWhatsApp(numero);
  }

  // Abre a conversa (com mensagem pronta, se houver). Computador: WhatsApp Web; celular: o aplicativo.
  function abrirConversaWhatsApp(numero, texto = '') {
    const celular = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const msg = texto ? encodeURIComponent(texto) : '';
    const url = celular
      ? `https://wa.me/${numero}${msg ? `?text=${msg}` : ''}`
      : `https://web.whatsapp.com/send?phone=${numero}${msg ? `&text=${msg}` : ''}`;
    window.open(url, '_blank', 'noopener');
  }

  function atualizarBotaoWhatsApp(pac) {
    const btn = document.getElementById('btnWhatsappPront');
    if (!btn) return;
    const visivel = podeVerContato();
    btn.classList.toggle('hidden', !visivel);
    if (!visivel) return;
    const ok = Boolean(telefoneWhatsApp(pac?.telefone));
    btn.classList.toggle('sem-telefone', !ok);
    btn.title = ok ? `Abrir conversa com ${pac.nome} no WhatsApp` : 'Paciente sem telefone válido cadastrado';
  }

  function getPacienteAtual() {
    return (window.db?.pacientes || []).find((p) => p.id === pacienteAtualId) || null;
  }

  // ==================== INICIALIZAÇÃO DE EVENTOS ====================
  function init() {
    document.querySelectorAll('.input-cpf').forEach(aplicarMascaraCPF);
    configurarFiltrosPacientes();
    ligarAutosaveOdontograma();

    // Menor de idade sem CPF: campos do responsável aparecem/somem conforme idade e CPF
    ['pacNascimento', 'pacCpf'].forEach((id) => {
      const campo = document.getElementById(id);
      campo?.addEventListener('input', atualizarCamposResponsavel);
      campo?.addEventListener('change', atualizarCamposResponsavel);
    });
    document.getElementById('pacRespParentesco')?.addEventListener('change', (e) => {
      const outro = document.getElementById('pacRespParentescoOutro');
      outro?.classList.toggle('hidden', e.target.value !== 'Outro');
      if (e.target.value === 'Outro') outro?.focus();
    });
    document.getElementById('btnWhatsappPront')?.addEventListener('click', abrirWhatsApp);
    document.getElementById('btnImprimirOrcamento')?.addEventListener('click', imprimirOrcamentoPaciente);

    // Cadastro / Edição de Paciente + Anamnese
    document.getElementById('formPaciente')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btnSalvarPaciente');
      const editId = document.getElementById('pacEditId').value;
      const payload = {
        nome: document.getElementById('pacNome').value.trim(),
        cpf: document.getElementById('pacCpf').value.trim(),
        data_nascimento: document.getElementById('pacNascimento').value,
        telefone: document.getElementById('pacTelefone').value.trim(),
        email: document.getElementById('pacEmail').value.trim(),
        endereco: document.getElementById('pacEndereco').value.trim(),
        historico_medico: document.getElementById('pacHistMedico').value.trim(),
        doencas_sistemicas: document.getElementById('pacDoencas').value.trim(),
        alergias: document.getElementById('pacAlergias').value.trim(),
        medicamentos_uso: document.getElementById('pacMedicamentos').value.trim(),
        historico_odontologico: document.getElementById('pacHistOdonto').value.trim(),
        observacoes_anamnese: document.getElementById('pacObsAnamnese').value.trim(),
        responsavel_cpf: '',
        responsavel_parentesco: ''
      };
      if (!payload.nome) return;

      // Menor de idade sem CPF próprio: CPF do responsável + grau de parentesco.
      // Fora dessa regra (maior de idade ou com CPF próprio) os dois campos são limpos.
      if (precisaResponsavel(payload)) {
        const respCpf = document.getElementById('pacRespCpf').value.trim();
        const parentesco = lerParentescoForm();
        if (respCpf && !cpfValido(respCpf)) {
          alert('CPF do responsável inválido. Confira os 11 dígitos informados.');
          document.getElementById('pacRespCpf').focus();
          return;
        }
        if (respCpf && !parentesco) {
          alert('Informe o grau de parentesco do responsável.');
          document.getElementById('pacRespParentesco').focus();
          return;
        }
        if (!respCpf && parentesco) {
          alert('Informe o CPF do responsável (ou deixe o parentesco em branco).');
          document.getElementById('pacRespCpf').focus();
          return;
        }
        payload.responsavel_cpf = respCpf ? formatarCPF(respCpf) : '';
        payload.responsavel_parentesco = respCpf ? parentesco : '';
      }

      const isProf = !podeVerContato();
      if (isProf) {
        // Profissional não visualiza nem altera telefone/e-mail: os campos não são enviados.
        // (O backend também ignora esses campos para o perfil Profissional.)
        delete payload.telefone;
        delete payload.email;
      }

      // CPF: identificador único (com ou sem pontuação)
      if (payload.cpf) {
        if (!cpfValido(payload.cpf)) {
          alert('CPF inválido. Confira os 11 dígitos informados (ou deixe em branco se o paciente não tiver CPF no momento).');
          document.getElementById('pacCpf').focus();
          return;
        }
        payload.cpf = formatarCPF(payload.cpf);
        const existente = buscarPorCPF(payload.cpf, editId || null);
        if (existente) {
          avisarCPFDuplicado(existente);
          return;
        }
      } else if (!editId) {
        // Sem CPF: não bloqueia (nomes iguais são permitidos), mas alerta possível duplicidade
        const nomeNorm = normalizarNome(payload.nome);
        const parecido = (window.db?.pacientes || []).find(
          (p) =>
            normalizarNome(p.nome) === nomeNorm &&
            (!payload.data_nascimento || !p.data_nascimento || p.data_nascimento === payload.data_nascimento)
        );
        if (
          parecido &&
          !confirm(
            `Já existe um paciente chamado "${parecido.nome}"${parecido.cpf ? ` (CPF ${formatarCPF(parecido.cpf)})` : ' sem CPF'}${parecido.data_nascimento ? `, nascido em ${fmtDataBR(parecido.data_nascimento)}` : ''}.\n\nPode ser a mesma pessoa. Cadastre o CPF para evitar duplicidade.\n\nDeseja criar mesmo assim um NOVO cadastro?`
          )
        ) {
          return;
        }
      }

      // Status do cadastro (o backend recalcula com os dados completos, inclusive para o Profissional)
      if (!isProf) payload.cadastro_status = calcularStatusCadastro(payload);

      btn.disabled = true;
      btn.textContent = 'Salvando...';
      try {
        let pacId = editId;
        if (editId) {
          await DopinAPI.atualizarPaciente(editId, payload);
        } else {
          const res = await DopinAPI.criarPaciente(payload);
          pacId = res.id;
        }
        resetarFormPaciente();
        const lista = await DopinAPI.listarPacientes();
        window.db.pacientes = lista.pacientes || [];
        renderizarListaPacientes();
        if (pacId) await abrirProntuario(pacId);
      } catch (err) {
        if (err.status === 409 && err.dados?.paciente_id) {
          const lista = await DopinAPI.listarPacientes().catch(() => null);
          if (lista) window.db.pacientes = lista.pacientes || [];
          const existente = (window.db?.pacientes || []).find((p) => p.id === err.dados.paciente_id) || {
            id: err.dados.paciente_id,
            nome: err.dados.paciente_nome || 'Paciente existente',
            cpf: payload.cpf
          };
          avisarCPFDuplicado(existente);
        } else {
          alert(`Erro ao salvar paciente: ${err.message}`);
        }
      } finally {
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="save"></i> Salvar Paciente';
        if (typeof lucide !== 'undefined') lucide.createIcons();
      }
    });

    document.getElementById('btnCancelarEditPaciente')?.addEventListener('click', resetarFormPaciente);
    document.getElementById('btnNovoPaciente')?.addEventListener('click', novoPaciente);
    // Lista: clicar (ou Enter) na linha abre o prontuário; os botões da linha fazem só a sua ação
    const ulPac = document.getElementById('listaPacientes');
    const linhaDoEvento = (e) => (e.target.closest('button, a, input, select, textarea') ? null : e.target.closest('li[data-pac-id]'));
    ulPac?.addEventListener('click', (e) => {
      const li = linhaDoEvento(e);
      if (li) abrirProntuario(li.dataset.pacId);
    });
    ulPac?.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const li = e.target.matches('li[data-pac-id]') ? e.target : null;
      if (!li) return;
      e.preventDefault();
      abrirProntuario(li.dataset.pacId);
    });
    // Excluir (Administração) ou Solicitar exclusão (Recepção), dentro do formulário de edição
    document.getElementById('btnExcluirPacienteForm')?.addEventListener('click', async () => {
      const id = document.getElementById('pacEditId').value;
      const p = (window.db?.pacientes || []).find((x) => x.id === id);
      if (!p) return;
      if (await excluirPaciente(p.id, p.nome)) resetarFormPaciente();
    });
    document.getElementById('buscaPaciente')?.addEventListener('input', renderizarListaPacientes);

    // Voltar e Editar a partir do Prontuário
    document.getElementById('btnVoltarListaPacientes')?.addEventListener('click', () => comTransicao(async () => {
      await salvarTodosOsDentes(); // não perde o que foi digitado no odontograma
      document.getElementById('viewProntuarioPaciente').classList.add('hidden');
      document.getElementById('viewListaPacientes').classList.remove('hidden');
      renderizarListaPacientes();
      window.ConsultorioModule?.marcarNav();
    }));

    document.getElementById('btnEditarCadastroPront')?.addEventListener('click', () => {
      if (!pacienteAtualId) return;
      comTransicao(() => {
        document.getElementById('viewProntuarioPaciente').classList.add('hidden');
        document.getElementById('viewListaPacientes').classList.remove('hidden');
        editarPaciente(pacienteAtualId);
      });
    });

    // Sub-abas internas do Prontuário
    document.querySelectorAll('.subtab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.classList.contains('active')) return;
        comTransicao(() => ativarSubAba(btn.dataset.subtab));
      });
    });
    // Cartões do Resumo levam à aba correspondente
    document.querySelectorAll('[data-ir-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => comTransicao(() => ativarSubAba(btn.dataset.irSubtab)));
    });

    // Procedimento sem dente (no Orçamento): novo ou edição
    document.getElementById('btnProcSemDente')?.addEventListener('click', () => abrirFormSemDente());
    document.getElementById('btnCancelarProcSemDente')?.addEventListener('click', fecharFormSemDente);
    document.getElementById('formProcAdicional')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!pacienteAtualId) return;
      const editId = document.getElementById('procAdicEditId').value;
      const descricao = document.getElementById('procAdicDesc').value.trim();
      const valor = Number(document.getElementById('procAdicValor').value) || 0;
      const status = document.getElementById('procAdicStatus').value;
      if (!descricao) return;
      const btn = document.getElementById('btnSalvarProcSemDente');
      btn.disabled = true;
      try {
        if (editId) await DopinAPI.atualizarProcedimento(pacienteAtualId, editId, { descricao, valor, status });
        else await DopinAPI.criarProcedimento(pacienteAtualId, { dente_fdi: null, descricao, valor, status });
        fecharFormSemDente();
        await carregarDadosProntuario(pacienteAtualId);
      } catch (err) {
        alert(`Erro ao salvar procedimento: ${err.message}`);
      } finally {
        btn.disabled = false;
      }
    });

    // Registrar Pagamento do Paciente (Orçamento)
    document.getElementById('formPagamentoPaciente')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!pacienteAtualId) return;
      try {
        await DopinAPI.criarPagamentoPaciente(pacienteAtualId, {
          data_pagamento: document.getElementById('pagPacData').value,
          valor: Number(document.getElementById('pagPacValor').value) || 0,
          forma_pagamento: document.getElementById('pagPacForma').value,
          observacao: document.getElementById('pagPacObs').value.trim()
        });
        e.target.reset();
        document.getElementById('pagPacData').value = window.hojeISO();
        await carregarDadosProntuario(pacienteAtualId);
      } catch (err) {
        alert(`Erro ao registrar pagamento: ${err.message}`);
      }
    });

    // Modal de Utilização de Procedimento no Orçamento
    document.getElementById('btnCancelarUtilProc')?.addEventListener('click', () => {
      document.getElementById('modalUtilizarProc').classList.add('hidden');
    });

    let registrandoUtilizacao = false; // evita POST duplo com cliques repetidos
    document.getElementById('formUtilizarProc')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!pacienteAtualId || registrandoUtilizacao) return;
      const procId = document.getElementById('utilProcId').value;
      const consultorio = window.sessaoAtual?.modalidade === 'consultorio';
      const botao = e.submitter || e.target.querySelector('button[type="submit"]');
      registrandoUtilizacao = true;
      if (botao) botao.disabled = true;
      try {
        const resUtil = await DopinAPI.utilizarProcedimento(pacienteAtualId, procId, {
          // Consultório: profissional único (o próprio login); sem escolha de especialidade
          dentista_id: consultorio ? (window.sessaoAtual?.dentistaId || '') : document.getElementById('utilProcDentista').value,
          especialidade: consultorio ? '' : document.getElementById('utilProcEsp').value,
          valor_utilizado: Number(document.getElementById('utilProcValor').value) || 0,
          data_utilizacao: document.getElementById('utilProcData').value
        });
        document.getElementById('modalUtilizarProc').classList.add('hidden');
        await carregarDadosProntuario(pacienteAtualId);
        const evolId = resUtil?.evolucao_id;
        avisoRapido('Utilização registrada e lançada na Evolução Clínica.', {
          rotulo: 'Ver evolução',
          acao: () => comTransicao(() => ativarSubAba('evolucao')).then(() => destacarEvolucao(evolId))
        });
        // Consultório: a utilização vira atendimento no Resumo dia — atualiza os dados gerais em segundo plano
        if (consultorio && typeof carregarDadosDaNuvem === 'function') carregarDadosDaNuvem();
      } catch (err) {
        alert(`Erro ao registrar utilização: ${err.message}`);
        if (err.status === 409) await carregarDadosProntuario(pacienteAtualId);
      } finally {
        registrandoUtilizacao = false;
        if (botao) botao.disabled = false;
      }
    });

    // Evolução Clínica (Criar / Editar)
    document.getElementById('formEvolucao')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!pacienteAtualId) return;
      const editId = document.getElementById('evolEditId').value;
      const payload = {
        data_atendimento: document.getElementById('evolData').value,
        descricao: document.getElementById('evolDescricao').value.trim()
      };
      if (!payload.data_atendimento || !payload.descricao) return;

      const btn = document.getElementById('btnSalvarEvolucao');
      btn.disabled = true;
      try {
        if (editId) {
          await DopinAPI.atualizarEvolucao(pacienteAtualId, editId, payload);
        } else {
          await DopinAPI.criarEvolucao(pacienteAtualId, payload);
        }
        resetarFormEvolucao();
        await carregarDadosProntuario(pacienteAtualId);
      } catch (err) {
        alert(`Erro ao salvar evolução: ${err.message}`);
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('btnCancelarEditEvol')?.addEventListener('click', resetarFormEvolucao);

    // Ao escolher o arquivo, sugere o nome dele (sem extensão) para o usuário ajustar
    document.getElementById('docArquivo')?.addEventListener('change', (e) => {
      const campo = document.getElementById('docNome');
      const f = e.target.files?.[0];
      if (!campo || !f) return;
      campo.value = f.name.replace(/\.[a-z0-9]{1,5}$/i, '');
      campo.focus();
      campo.select();
    });

    // Upload de Exames / Anexos (R2)
    document.getElementById('formUploadDocumento')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!pacienteAtualId) return;
      const original = document.getElementById('docArquivo')?.files?.[0];
      if (!original) return;
      const arquivo = renomearArquivo(original, document.getElementById('docNome')?.value);

      const btn = document.getElementById('btnEnviarDocumento');
      btn.disabled = true;
      btn.textContent = 'Enviando...';
      try {
        const fd = new FormData();
        fd.append('arquivo', arquivo);
        fd.append('paciente_id', pacienteAtualId);
        fd.append('categoria', document.getElementById('docCategoria').value);
        await DopinAPI.uploadDocumento(fd);
        e.target.reset();
        await carregarDadosProntuario(pacienteAtualId);
      } catch (err) {
        alert(`Erro ao enviar arquivo: ${err.message}`);
      } finally {
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="upload-cloud"></i> Enviar Arquivo Seguro';
        if (typeof lucide !== 'undefined') lucide.createIcons();
      }
    });
  }

  // Nome digitado pelo usuário + extensão do arquivo escolhido (ex.: "Panorâmica inicial.jpg")
  function renomearArquivo(arquivo, nomeDigitado) {
    const nome = String(nomeDigitado || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!nome) return arquivo;
    const ext = (arquivo.name.match(/\.[a-z0-9]{1,5}$/i) || [''])[0];
    const final = ext && !nome.toLowerCase().endsWith(ext.toLowerCase()) ? nome + ext : nome;
    return new File([arquivo], final, { type: arquivo.type, lastModified: arquivo.lastModified });
  }

  function aplicarPermissoesFormPaciente() {
    const ver = podeVerContato();
    document.getElementById('grpPacTelefone')?.classList.toggle('hidden', !ver);
    document.getElementById('grpPacEmail')?.classList.toggle('hidden', !ver);
  }

  const PARENTESCOS_FIXOS = ['Mãe', 'Pai', 'Responsável Legal', 'Avó', 'Avô', 'Tutor/Curador'];

  function lerParentescoForm() {
    const sel = document.getElementById('pacRespParentesco')?.value || '';
    if (sel !== 'Outro') return sel;
    const outro = document.getElementById('pacRespParentescoOutro')?.value.trim() || '';
    return outro || 'Outro';
  }

  function preencherParentescoForm(valor) {
    const sel = document.getElementById('pacRespParentesco');
    const outro = document.getElementById('pacRespParentescoOutro');
    if (!sel || !outro) return;
    const v = String(valor || '').trim();
    if (!v || PARENTESCOS_FIXOS.includes(v)) {
      sel.value = v;
      outro.value = '';
    } else {
      sel.value = 'Outro';
      outro.value = v === 'Outro' ? '' : v;
    }
    outro.classList.toggle('hidden', sel.value !== 'Outro');
  }

  // Mostra/oculta o bloco do responsável conforme a idade e o CPF digitados.
  // Os valores ficam no formulário enquanto oculto (não se perdem ao corrigir uma data),
  // mas só são enviados quando a regra se aplica (ver submit).
  function atualizarCamposResponsavel() {
    const nasc = document.getElementById('pacNascimento')?.value || '';
    const cpf = document.getElementById('pacCpf')?.value || '';
    const idade = calcularIdade(nasc);
    const hint = document.getElementById('pacIdadeHint');
    if (hint) {
      hint.textContent = idade === null ? '' : `${idade} ${idade === 1 ? 'ano' : 'anos'}${idade < 18 ? ' — menor de idade' : ''}`;
      hint.classList.toggle('hidden', idade === null);
    }
    const mostrar = precisaResponsavel({ data_nascimento: nasc, cpf });
    document.getElementById('grpPacResponsavel')?.classList.toggle('hidden', !mostrar);
    const aviso = document.getElementById('pacResponsavelAviso');
    if (aviso && mostrar) {
      aviso.textContent = `Paciente menor de idade (${idade} ${idade === 1 ? 'ano' : 'anos'}) sem CPF próprio: informe o CPF do responsável e o grau de parentesco.`;
    }
    const cpfHint = document.getElementById('pacCpfHint');
    if (cpfHint) {
      cpfHint.textContent = isMenorDeIdade(nasc)
        ? 'Menor sem CPF? Deixe em branco e informe o CPF do responsável.'
        : 'Identificador único do paciente na clínica.';
    }
  }

  function atualizarAvisoPendente(p) {
    const box = document.getElementById('pacAvisoPendente');
    if (!box) return;
    if (!p || !isCadastroPendente(p)) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    const faltam = camposPendentes(p)
      .filter(({ campo }) => podeVerContato() || campo !== 'telefone')
      .map((c) => c.rotulo);
    box.innerHTML = `<strong>CADASTRO PENDENTE.</strong> ${
      faltam.length ? `Complete: ${window.escapeHTML(faltam.join(', '))}.` : 'Salve para atualizar o status.'
    } Ao salvar com todos os dados obrigatórios, o status muda automaticamente para "Cadastro completo".`;
    box.classList.remove('hidden');
  }

  function resetarFormPaciente() {
    document.getElementById('formPaciente')?.reset();
    document.getElementById('pacEditId').value = '';
    preencherParentescoForm('');
    atualizarCamposResponsavel();
    atualizarAvisoPendente(null);
    aplicarPermissoesFormPaciente();
    document.getElementById('tituloFormPaciente').innerHTML = '<i data-lucide="user-plus"></i> Novo paciente';
    document.getElementById('cardCadastroPaciente')?.classList.add('fechado');
    document.getElementById('btnExcluirPacienteForm')?.classList.add('hidden');
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  function resetarFormEvolucao() {
    document.getElementById('evolEditId').value = '';
    document.getElementById('evolData').value = window.hojeISO();
    document.getElementById('evolDescricao').value = '';
    document.getElementById('tituloFormEvolucao').innerHTML = '<i data-lucide="pen-line"></i> Nova evolução clínica';
    document.getElementById('btnSalvarEvolucao').innerHTML = '<i data-lucide="save"></i> Salvar Evolução';
    document.getElementById('btnCancelarEditEvol')?.classList.add('hidden');
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  function ativarSubAba(nome) {
    document.querySelectorAll('.subtab-btn').forEach((b) => b.classList.toggle('active', b.dataset.subtab === nome));
    document.querySelectorAll('.subtab-panel').forEach((p) => p.classList.toggle('hidden', p.id !== `subtab-${nome}`));
    if (nome === 'documentos' && window.DocumentosModule && typeof window.DocumentosModule.renderizar === 'function') {
      window.DocumentosModule.renderizar(getPacienteAtual());
    }
    if (nome === 'solicitacoes' && window.DocumentosModule && typeof window.DocumentosModule.renderizarSolicitacoes === 'function') {
      window.DocumentosModule.renderizarSolicitacoes(getPacienteAtual());
    }
  }

  // ==================== LISTA DE PACIENTES ====================
  // Desempenho: com milhares de pacientes, a lista só é desenhada com a aba aberta e em partes
  // (LOTE_LISTA por vez, "Mostrar mais" / rolagem). A busca e os filtros continuam valendo para todos.
  const LOTE_LISTA = 100;
  let limiteLista = LOTE_LISTA;
  let assinaturaFiltros = '';
  let observadorMais = null;

  function listaVisivel() {
    const aba = document.getElementById('tab-pacientes');
    const view = document.getElementById('viewListaPacientes');
    return Boolean(aba?.classList.contains('active') && view && !view.classList.contains('hidden'));
  }

  function mostrarMaisPacientes() {
    limiteLista += LOTE_LISTA * 2;
    renderizarListaPacientes();
  }

  function renderizarListaPacientes() {
    const ul = document.getElementById('listaPacientes');
    if (!ul) return;
    if (!listaVisivel()) return; // aba fechada: desenha ao abrir (ativarAba → renderizarTudo)
    const isProf = window.sessaoAtual?.perfil === 'Profissional';
    const cardCad = document.getElementById('cardCadastroPaciente');
    if (cardCad) cardCad.classList.toggle('hidden', isProf && !document.getElementById('pacEditId').value);

    aplicarPermissoesFormPaciente();
    const gestao = !isProf;
    const todos = window.db?.pacientes || [];

    // Filtros que só a gestão (Administração/Recepção) usa
    document.querySelectorAll('#filtrosPacientes .filtro-so-gestao').forEach((el) => el.classList.toggle('hidden', !gestao));
    const contador = document.getElementById('contadorPendentes');
    if (contador) contador.textContent = todos.filter(isCadastroPendente).length;
    const busca = document.getElementById('buscaPaciente');
    if (busca) busca.placeholder = gestao ? 'Buscar por nome, CPF ou telefone...' : 'Buscar por nome ou CPF...';

    // Especialidades: as configuradas + as que aparecem no histórico
    const selEsp = document.getElementById('filtroEspecialidadePac');
    if (selEsp) {
      const atual = selEsp.value;
      const nomes = new Set([
        ...(window.db?.config?.especialidades || []).map((e) => e.nome),
        ...todos.map((p) => p.ultima_especialidade).filter(Boolean)
      ]);
      selEsp.innerHTML =
        '<option value="">Todas as especialidades</option>' +
        [...nomes].sort((x, y) => x.localeCompare(y, 'pt-BR')).map((n) => `<option value="${window.escapeHTML(n)}">${window.escapeHTML(n)}</option>`).join('');
      selEsp.value = nomes.has(atual) ? atual : '';
    }

    const f = lerFiltrosPac();
    const assinatura = JSON.stringify(f);
    if (assinatura !== assinaturaFiltros) {
      assinaturaFiltros = assinatura;
      limiteLista = LOTE_LISTA; // nova busca/filtro: volta ao começo da lista
    }
    const filtrados = todos.filter((p) => pacientePassaFiltros(p, f, gestao));
    atualizarBotaoFiltros();
    // Profissional não cadastra paciente novo (só edita a anamnese)
    document.getElementById('btnNovoPaciente')?.classList.toggle('hidden', isProf);
    const cont = document.getElementById('contadorPacientesFiltro');
    if (cont) cont.textContent = filtrados.length === todos.length ? `${todos.length} paciente(s)` : `${filtrados.length} de ${todos.length} paciente(s)`;

    if (filtrados.length === 0) {
      ul.innerHTML = '<li><span class="hint">Nenhum paciente encontrado com estes filtros.</span></li>';
      return;
    }

    const visiveis = filtrados.slice(0, limiteLista);
    const restantes = filtrados.length - visiveis.length;
    const perfil = window.sessaoAtual?.perfil;
    const verContato = podeVerContato();
    ul.innerHTML = visiveis
      .map((p) => {
        const saldo = isProf ? 0 : saldoDevedor(p);
        const detalhes = [
          p.cpf ? `CPF: ${window.escapeHTML(p.cpf)}` : 'Sem CPF',
          verContato && p.telefone ? `Tel: ${window.escapeHTML(p.telefone)}` : '',
          p.alergias ? `⚠️ Alergia: ${window.escapeHTML(p.alergias)}` : ''
        ]
          .filter(Boolean)
          .join(' • ');
        const indicadores = [
          p.ultima_consulta !== undefined
            ? (p.ultima_consulta ? `Última consulta: ${fmtDataBR(p.ultima_consulta)}` : 'Sem consulta registrada')
            : '',
          p.proximo_agendamento ? `Retorno: ${fmtDataBR(p.proximo_agendamento.slice(0, 10))} ${p.proximo_agendamento.slice(11, 16)}` : '',
          p.ultima_especialidade ? `Últ. especialidade: ${window.escapeHTML(p.ultima_especialidade)}` : ''
        ].filter(Boolean).join(' • ');
        const tagsExtras = [
          Number(p.procedimentos_abertos) > 0 ? '<span class="status-tag andamento" style="margin-left:6px;">Orçamento em aberto</span>' : '',
          saldo > 0.009 ? `<span class="status-tag pendente" style="margin-left:6px;">Deve ${window.fmtBRL(saldo)}</span>` : ''
        ].join('');

        const pendenteExcl = p.status_exclusao === 'pendente';
        const badgeExcl = pendenteExcl
          ? '<span class="status-tag pendente" style="margin-left:6px;">Exclusão pendente</span>'
          : '';
        const badgeCadastro = !isProf && isCadastroPendente(p) ? tagPendente() : '';

        // A linha inteira abre o prontuário; "Excluir" fica dentro do Editar
        return `
          <li class="paciente-linha" data-pac-id="${window.escapeHTML(p.id)}" tabindex="0" role="button" aria-label="Abrir prontuário de ${window.escapeHTML(p.nome)}">
            <div>
              <strong>${window.escapeHTML(p.nome)}</strong>${badgeCadastro}${badgeExcl}${tagsExtras}
              ${detalhes ? `<br><small class="hint">${detalhes}</small>` : ''}
              ${indicadores ? `<br><small class="hint paciente-indicadores">${indicadores}</small>` : ''}
            </div>
            <div class="item-actions">
              <button type="button" class="btn-edit-sm" onclick="ProntuarioModule.editarPaciente('${window.escapeHTML(p.id)}')">
                Editar
              </button>
              <span class="seta-abrir" aria-hidden="true">${SETA_ABRIR}</span>
            </div>
          </li>`;
      })
      .join('') +
      (restantes > 0
        ? `<li class="lista-mais"><button type="button" class="btn btn-outline btn-sm" id="btnMaisPacientes" onclick="ProntuarioModule.mostrarMaisPacientes()">
             Mostrar mais pacientes (${visiveis.length} de ${filtrados.length})</button>
             <small class="hint">Dica: use a busca para achar um paciente direto.</small></li>`
        : '');

    // Ao rolar até o fim, carrega o próximo lote sozinho
    observadorMais?.disconnect();
    const btnMais = document.getElementById('btnMaisPacientes');
    if (btnMais && 'IntersectionObserver' in window) {
      observadorMais = new IntersectionObserver((entradas) => {
        if (entradas.some((e) => e.isIntersecting)) {
          observadorMais.disconnect();
          mostrarMaisPacientes();
        }
      }, { rootMargin: '300px' });
      observadorMais.observe(btnMais);
    }
  }

  // Seta da linha da lista (SVG direto: a lista pode ter milhares de linhas)
  const SETA_ABRIR = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>';

  function editarPaciente(pacienteId) {
    const p = (window.db?.pacientes || []).find((item) => item.id === pacienteId);
    if (!p) return;

    // Consultório: o formulário de cadastro fica na visão "Pacientes"
    if (document.body.classList.contains('visao-prontuarios')) window.ConsultorioModule?.definirVisaoPacientes('');
    document.getElementById('cardCadastroPaciente')?.classList.remove('hidden', 'fechado');
    document.getElementById('pacEditId').value = p.id;
    document.getElementById('pacNome').value = p.nome || '';
    document.getElementById('pacCpf').value = p.cpf || '';
    document.getElementById('pacNascimento').value = p.data_nascimento || '';
    document.getElementById('pacRespCpf').value = p.responsavel_cpf || '';
    preencherParentescoForm(p.responsavel_parentesco);
    atualizarCamposResponsavel();
    document.getElementById('pacTelefone').value = podeVerContato() ? p.telefone || '' : '';
    document.getElementById('pacEmail').value = podeVerContato() ? p.email || '' : '';
    aplicarPermissoesFormPaciente();
    atualizarAvisoPendente(p);
    document.getElementById('pacEndereco').value = p.endereco || '';
    document.getElementById('pacHistMedico').value = p.historico_medico || '';
    document.getElementById('pacDoencas').value = p.doencas_sistemicas || '';
    document.getElementById('pacAlergias').value = p.alergias || '';
    document.getElementById('pacMedicamentos').value = p.medicamentos_uso || '';
    document.getElementById('pacHistOdonto').value = p.historico_odontologico || '';
    document.getElementById('pacObsAnamnese').value = p.observacoes_anamnese || '';

    document.getElementById('tituloFormPaciente').innerHTML =
      `<i data-lucide="edit-3"></i> Editando cadastro e anamnese — ${window.escapeHTML(p.nome)}`;
    const perfil = window.sessaoAtual?.perfil;
    const btnExcl = document.getElementById('btnExcluirPacienteForm');
    if (btnExcl) {
      const pode = perfil === 'Administração' || (perfil === 'Recepção' && p.status_exclusao !== 'pendente');
      btnExcl.classList.toggle('hidden', !pode);
      btnExcl.querySelector('span').textContent = perfil === 'Recepção' ? 'Solicitar exclusão' : 'Excluir paciente';
    }
    if (typeof lucide !== 'undefined') lucide.createIcons();
    abrirFormPaciente();
  }

  async function excluirPaciente(pacienteId, nomePaciente) {
    const perfil = window.sessaoAtual?.perfil;
    if (perfil === 'Profissional') return;

    try {
      if (perfil === 'Administração') {
        if (!confirm(`Tem certeza que deseja excluir permanentemente o paciente "${nomePaciente}" e todo o seu prontuário?`)) return;
        await DopinAPI.excluirPaciente(pacienteId);
        alert('Paciente excluído com sucesso.');
      } else {
        const motivo = prompt(`Informe o motivo para solicitar a exclusão do paciente "${nomePaciente}" (requer aprovação administrativa):`);
        if (!motivo || !motivo.trim()) return;
        await DopinAPI.excluirPaciente(pacienteId, motivo.trim());
        alert('Solicitação de exclusão enviada para aprovação da Administração.');
      }
      const lista = await DopinAPI.listarPacientes();
      window.db.pacientes = lista.pacientes || [];
      renderizarListaPacientes();
      return true;
    } catch (err) {
      alert(`Erro ao processar exclusão do paciente: ${err.message}`);
    }
    return false;
  }

  // ==================== ABRIR PRONTUÁRIO ====================
  // Transição DôPin enquanto o prontuário carrega (transicao.js)
  const comTransicao = (fn) => (window.DopinTransicao ? window.DopinTransicao.executar(fn) : Promise.resolve().then(fn));

  // Alergia em destaque ao lado do nome (aparece em todas as abas do prontuário)
  function seloAlergia(pac) {
    const al = String(pac?.alergias || '').trim();
    if (!al) return '';
    return ` <span class="selo-alergia" title="Alergia registrada na anamnese">${ICONE_ALERTA} Alergia: ${window.escapeHTML(al)}</span>`;
  }

  function abrirProntuario(pacienteId) {
    return comTransicao(() => abrirProntuarioInterno(pacienteId));
  }

  async function abrirProntuarioInterno(pacienteId) {
    // Outro paciente (ex.: aberto pela Agenda): termina de gravar o odontograma do anterior antes da troca,
    // senão o que estava esperando o tempo de digitação iria para o paciente novo
    if (pacienteAtualId && pacienteAtualId !== pacienteId) await salvarTodosOsDentes();
    pacienteAtualId = pacienteId;
    const pac = getPacienteAtual();
    if (!pac) return;

    document.getElementById('viewListaPacientes').classList.add('hidden');
    document.getElementById('viewProntuarioPaciente').classList.remove('hidden');
    window.ConsultorioModule?.marcarNav();

    document.getElementById('prontNomePaciente').innerHTML =
      `Prontuário — ${window.escapeHTML(pac.nome)}${seloAlergia(pac)}${podeVerContato() && isCadastroPendente(pac) ? tagPendente() : ''}`;
    const infoParts = [
      pac.cpf ? `CPF: ${pac.cpf}` : '',
      pac.data_nascimento ? `Nasc.: ${fmtDataBR(pac.data_nascimento)}` : '',
      !pac.cpf && pac.responsavel_cpf
        ? `Responsável${pac.responsavel_parentesco ? ` (${pac.responsavel_parentesco})` : ''}: CPF ${pac.responsavel_cpf}`
        : '',
      podeVerContato() && pac.telefone ? `Tel: ${pac.telefone}` : ''
    ].filter(Boolean);
    document.getElementById('prontInfoPaciente').textContent = infoParts.join(' • ') || 'Sem informações complementares';
    atualizarBotaoWhatsApp(pac);

    // Datas padrão dos formulários internos
    const pagData = document.getElementById('pagPacData');
    if (pagData && !pagData.value) pagData.value = window.hojeISO();
    const evolData = document.getElementById('evolData');
    if (evolData && !evolData.value) evolData.value = window.hojeISO();

    ativarSubAba('resumo');
    fecharFormSemDente();
    renderizarAnamnese(pac);
    await carregarDadosProntuario(pacienteId);
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  async function carregarDadosProntuario(pacienteId) {
    try {
      // Antes de buscar de novo, termina de gravar o que foi digitado nas linhas do odontograma
      await salvarTodosOsDentes();
      const [resProc, resPag, resEvol, resDocs] = await Promise.all([
        DopinAPI.listarProcedimentos(pacienteId),
        DopinAPI.listarPagamentosPaciente(pacienteId),
        DopinAPI.listarEvolucoes(pacienteId),
        DopinAPI.listarDocumentos(pacienteId)
      ]);
      procedimentosAtuais = resProc.procedimentos || [];
      pagamentosAtuais = resPag.pagamentos || [];
      evolucoesAtuais = resEvol.evolucoes || [];
      documentosAtuais = resDocs.documentos || [];

      renderizarOdontograma();
      renderizarOrcamento();
      renderizarEvolucoes();
      renderizarDocumentosR2();
    } catch (err) {
      alert(`Erro ao carregar dados do prontuário: ${err.message}`);
    }
  }

  // ==================== 1. ANAMNESE ====================
  function renderizarAnamnese(pac) {
    const grid = document.getElementById('prontAnamneseGrid');
    if (!grid) return;
    const campos = [
      { label: 'Histórico Médico', val: pac.historico_medico },
      { label: 'Doenças e Condições Sistêmicas', val: pac.doencas_sistemicas },
      { label: 'Alergias', val: pac.alergias, alerta: Boolean((pac.alergias || '').trim()) },
      { label: 'Medicamentos em Uso', val: pac.medicamentos_uso },
      { label: 'Histórico Odontológico', val: pac.historico_odontologico },
      { label: 'Observações Adicionais', val: pac.observacoes_anamnese }
    ];

    grid.innerHTML = campos
      .map(
        (c) => `
        <div class="anamnese-item ${c.alerta ? 'alert-alergia' : ''}">
          <small>${c.alerta ? '⚠️ ' : ''}${c.label}</small>
          <p>${window.escapeHTML(c.val || 'Não informado.')}</p>
        </div>`
      )
      .join('');
  }

  // ==================== 2. ODONTOGRAMA FDI + PROCEDIMENTOS ADICIONAIS ====================
  // Vínculo dente/caixa <-> item de "Procedimentos do Orçamento":
  // cada linha do odontograma (uma por posição, ex.: "15 / 55") fica presa a UM procedimento ainda
  // não utilizado (linhasDente[pos].procId). Esse registro É o item do orçamento (não há cópia).
  // - Digitar: salva sozinho após ESPERA_AUTOSAVE ms sem digitar (ou ao sair do campo). O id do item
  //   novo é gerado aqui, então reenvio/modo offline nunca duplica; editar de novo atualiza o mesmo item.
  // - Apagar o texto: o item vinculado é excluído do orçamento.
  // - Os envios de cada linha vão em fila (um de cada vez), na ordem em que foram feitos.
  // - Depois de "Registrar utilização" o item se solta da linha (continua no orçamento como utilizado)
  //   e a linha fica livre para um novo procedimento no mesmo dente.
  const ESPERA_AUTOSAVE = 800;
  const linhasDente = {}; // pos -> { procId, gravado, timer, fila, enviado }
  // O planejamento mostra só as posições com procedimento; as outras aparecem ao clicar no dente
  const dentesAbertos = new Set();
  const ORDEM_DENTES = [...ARCADA_SUP, ...ARCADA_INF];

  function estadoLinha(pos) {
    if (!linhasDente[pos]) linhasDente[pos] = { procId: null, gravado: false, timer: null, fila: Promise.resolve(), enviado: '' };
    return linhasDente[pos];
  }

  // Item de cada posição: o mais recente ainda não utilizado (linha) e o mais recente de todos (cor da arcada)
  function mapasDoOdontograma() {
    const daLinha = {};
    const daArcada = {};
    procedimentosAtuais
      .filter((p) => p.dente_fdi)
      .forEach((p) => {
        const pos = posicaoDoDente(p.dente_fdi);
        daArcada[pos] = p;
        if (Number(p.utilizado) !== 1) daLinha[pos] = p;
      });
    return { daLinha, daArcada };
  }

  const assinaturaLinha = (d) => (d.descricao ? `${d.dente}|${d.descricao}|${d.valor}|${d.status}` : '');

  function renderizarArcadas() {
    const { daArcada } = mapasDoOdontograma();
    const renderArcada = (lista) =>
      lista
        .map((num) => {
          const item = daArcada[num];
          const dec = deciduoDe(num);
          const ehDec = !!(item && dec && String(item.dente_fdi) === dec);
          const stClass = item ? `st-${classeStatus(item.status)}` : '';
          const rotulo = dec ? `${num} / ${dec}` : num;
          const title = item ? `Dente ${item.dente_fdi}: ${item.descricao} (${item.status})` : `Dente ${rotulo}: Sem registro`;
          const numeros = dec
            ? `<span class="tooth-num${ehDec ? ' inativo' : ''}">${num}</span><span class="tooth-num tooth-num-dec${ehDec ? ' ativo' : ''}">${dec}</span>`
            : `<span class="tooth-num">${num}</span>`;
          return `
            <button type="button" class="tooth-chip ${stClass}" title="${window.escapeHTML(title)}" onclick="ProntuarioModule.focarDente('${num}')">
              ${numeros}
              <span class="tooth-dot"></span>
            </button>`;
        })
        .join('');

    const supEl = document.getElementById('arcadaSuperior');
    const infEl = document.getElementById('arcadaInferior');
    if (supEl) supEl.innerHTML = renderArcada(ARCADA_SUP);
    if (infEl) infEl.innerHTML = renderArcada(ARCADA_INF);
  }

  // Uma linha do planejamento (posição "num"): o vínculo com o item do orçamento é o mesmo de antes
  function linhaDenteHTML(num, daLinha, daArcada) {
    const reg = daLinha[num];
    const ultimoUtilizado = !reg && daArcada[num] && Number(daArcada[num].utilizado) === 1 ? daArcada[num] : null;
    // Vínculo da linha com o item do orçamento (o servidor é a referência ao redesenhar)
    const est = estadoLinha(num);
    if (!est.timer) {
      est.procId = reg ? reg.id : null;
      est.gravado = Boolean(reg);
      est.enviado = reg
        ? assinaturaLinha({ dente: String(reg.dente_fdi), descricao: reg.descricao, valor: Number(reg.valor || 0), status: reg.status })
        : '';
    }
    const desc = reg ? reg.descricao : '';
    const val = reg ? Number(reg.valor || 0) : '';
    const st = reg ? reg.status : 'Pendente';
    const dec = deciduoDe(num);
    const escolhido = denteEscolhido[num] || num;
    const badge = dec
      ? `<span class="tooth-badge tooth-badge-duplo" title="Escolha o dente: permanente (${num}) ou decíduo (${dec})">` +
        `<button type="button" id="odDente_${num}_${num}" class="${escolhido === num ? 'ativo' : ''}" onclick="ProntuarioModule.escolherDente('${num}', '${num}')">${num}</button>` +
        `<span class="sep">/</span>` +
        `<button type="button" id="odDente_${num}_${dec}" class="${escolhido === dec ? 'ativo' : ''}" onclick="ProntuarioModule.escolherDente('${num}', '${dec}')">${dec}</button>` +
        `</span>`
      : `<span class="tooth-badge">${num}</span>`;
    const dicaUtilizado = ultimoUtilizado
      ? ` title="${window.escapeHTML(`Último no dente ${ultimoUtilizado.dente_fdi}: ${ultimoUtilizado.descricao} (utilizado em ${fmtDataBR(ultimoUtilizado.data_utilizacao)}). Digite para orçar um novo procedimento.`)}"`
      : '';

    return `
      <div class="tooth-plan-row" id="toothRow_${num}" data-pos="${num}">
        ${badge}
        <input type="text" id="odDesc_${num}" value="${window.escapeHTML(desc)}" placeholder="O que fazer no dente ${escolhido}..." autocomplete="off"${dicaUtilizado} />
        <input type="number" id="odVal_${num}" step="0.01" min="0" value="${val}" placeholder="R$ 0,00" />
        <select id="odStatus_${num}">
          <option value="Pendente" ${st === 'Pendente' ? 'selected' : ''}>Pendente</option>
          <option value="Em andamento" ${st === 'Em andamento' ? 'selected' : ''}>Em andamento</option>
          <option value="Realizado" ${st === 'Realizado' ? 'selected' : ''}>Realizado</option>
        </select>
        <div class="item-actions">
          <span class="tooth-autosave" id="odInfo_${num}" aria-live="polite">${ultimoUtilizado ? '✓ utilizado' : ''}</span>
          <button type="button" id="odDel_${num}" class="btn-danger-sm${reg ? '' : ' hidden'}" title="Tirar do orçamento" onclick="ProntuarioModule.limparDente('${num}')">×</button>
        </div>
      </div>`;
  }

  // Dente cujo último procedimento já foi utilizado: aparece só como registro (clique no dente para orçar outro)
  function linhaUtilizadaHTML(num, p) {
    return `
      <div class="linha-utilizada" id="toothUsado_${num}" data-pos="${num}">
        <span class="tooth-badge">${window.escapeHTML(p.dente_fdi)}</span>
        <span>${window.escapeHTML(p.descricao)} · ${window.fmtBRL(p.valor_utilizado || p.valor)}</span>
        <span class="status-tag realizado">✓ Utilizado${p.data_utilizacao ? ` em ${fmtDataBR(p.data_utilizacao)}` : ''}</span>
      </div>`;
  }

  const PLANO_VAZIO = '<p class="plano-vazio hint">Nenhum procedimento planejado. Clique em um dente acima para começar.</p>';

  function renderizarOdontograma() {
    const { daLinha, daArcada } = mapasDoOdontograma();
    // Escolhas de linhas e vínculos valem só para o paciente aberto
    if (pacienteDasEscolhas !== pacienteAtualId) {
      Object.keys(denteEscolhido).forEach((k) => delete denteEscolhido[k]);
      Object.keys(linhasDente).forEach((k) => delete linhasDente[k]);
      dentesAbertos.clear();
      pacienteDasEscolhas = pacienteAtualId;
    }
    Object.entries(daArcada).forEach(([pos, p]) => { denteEscolhido[pos] = String(p.dente_fdi); });
    Object.entries(daLinha).forEach(([pos, p]) => { denteEscolhido[pos] = String(p.dente_fdi); });

    renderizarArcadas();

    // Planejamento: só as posições com procedimento (ou abertas com clique no dente)
    const quadContainer = document.getElementById('odontoQuadrantes');
    if (quadContainer) {
      const linhasHtml = ORDEM_DENTES.map((num) => {
        if (daLinha[num] || dentesAbertos.has(num)) return linhaDenteHTML(num, daLinha, daArcada);
        const usado = daArcada[num] && Number(daArcada[num].utilizado) === 1 ? daArcada[num] : null;
        return usado ? linhaUtilizadaHTML(num, usado) : '';
      }).join('');
      quadContainer.innerHTML = linhasHtml || PLANO_VAZIO;
    }
    renderizarSemDente();

  }

  // Clique no dente: abre a linha dele no planejamento (se ainda não estiver lá) e põe o cursor nela
  function focarDente(num) {
    let inp = document.getElementById(`odDesc_${num}`);
    if (!inp) {
      const lista = document.getElementById('odontoQuadrantes');
      if (!lista) return;
      dentesAbertos.add(num);
      const { daLinha, daArcada } = mapasDoOdontograma();
      const tmp = document.createElement('div');
      tmp.innerHTML = linhaDenteHTML(num, daLinha, daArcada).trim();
      const linha = tmp.firstElementChild;
      linha.classList.add('linha-nova');
      lista.querySelector('.plano-vazio')?.remove();
      const usado = document.getElementById(`toothUsado_${num}`);
      if (usado) usado.replaceWith(linha);
      else {
        const idx = ORDEM_DENTES.indexOf(num);
        const depois = [...lista.children].find((el) => ORDEM_DENTES.indexOf(el.dataset.pos) > idx);
        lista.insertBefore(linha, depois || null);
      }
      inp = document.getElementById(`odDesc_${num}`);
    }
    if (inp) {
      inp.scrollIntoView({ behavior: 'smooth', block: 'center' });
      inp.focus({ preventScroll: true });
    }
  }

  // Troca, na linha da posição, entre o dente permanente e o decíduo (ex.: 15 <-> 55)
  function escolherDente(pos, num) {
    if (deciduoDe(pos) === null) return;
    denteEscolhido[pos] = String(num);
    [pos, deciduoDe(pos)].forEach((n) => {
      document.getElementById(`odDente_${pos}_${n}`)?.classList.toggle('ativo', n === String(num));
    });
    const inp = document.getElementById(`odDesc_${pos}`);
    if (inp) inp.placeholder = `O que fazer no dente ${num}...`;
    // Já tem procedimento na linha: o item do orçamento passa para o dente escolhido
    if (inp && inp.value.trim()) agendarSalvarDente(pos, 0);
  }

  // ---------- Salvamento automático das linhas do odontograma ----------
  function lerLinhaDente(pos) {
    return {
      dente: denteEscolhido[pos] || pos,
      descricao: (document.getElementById(`odDesc_${pos}`)?.value || '').trim(),
      valor: Number(document.getElementById(`odVal_${pos}`)?.value) || 0,
      status: document.getElementById(`odStatus_${pos}`)?.value || 'Pendente'
    };
  }

  function mostrarEstadoLinha(pos, estado, detalhe = '') {
    const info = document.getElementById(`odInfo_${pos}`);
    const textos = {
      digitando: 'Salvando…',
      salvando: 'Salvando…',
      salvo: '✓ Salvo',
      removido: 'Removido',
      erro: 'Erro ↻',
      '': ''
    };
    if (info) {
      info.textContent = textos[estado] ?? '';
      info.className = `tooth-autosave${estado === 'erro' ? ' erro' : ''}${estado === 'salvo' || estado === 'removido' ? ' ok' : ''}`;
      const dicas = { removido: 'Removido de Procedimentos do Orçamento', salvo: 'Salvo em Procedimentos do Orçamento' };
      info.title = estado === 'erro' ? `Erro ao salvar: ${detalhe}\nClique para tentar de novo.` : dicas[estado] || '';
      info.onclick = estado === 'erro' ? () => agendarSalvarDente(pos, 0) : null;
    }
    document.getElementById(`odDel_${pos}`)?.classList.toggle('hidden', !linhasDente[pos]?.procId);
  }

  function agendarSalvarDente(pos, espera = ESPERA_AUTOSAVE) {
    const est = estadoLinha(pos);
    clearTimeout(est.timer);
    mostrarEstadoLinha(pos, 'digitando');
    est.timer = setTimeout(() => {
      est.timer = null;
      enfileirarSalvarDente(pos);
    }, espera);
  }

  // Envia já o que estiver esperando o tempo de digitação (ao sair do campo, trocar de tela etc.)
  function salvarDenteAgora(pos) {
    const est = linhasDente[pos];
    if (!est) return Promise.resolve();
    if (est.timer) {
      clearTimeout(est.timer);
      est.timer = null;
      return enfileirarSalvarDente(pos);
    }
    return est.fila;
  }

  function salvarTodosOsDentes() {
    return Promise.all(Object.keys(linhasDente).map((pos) => salvarDenteAgora(pos)));
  }

  function enfileirarSalvarDente(pos) {
    const est = estadoLinha(pos);
    const pacId = pacienteAtualId;
    const dados = lerLinhaDente(pos); // lido agora: cada envio leva o que estava na tela naquele momento
    est.fila = est.fila.then(() => sincronizarDente(pacId, pos, est, dados)).catch(() => {});
    return est.fila;
  }

  const novoIdProcedimento = () =>
    (window.DopinOffline?.novoId ? window.DopinOffline.novoId() : crypto.randomUUID());

  async function sincronizarDente(pacId, pos, est, dados) {
    const assinatura = assinaturaLinha(dados);
    const naTela = () => pacId === pacienteAtualId;
    if (assinatura === est.enviado) {
      if (naTela()) mostrarEstadoLinha(pos, est.procId ? 'salvo' : '');
      return;
    }
    if (naTela()) mostrarEstadoLinha(pos, 'salvando');
    try {
      if (!dados.descricao) {
        // Caixa vazia = sem procedimento: tira o item vinculado do orçamento
        if (est.procId) {
          const id = est.procId;
          await DopinAPI.excluirProcedimento(pacId, id);
          est.procId = null;
          est.gravado = false;
          if (naTela()) procedimentosAtuais = procedimentosAtuais.filter((p) => p.id !== id);
        }
        est.enviado = '';
        if (naTela()) {
          mostrarEstadoLinha(pos, 'removido');
          atualizarResumoDoOrcamento();
        }
        return;
      }

      const payload = { dente_fdi: dados.dente, descricao: dados.descricao, valor: dados.valor, status: dados.status };
      if (!est.procId) est.procId = novoIdProcedimento();
      if (!est.gravado) {
        // POST com id fixo: se já tinha chegado ao servidor, ele avisa e a alteração vai por PUT
        const res = await DopinAPI.criarProcedimento(pacId, { id: est.procId, ...payload });
        if (res?.ja_registrado) await DopinAPI.atualizarProcedimento(pacId, est.procId, payload);
        est.gravado = true;
      } else {
        await DopinAPI.atualizarProcedimento(pacId, est.procId, payload);
      }
      est.enviado = assinatura;

      if (naTela()) {
        const atual = procedimentosAtuais.find((p) => p.id === est.procId);
        if (atual) Object.assign(atual, payload);
        else procedimentosAtuais.push({ id: est.procId, paciente_id: pacId, ...payload, utilizado: 0, criado_em: new Date().toISOString() });
        mostrarEstadoLinha(pos, 'salvo');
        atualizarResumoDoOrcamento();
      }
    } catch (err) {
      if (naTela()) mostrarEstadoLinha(pos, 'erro', err.message);
    }
  }

  // Atualiza orçamento e cores da arcada sem redesenhar as caixas (não atrapalha quem está digitando)
  function atualizarResumoDoOrcamento() {
    renderizarArcadas();
    renderizarOrcamento();
  }

  // Botão "×" da linha: apaga a caixa, o que tira o item do orçamento
  function limparDente(pos) {
    const inp = document.getElementById(`odDesc_${pos}`);
    if (!inp || !inp.value.trim()) return;
    if (!confirm(`Tirar o procedimento do dente ${denteEscolhido[pos] || pos} do orçamento?`)) return;
    inp.value = '';
    const val = document.getElementById(`odVal_${pos}`);
    if (val) val.value = '';
    agendarSalvarDente(pos, 0);
    // Depois de tirar do orçamento, a linha sai do planejamento
    dentesAbertos.delete(pos);
    const pac = pacienteAtualId;
    linhasDente[pos].fila.then(() => salvarTodosOsDentes()).then(() => {
      if (pac === pacienteAtualId && !document.getElementById(`odDesc_${pos}`)?.value.trim()) renderizarOdontograma();
    });
  }

  // Ouvintes únicos no container das linhas (o conteúdo é redesenhado)
  function ligarAutosaveOdontograma() {
    const quad = document.getElementById('odontoQuadrantes');
    if (!quad || quad.dataset.autosave) return;
    quad.dataset.autosave = '1';
    const posDoCampo = (el) => (el?.id || '').match(/^od(Desc|Val|Status)_(\d{2})$/)?.[2] || null;
    quad.addEventListener('input', (e) => {
      const pos = posDoCampo(e.target);
      if (pos && e.target.tagName === 'INPUT') agendarSalvarDente(pos);
    });
    quad.addEventListener('change', (e) => {
      const pos = posDoCampo(e.target);
      if (pos && e.target.tagName === 'SELECT') agendarSalvarDente(pos, 0);
    });
    quad.addEventListener('focusout', (e) => {
      const pos = posDoCampo(e.target);
      if (pos) salvarDenteAgora(pos);
    });
    quad.addEventListener('keydown', (e) => {
      const pos = posDoCampo(e.target);
      if (pos && e.key === 'Enter') {
        e.preventDefault();
        salvarDenteAgora(pos);
      }
    });
    // Fechou/recarregou a página com algo esperando: envia na hora
    window.addEventListener('pagehide', () => { salvarTodosOsDentes(); });
  }

  // Procedimentos sem dente (Odontograma): editar e excluir aqui; excluir um utilizado desfaz a utilização (PR 47)
  function renderizarSemDente() {
    const lista = document.getElementById('listaSemDente');
    if (!lista) return;
    const itens = procedimentosAtuais.filter((p) => !p.dente_fdi);
    if (!itens.length) {
      lista.innerHTML = '<p class="plano-vazio hint">Nenhum procedimento sem dente. Use o botão acima para incluir profilaxia, clareamento, placa...</p>';
      return;
    }
    lista.innerHTML = itens
      .map((p) => {
        const id = window.escapeHTML(p.id);
        const usado = Number(p.utilizado) === 1;
        return `
          <div class="linha-sem-dente">
            <span class="linha-sem-dente__desc"><strong>${window.escapeHTML(p.descricao)}</strong> · ${window.fmtBRL(p.valor)}</span>
            <span class="status-tag ${usado ? 'realizado' : classeStatus(p.status)}">${usado ? `✓ Utilizado${p.data_utilizacao ? ` em ${fmtDataBR(p.data_utilizacao)}` : ''}` : window.escapeHTML(p.status)}</span>
            <span class="item-actions">
              ${usado ? '' : `<button type="button" class="btn-edit-sm" onclick="ProntuarioModule.salvarProcedimentoAdicional('${id}')">Editar</button>`}
              ${usado && !podeDesfazerUtilizacao(p) ? '' : `<button type="button" class="btn-danger-sm" title="Excluir procedimento" onclick="ProntuarioModule.excluirProcedimento('${id}')">×</button>`}
            </span>
          </div>`;
      })
      .join('');
  }

  // "Sem dente" no orçamento: vai para a seção no Odontograma
  function verSemDenteNoOdontograma() {
    comTransicao(() => ativarSubAba('odontograma')).then(() =>
      document.getElementById('secSemDente')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    );
  }

  // Procedimento sem dente: o formulário fica no Odontograma (novo ou edição)
  function abrirFormSemDente(procId = '') {
    const box = document.getElementById('boxProcSemDente');
    const form = document.getElementById('formProcAdicional');
    if (!box || !form) return;
    const p = procId ? procedimentosAtuais.find((x) => x.id === procId) : null;
    form.reset();
    document.getElementById('procAdicEditId').value = p ? p.id : '';
    if (p) {
      document.getElementById('procAdicDesc').value = p.descricao || '';
      document.getElementById('procAdicValor').value = Number(p.valor || 0);
      document.getElementById('procAdicStatus').value = p.status || 'Pendente';
    }
    document.getElementById('tituloProcSemDente').textContent = p ? 'Editar procedimento sem dente' : 'Novo procedimento sem dente';
    document.getElementById('btnSalvarProcSemDente').textContent = p ? 'Salvar' : 'Adicionar ao orçamento';
    box.classList.remove('hidden');
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => document.getElementById('procAdicDesc')?.focus({ preventScroll: true }), 250);
  }

  function fecharFormSemDente() {
    document.getElementById('formProcAdicional')?.reset();
    const id = document.getElementById('procAdicEditId');
    if (id) id.value = '';
    document.getElementById('boxProcSemDente')?.classList.add('hidden');
  }

  // Compatibilidade com chamadas antigas
  function salvarProcedimentoAdicional(procId) {
    abrirFormSemDente(procId);
  }

  // "Dente 16" no orçamento: vai para a linha do dente no Odontograma
  function verDenteNoOdontograma(pos) {
    comTransicao(() => ativarSubAba('odontograma')).then(() => focarDente(pos));
  }

  async function excluirProcedimento(procId) {
    if (!pacienteAtualId) return;
    const proc = procedimentosAtuais.find((p) => p.id === procId);
    const utilizado = Number(proc?.utilizado) === 1;
    const consultorio = window.sessaoAtual?.modalidade === 'consultorio';
    const aviso = utilizado
      ? 'Este procedimento já foi utilizado. Ao excluir, a utilização é desfeita' +
        (consultorio ? ' e o valor sai do faturamento (Resumo dia)' : '') +
        '; a evolução clínica gerada fica no prontuário com a anotação da exclusão.\n\nDeseja excluir?'
      : 'Deseja excluir este procedimento do planejamento e orçamento?';
    if (!confirm(aviso)) return;
    try {
      await DopinAPI.excluirProcedimento(pacienteAtualId, procId);
      await carregarDadosProntuario(pacienteAtualId);
      // Consultório: o faturamento (Resumo dia) vem dos atendimentos — atualiza em segundo plano
      if (consultorio && typeof carregarDadosDaNuvem === 'function') carregarDadosDaNuvem();
    } catch (err) {
      alert(`Erro ao excluir procedimento: ${err.message}`);
    }
  }

  // ==================== 3. ORÇAMENTO & CONTROLE FINANCEIRO ====================
  const ICONE_ALERTA = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>';
  const ICONE_CARTEIRA = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/></svg>';

  function renderizarOrcamento() {
    const totalOrcado = procedimentosAtuais.reduce((s, p) => s + (Number(p.valor) || 0), 0);
    const totalPago = pagamentosAtuais.reduce((s, p) => s + (Number(p.valor) || 0), 0);
    const totalUtilizado = procedimentosAtuais
      .filter((p) => Number(p.utilizado) === 1)
      .reduce((s, p) => s + (Number(p.valor_utilizado || p.valor) || 0), 0);

    const saldoDisponivel = totalPago - totalUtilizado;
    const valorAindaDevido = Math.max(0, totalOrcado - totalPago);

    document.getElementById('orcTotalOrcado').textContent = window.fmtBRL(totalOrcado);
    document.getElementById('orcTotalPago').textContent = window.fmtBRL(totalPago);
    document.getElementById('orcValorDevido').textContent = window.fmtBRL(valorAindaDevido);

    // Saldo (pago − utilizado): aviso só quando há crédito ou quando já se utilizou mais do que foi pago
    const aviso = document.getElementById('orcAvisoSaldo');
    if (aviso) {
      if (saldoDisponivel < -0.009) {
        aviso.className = 'aviso-saldo negativo';
        aviso.innerHTML = `${ICONE_ALERTA}<span><strong>Utilizado acima do pago: ${window.fmtBRL(-saldoDisponivel)}.</strong> Já foram utilizados ${window.fmtBRL(totalUtilizado)} e o paciente pagou ${window.fmtBRL(totalPago)}.</span>`;
      } else if (saldoDisponivel > 0.009) {
        aviso.className = 'aviso-saldo credito';
        aviso.innerHTML = `${ICONE_CARTEIRA}<span><strong>Crédito do paciente: ${window.fmtBRL(saldoDisponivel)}.</strong> Valor pago que ainda não foi utilizado.</span>`;
      } else {
        aviso.className = 'aviso-saldo hidden';
        aviso.innerHTML = '';
      }
    }
    renderizarSituacao();

    // Permissões: Profissional não registra/exclui pagamentos financeiros
    const isProf = window.sessaoAtual?.perfil === 'Profissional';
    document.getElementById('boxRegistrarPagamentoPaciente')?.classList.toggle('hidden', isProf);
    document.getElementById('thAcoesPagPac')?.classList.toggle('hidden', isProf);

    // Tabela de Procedimentos do Orçamento
    const tbodyProc = document.getElementById('orcProcedimentosBody');
    if (tbodyProc) {
      if (procedimentosAtuais.length === 0) {
        tbodyProc.innerHTML = '<tr><td colspan="5">Nenhum procedimento orçado no odontograma ainda.</td></tr>';
      } else {
        tbodyProc.innerHTML = procedimentosAtuais
          .map((p) => {
            const usado = Number(p.utilizado) === 1;
            // Dente ainda não utilizado: leva à linha dele no Odontograma (é lá que se edita)
            const labelDente = !p.dente_fdi
              ? `<button type="button" class="dente-link" title="Editar no Odontograma" onclick="ProntuarioModule.verSemDenteNoOdontograma()">Sem dente</button>`
              : usado
              ? `<strong>Dente ${window.escapeHTML(p.dente_fdi)}</strong>`
              : `<button type="button" class="dente-link" title="Editar no Odontograma" onclick="ProntuarioModule.verDenteNoOdontograma('${window.escapeHTML(posicaoDoDente(p.dente_fdi))}')">Dente ${window.escapeHTML(p.dente_fdi)}</button>`;
            const utilCol =
              Number(p.utilizado) === 1
                ? `<span class="status-tag realizado">✓ Utilizado (${window.fmtBRL(p.valor_utilizado)} em ${fmtDataBR(p.data_utilizacao)})</span>` +
                  (podeDesfazerUtilizacao(p)
                    ? ` <button type="button" class="btn-edit-sm" title="Desfazer a utilização (clique errado)" onclick="ProntuarioModule.desfazerUtilizacao('${window.escapeHTML(p.id)}')">Desfazer</button>`
                    : '')
                : `<button type="button" class="btn-success-sm" onclick="ProntuarioModule.abrirModalUtilizar('${window.escapeHTML(p.id)}')">Registrar Utilização</button>`;

            return `
              <tr>
                <td>${labelDente}</td>
                <td>${window.escapeHTML(p.descricao)}</td>
                <td><strong>${window.fmtBRL(p.valor)}</strong></td>
                <td><span class="status-tag ${classeStatus(p.status)}">${window.escapeHTML(p.status)}</span></td>
                <td>${utilCol}</td>
              </tr>`;
          })
          .join('');
      }
    }

    // Tabela de Pagamentos do Paciente
    const tbodyPag = document.getElementById('orcPagamentosBody');
    if (tbodyPag) {
      if (pagamentosAtuais.length === 0) {
        tbodyPag.innerHTML = `<tr><td colspan="${isProf ? 4 : 5}">Nenhum pagamento registrado para este paciente.</td></tr>`;
      } else {
        tbodyPag.innerHTML = pagamentosAtuais
          .map((pag) => {
            const acao = isProf
              ? ''
              : Number(pag.exclusao_pendente) === 1
                ? '<td><span class="status-tag andamento" title="A Administração ainda vai aprovar ou rejeitar">Exclusão pendente</span></td>'
                : `<td><button type="button" class="btn-danger-sm" onclick="ProntuarioModule.excluirPagamentoPaciente('${window.escapeHTML(pag.id)}')">Excluir</button></td>`;
            return `
              <tr>
                <td>${fmtDataBR(pag.data_pagamento)}</td>
                <td>${window.escapeHTML(pag.forma_pagamento || '-')}</td>
                <td class="text-success"><strong>${window.fmtBRL(pag.valor)}</strong></td>
                <td>${window.escapeHTML(pag.observacao || '-')}</td>
                ${acao}
              </tr>`;
          })
          .join('');
      }
    }
  }

  // Orçamento para entregar ao paciente (impresso ou PDF), em linguagem simples
  function imprimirOrcamentoPaciente() {
    const pac = getPacienteAtual();
    if (!pac) return;
    // Itens digitados no odontograma mas ainda não salvos não entram no orçamento
    const naoSalvos = [...document.querySelectorAll('input[id^="odDesc_"]')].filter((inp) => {
      const dente = inp.id.slice('odDesc_'.length);
      const salvo = procedimentosAtuais.find((p) => p.dente_fdi && posicaoDoDente(p.dente_fdi) === dente);
      const valor = document.getElementById(`odVal_${dente}`)?.value || '';
      if (!salvo) return inp.value.trim() !== '';
      return inp.value.trim() !== String(salvo.descricao || '').trim() || Number(valor || 0) !== Number(salvo.valor || 0);
    }).map((inp) => denteEscolhido[inp.id.slice('odDesc_'.length)] || inp.id.slice('odDesc_'.length));
    if (!procedimentosAtuais.length) {
      alert(naoSalvos.length
        ? `O orçamento ainda está vazio: os dentes ${naoSalvos.join(', ')} foram preenchidos no odontograma, mas não salvos.\n\nClique em "Salvar" em cada dente e depois imprima o orçamento.`
        : 'Este paciente ainda não tem procedimentos no orçamento.\n\nPreencha o odontograma (ou os procedimentos adicionais), clique em "Salvar" em cada item e depois imprima.');
      return;
    }
    if (naoSalvos.length && !confirm(`Os dentes ${naoSalvos.join(', ')} têm alterações no odontograma que ainda não foram salvas e não vão aparecer no orçamento.\n\nImprimir assim mesmo?`)) return;
    if (!window.DocumentosModule?.imprimirOrcamento) {
      alert('Módulo de documentos não carregado. Recarregue a página.');
      return;
    }
    const SITUACAO = {
      Realizado: { situacao: 'Concluído', classe: 'concluido' },
      'Em andamento': { situacao: 'Em andamento', classe: 'andamento' }
    };
    const itens = [...procedimentosAtuais]
      .sort((a, b) => {
        const da = a.dente_fdi ? Number(posicaoDoDente(a.dente_fdi)) : Infinity;
        const dbn = b.dente_fdi ? Number(posicaoDoDente(b.dente_fdi)) : Infinity;
        return da - dbn;
      })
      .map((p) => ({
        dente: p.dente_fdi ? String(p.dente_fdi) : 'Geral',
        descricao: p.descricao || '',
        valor: Number(p.valor) || 0,
        ...(SITUACAO[p.status] || { situacao: 'A fazer', classe: 'afazer' })
      }));
    const pagamentos = [...pagamentosAtuais]
      .sort((a, b) => String(a.data_pagamento || '').localeCompare(String(b.data_pagamento || '')))
      .map((p) => ({ data: p.data_pagamento, forma: p.forma_pagamento || '-', valor: Number(p.valor) || 0 }));
    const orcado = itens.reduce((s, i) => s + i.valor, 0);
    const pago = pagamentos.reduce((s, p) => s + p.valor, 0);

    const cab = window.DocumentosModule.dadosCabecalhoPadrao();
    const sessao = window.sessaoAtual || {};
    let profissional;
    if (sessao.modalidade === 'consultorio') {
      profissional = { nome: cab.profissionalNome, cro: cab.clinicaCro || 'Profissional responsável' };
    } else if (sessao.perfil === 'Profissional') {
      profissional = { nome: sessao.usuario || '', cro: 'Profissional responsável' };
    } else {
      profissional = { nome: cab.clinicaNome, cro: cab.clinicaCro ? `CRO: ${cab.clinicaCro}` : 'Responsável pela clínica' };
    }

    window.DocumentosModule.imprimirOrcamento({
      cabecalho: cab,
      paciente: { nome: pac.nome || '', cpf: pac.cpf || '' },
      data: window.hojeISO(),
      itens,
      pagamentos,
      totais: { orcado, pago, falta: Math.max(0, orcado - pago) },
      profissional,
      validadeDias: 30
    });
  }

  async function abrirModalUtilizar(procId) {
    // O item pode ter acabado de ser digitado no odontograma: garante que já está gravado
    await salvarTodosOsDentes();
    const proc = procedimentosAtuais.find((p) => p.id === procId);
    if (!proc) return;

    document.getElementById('utilProcId').value = proc.id;
    document.getElementById('utilProcTitulo').textContent = `${proc.dente_fdi ? 'Dente ' + proc.dente_fdi + ' — ' : ''}${proc.descricao}`;
    document.getElementById('utilProcValor').value = Number(proc.valor || 0);
    document.getElementById('utilProcData').value = window.hojeISO();

    const dentSelect = document.getElementById('utilProcDentista');
    const dentistas = window.db?.config?.dentistas || [];
    dentSelect.innerHTML = dentistas.length
      ? dentistas.map((d) => `<option value="${window.escapeHTML(d.id)}">${window.escapeHTML(d.nome)}</option>`).join('')
      : `<option value="${window.escapeHTML(window.sessaoAtual?.dentistaId || 'admin')}">${window.escapeHTML(window.sessaoAtual?.usuario || 'Profissional')}</option>`;

    if (window.sessaoAtual?.dentistaId) dentSelect.value = window.sessaoAtual.dentistaId;

    const espSelect = document.getElementById('utilProcEsp');
    const esps = window.db?.config?.especialidades || [];
    espSelect.innerHTML = esps
      .map((e) => `<option value="${window.escapeHTML(e.nome)}">${window.escapeHTML(e.nome)}</option>`)
      .join('');

    document.getElementById('modalUtilizarProc').classList.remove('hidden');
  }

  // Desfazer utilização: quem registrou (autor da evolução gerada) ou a Administração. O servidor confere.
  function podeDesfazerUtilizacao(proc) {
    const s = window.sessaoAtual || {};
    if (s.perfil === 'Administração') return true;
    const meuId = s.usuarioId || s.dentistaId || s.recepcaoId;
    const evol = evolucoesAtuais.find((e) => e.id === `util-evol-${proc.id}`);
    const registrante = evol ? evol.profissional_id : proc.dentista_id;
    return Boolean(meuId) && registrante === meuId;
  }

  let desfazendoUtilizacao = false;
  async function desfazerUtilizacao(procId) {
    if (!pacienteAtualId || desfazendoUtilizacao) return;
    const proc = procedimentosAtuais.find((p) => p.id === procId);
    if (!proc || Number(proc.utilizado) !== 1) return;
    const nome = `${proc.dente_fdi ? `Dente ${proc.dente_fdi} — ` : ''}${proc.descricao}`;
    const consultorio = window.sessaoAtual?.modalidade === 'consultorio';
    const motivo = prompt(
      `Desfazer a utilização de "${nome}"?\n\n` +
        'O procedimento volta para Pendente no orçamento. A evolução clínica gerada continua no prontuário com a anotação "Utilização desfeita"' +
        (consultorio ? ', e o atendimento sai do Resumo dia' : '') +
        '.\n\nMotivo (opcional):',
      ''
    );
    if (motivo === null) return;
    desfazendoUtilizacao = true;
    try {
      await DopinAPI.desfazerUtilizacaoProcedimento(pacienteAtualId, procId, { motivo: motivo.trim() });
      await carregarDadosProntuario(pacienteAtualId);
      avisoRapido('Utilização desfeita. O procedimento voltou para Pendente.');
      if (consultorio && typeof carregarDadosDaNuvem === 'function') carregarDadosDaNuvem();
    } catch (err) {
      alert(`Erro ao desfazer utilização: ${err.message}`);
      if (err.status === 409) await carregarDadosProntuario(pacienteAtualId);
    } finally {
      desfazendoUtilizacao = false;
    }
  }

  async function excluirPagamentoPaciente(pagId) {
    if (!pacienteAtualId) return;
    // Recepção: a exclusão precisa da aprovação da Administração
    const ehRecepcao = window.sessaoAtual?.perfil === 'Recepção';
    let motivo = '';
    if (ehRecepcao) {
      motivo = (prompt('A exclusão será enviada para aprovação da Administração.\n\nInforme o motivo:') || '').trim();
      if (!motivo) return;
    } else if (!confirm('Deseja excluir este pagamento do paciente?')) return;
    try {
      await DopinAPI.excluirPagamentoPaciente(pacienteAtualId, pagId, motivo);
      await carregarDadosProntuario(pacienteAtualId);
      if (ehRecepcao) alert('Pedido de exclusão enviado. O pagamento continua registrado até a Administração aprovar.');
    } catch (err) {
      alert(`Erro ao excluir pagamento: ${err.message}`);
    }
  }

  // ==================== 4. EVOLUÇÃO CLÍNICA ====================
  // Registro do prontuário: só quem escreveu edita; excluir, só a Administração (o servidor confere)
  function podeEditarEvolucao(ev) {
    const s = window.sessaoAtual || {};
    const meuId = s.usuarioId || s.dentistaId || s.recepcaoId;
    return Boolean(meuId) && ev.profissional_id === meuId;
  }
  const podeExcluirEvolucao = () => window.sessaoAtual?.perfil === 'Administração';

  // Resumo: o que falta fazer, quanto falta pagar e a última evolução
  function renderizarSituacao() {
    const aFazer = procedimentosAtuais.filter((p) => Number(p.utilizado) !== 1 && p.status !== 'Realizado').length;
    const totalOrcado = procedimentosAtuais.reduce((s, p) => s + (Number(p.valor) || 0), 0);
    const totalPago = pagamentosAtuais.reduce((s, p) => s + (Number(p.valor) || 0), 0);
    const ultima = evolucoesAtuais.map((e) => String(e.data_atendimento || '')).filter(Boolean).sort().pop();
    const el = (id) => document.getElementById(id);
    if (el('resumoAFazer')) el('resumoAFazer').textContent = aFazer ? `${aFazer} ${aFazer === 1 ? 'procedimento' : 'procedimentos'}` : 'Nenhum';
    if (el('resumoFaltaPagar')) el('resumoFaltaPagar').textContent = window.fmtBRL(Math.max(0, totalOrcado - totalPago));
    if (el('resumoUltimaEvolucao')) el('resumoUltimaEvolucao').textContent = ultima ? fmtDataBR(ultima) : 'Nenhuma';
  }

  function renderizarEvolucoes() {
    renderizarSituacao();
    const container = document.getElementById('listaEvolucoesContainer');
    if (!container) return;

    if (evolucoesAtuais.length === 0) {
      container.innerHTML = '<p class="hint">Nenhuma evolução clínica registrada para este paciente.</p>';
      return;
    }

    container.innerHTML = evolucoesAtuais
      .map(
        (ev) => `
        <div class="evolucao-card" data-evol-id="${window.escapeHTML(ev.id)}">
          <div class="evolucao-card-head">
            <div>
              <span class="evolucao-data">${fmtDataBR(ev.data_atendimento)}</span>
              ${ev.profissional_nome ? `<small class="hint" style="margin-left:8px;">• ${window.escapeHTML(ev.profissional_nome)}</small>` : ''}
            </div>
            <div class="item-actions">
              ${podeEditarEvolucao(ev) ? `<button type="button" class="btn-edit-sm" onclick="ProntuarioModule.editarEvolucao('${window.escapeHTML(ev.id)}')">Editar</button>` : ''}
              ${podeExcluirEvolucao() ? `<button type="button" class="btn-danger-sm" onclick="ProntuarioModule.excluirEvolucao('${window.escapeHTML(ev.id)}')">Excluir</button>` : ''}
            </div>
          </div>
          <div class="evolucao-texto">${window.escapeHTML(ev.descricao)}</div>
        </div>`
      )
      .join('');
  }

  // Destaca por alguns segundos a evolução recém-lançada (ex.: pela utilização do orçamento)
  function destacarEvolucao(evolId) {
    if (!evolId) return;
    if (document.getElementById('subtab-evolucao')?.classList.contains('hidden')) return;
    const card = [...document.querySelectorAll('#listaEvolucoesContainer .evolucao-card')].find((c) => c.dataset.evolId === evolId);
    if (!card) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card.classList.add('evolucao-nova');
    setTimeout(() => card.classList.remove('evolucao-nova'), 4000);
  }

  // Aviso curto no canto da tela (some sozinho)
  function avisoRapido(texto, botao = null) {
    let caixa = document.getElementById('dopinAvisoRapido');
    if (!caixa) {
      caixa = document.createElement('div');
      caixa.id = 'dopinAvisoRapido';
      caixa.className = 'aviso-rapido no-print';
      caixa.setAttribute('role', 'status');
      document.body.appendChild(caixa);
    }
    caixa.innerHTML = `<i data-lucide="check-circle-2"></i><span></span>`;
    caixa.querySelector('span').textContent = texto;
    if (botao) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = botao.rotulo;
      b.addEventListener('click', () => {
        caixa.classList.remove('visivel');
        botao.acao();
      });
      caixa.appendChild(b);
    }
    if (typeof lucide !== 'undefined') lucide.createIcons();
    caixa.classList.add('visivel');
    clearTimeout(avisoRapido.t);
    avisoRapido.t = setTimeout(() => caixa.classList.remove('visivel'), 6000);
  }

  function editarEvolucao(evolId) {
    const ev = evolucoesAtuais.find((e) => e.id === evolId);
    if (!ev || !podeEditarEvolucao(ev)) return;
    document.getElementById('evolEditId').value = ev.id;
    document.getElementById('evolData').value = ev.data_atendimento;
    document.getElementById('evolDescricao').value = ev.descricao;
    document.getElementById('tituloFormEvolucao').innerHTML = '<i data-lucide="edit-3"></i> Editar evolução clínica';
    document.getElementById('btnSalvarEvolucao').innerHTML = '<i data-lucide="save"></i> Atualizar Evolução';
    document.getElementById('btnCancelarEditEvol')?.classList.remove('hidden');
    if (typeof lucide !== 'undefined') lucide.createIcons();
    document.getElementById('formEvolucao')?.scrollIntoView({ behavior: 'smooth' });
  }

  async function excluirEvolucao(evolId) {
    if (!pacienteAtualId || !podeExcluirEvolucao()) return;
    if (!confirm('Deseja excluir permanentemente esta evolução clínica?')) return;
    try {
      await DopinAPI.excluirEvolucao(pacienteAtualId, evolId);
      await carregarDadosProntuario(pacienteAtualId);
    } catch (err) {
      alert(`Erro ao excluir evolução: ${err.message}`);
    }
  }

  // ==================== 5. DOCUMENTOS PRIVADOS (R2) ====================
  function renderizarDocumentosR2() {
    const tbody = document.getElementById('listaDocumentosBody');
    if (!tbody) return;
    if (documentosAtuais.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5">Nenhum arquivo anexado para este paciente.</td></tr>';
      return;
    }

    tbody.innerHTML = documentosAtuais
      .map(
        (doc) => `
        <tr>
          <td class="doc-thumb-col">
            <button type="button" class="doc-thumb" data-doc-id="${window.escapeHTML(doc.id)}" title="Abrir ${window.escapeHTML(doc.nome_original)}" onclick="ProntuarioModule.visualizarDocumento('${window.escapeHTML(doc.id)}')">
              <i data-lucide="${iconeDocumento(doc.mime_type)}"></i>
            </button>
          </td>
          <td><strong>${window.escapeHTML(doc.nome_original)}</strong></td>
          <td>${window.escapeHTML(doc.categoria || 'exame')}</td>
          <td>${fmtTamanhoBytes(doc.tamanho_bytes)}</td>
          <td>
            <div class="item-actions">
              <button type="button" class="btn-edit-sm" onclick="ProntuarioModule.visualizarDocumento('${window.escapeHTML(doc.id)}')">Abrir</button>
              <button type="button" class="btn-danger-sm" onclick="ProntuarioModule.excluirDocumento('${window.escapeHTML(doc.id)}')">Excluir</button>
            </div>
          </td>
        </tr>`
      )
      .join('');
    if (typeof lucide !== 'undefined') lucide.createIcons();
    carregarMiniaturas(documentosAtuais);
  }

  // ---------- Miniaturas dos anexos ----------
  // Imagens: a própria foto reduzida. PDF: a 1ª página (pdf.js, carregado só quando precisa).
  // Ficam guardadas na memória por id para não baixar de novo a cada atualização da lista.
  const miniaturas = new Map(); // id -> dataURL | null (sem miniatura)
  const PDFJS_URL = 'https://unpkg.com/pdfjs-dist@4.10.38/legacy/build/pdf.min.mjs';
  const PDFJS_WORKER_URL = 'https://unpkg.com/pdfjs-dist@4.10.38/legacy/build/pdf.worker.min.mjs';
  const THUMB_PX = 112; // 2x do tamanho exibido, fica nítido em telas retina
  let pdfjsPromise = null;

  function iconeDocumento(mime) {
    if (String(mime || '').startsWith('image/')) return 'image';
    if (mime === 'application/pdf') return 'file-text';
    return 'file';
  }

  function carregarPdfJs() {
    if (!pdfjsPromise) {
      pdfjsPromise = import(PDFJS_URL).then((lib) => {
        lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
        return lib;
      }).catch((err) => { pdfjsPromise = null; throw err; });
    }
    return pdfjsPromise;
  }

  function canvasParaMiniatura(origem, largura, altura) {
    const escala = Math.min(1, THUMB_PX / Math.max(largura, altura));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(largura * escala));
    c.height = Math.max(1, Math.round(altura * escala));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(origem, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  }

  async function miniaturaImagem(blob) {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode();
      return canvasParaMiniatura(img, img.naturalWidth, img.naturalHeight);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function miniaturaPdf(blob) {
    const pdfjs = await carregarPdfJs();
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
    try {
      const pagina = await pdf.getPage(1);
      const base = pagina.getViewport({ scale: 1 });
      const viewport = pagina.getViewport({ scale: THUMB_PX / Math.max(base.width, base.height) });
      const c = document.createElement('canvas');
      c.width = Math.ceil(viewport.width);
      c.height = Math.ceil(viewport.height);
      await pagina.render({ canvasContext: c.getContext('2d'), viewport, background: '#ffffff' }).promise;
      return c.toDataURL('image/jpeg', 0.8);
    } finally {
      pdf.destroy();
    }
  }

  async function gerarMiniatura(doc) {
    const mime = String(doc.mime_type || '');
    if (!mime.startsWith('image/') && mime !== 'application/pdf') return null;
    const blob = await DopinAPI.baixarArquivoBlob(doc.id);
    return mime === 'application/pdf' ? miniaturaPdf(blob) : miniaturaImagem(blob);
  }

  function aplicarMiniatura(docId, dataUrl) {
    if (!dataUrl) return;
    document.querySelectorAll('#listaDocumentosBody .doc-thumb').forEach((btn) => {
      if (btn.dataset.docId !== docId) return;
      btn.innerHTML = '';
      const img = document.createElement('img');
      img.src = dataUrl;
      img.alt = '';
      btn.appendChild(img);
      btn.classList.add('com-imagem');
    });
  }

  async function carregarMiniaturas(docs) {
    const fila = [];
    docs.forEach((doc) => {
      if (miniaturas.has(doc.id)) aplicarMiniatura(doc.id, miniaturas.get(doc.id));
      else fila.push(doc);
    });
    if (!fila.length || !navigator.onLine) return;
    // Até 3 downloads por vez para não travar a conexão do consultório
    const trabalhar = async () => {
      while (fila.length) {
        const doc = fila.shift();
        try {
          const dataUrl = await gerarMiniatura(doc);
          miniaturas.set(doc.id, dataUrl);
          aplicarMiniatura(doc.id, dataUrl);
        } catch (err) {
          // Sem miniatura: fica o ícone. Sem internet tenta de novo depois; arquivo ilegível não tenta mais.
          if (navigator.onLine) miniaturas.set(doc.id, null);
          console.warn('Miniatura indisponível:', doc.nome_original, err);
        }
      }
    };
    await Promise.all([trabalhar(), trabalhar(), trabalhar()]);
  }

  async function visualizarDocumento(docId) {
    try {
      const blob = await DopinAPI.baixarArquivoBlob(docId);
      const urlTemp = URL.createObjectURL(blob);
      window.open(urlTemp, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(urlTemp), 60000);
    } catch (err) {
      alert(`Erro ao abrir arquivo: ${err.message}`);
    }
  }

  async function excluirDocumento(docId) {
    if (!confirm('Deseja excluir permanentemente este arquivo?')) return;
    try {
      await DopinAPI.excluirDocumento(docId);
      if (pacienteAtualId) await carregarDadosProntuario(pacienteAtualId);
    } catch (err) {
      alert(`Erro ao excluir arquivo: ${err.message}`);
    }
  }

  // Alterações feitas sem internet foram enviadas: atualiza o prontuário aberto
  window.addEventListener('dopin:sincronizado', () => {
    if (pacienteAtualId) carregarDadosProntuario(pacienteAtualId);
  });

  window.ProntuarioModule = {
    init,
    renderizarListaPacientes,
    mostrarMaisPacientes,
    abrirProntuario,
    editarPaciente,
    excluirPaciente,
    focarDente,
    escolherDente,
    limparDente,
    salvarProcedimentoAdicional,
    verDenteNoOdontograma,
    verSemDenteNoOdontograma,
    excluirProcedimento,
    abrirModalUtilizar,
    desfazerUtilizacao,
    imprimirOrcamentoPaciente,
    excluirPagamentoPaciente,
    editarEvolucao,
    excluirEvolucao,
    visualizarDocumento,
    excluirDocumento,
    getPacienteAtual
  };

  // Utilitários compartilhados com o Mapa Diário (script.js)
  window.PacienteUtils = {
    normalizarCPF,
    cpfValido,
    formatarCPF,
    buscarPorCPF,
    calcularStatusCadastro,
    calcularIdade,
    precisaResponsavel,
    isCadastroPendente,
    podeVerContato,
    telefoneWhatsApp,
    abrirConversaWhatsApp,
    tagPendente,
    avisarCPFDuplicado
  };
})();
