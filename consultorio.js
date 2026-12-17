// ==================== MODALIDADE CONSULTÓRIO (DÔPIN SAÚDE) ====================
// 1) Navegação enxuta: Agenda • Cadastro • Prontuários • Resumo dia • Configuração
//    ("Pacientes" e "Prontuários" usam a mesma aba de pacientes, em visões diferentes)
// 2) Resumo dia: atendimentos do dia (inclusive as utilizações do orçamento), total faturado
//    e saídas simples (descrição + valor)
// 3) Banco de medicamentos dentro de Configuração (o mesmo bloco é movido, sem duplicar)
// 4) Resumo do mês: faturamento + atendidos, desmarcados e faltosos (status reais da Agenda)
// Na Clínica nada disso muda: o módulo só age com body.modo-consultorio.
(function () {
  const esc = (v) => window.escapeHTML(v ?? '');
  const brl = (v) => window.fmtBRL(v);
  const dataBR = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '-');
  const ativo = () => document.body.classList.contains('modo-consultorio');
  const dataDia = () => document.getElementById('dataAtiva')?.value || window.db?.dataServidor || window.hojeISO();
  const hojeServidor = () => window.db?.dataServidor || window.hojeISO();

  // ---------- Navegação: visão "Pacientes" (cadastro + lista) x "Prontuários" (escolher e abrir) ----------
  let visaoPacientes = ''; // '' = Pacientes | 'prontuarios'

  function prontuarioAberto() {
    const v = document.getElementById('viewProntuarioPaciente');
    return Boolean(v && !v.classList.contains('hidden'));
  }

  function definirVisaoPacientes(visao) {
    visaoPacientes = visao === 'prontuarios' ? 'prontuarios' : '';
    if (!ativo()) return;
    const lista = document.getElementById('viewListaPacientes');
    const pront = document.getElementById('viewProntuarioPaciente');
    // "Pacientes" sempre volta para a lista; "Prontuários" mantém o prontuário aberto, se houver
    if (visaoPacientes === '' && prontuarioAberto()) {
      pront.classList.add('hidden');
      lista.classList.remove('hidden');
    }
    document.body.classList.toggle('visao-prontuarios', visaoPacientes === 'prontuarios');
    window.ProntuarioModule?.renderizarListaPacientes();
    marcarNav();
  }

  // Destaca o botão certo da barra (os dois apontam para a aba "pacientes")
  function marcarNav() {
    if (!ativo()) return;
    const secao = document.querySelector('.tab-content.active');
    if (!secao || secao.id !== 'tab-pacientes') return;
    const visao = prontuarioAberto() ? 'prontuarios' : visaoPacientes;
    document.querySelectorAll('.tab-btn[data-tab="pacientes"]').forEach((b) =>
      b.classList.toggle('active', (b.dataset.visao || '') === visao)
    );
  }

  // ---------- Banco de medicamentos: dentro de Configuração no Consultório ----------
  function posicionarMedicamentos(consultorio) {
    const blocos = ['medBarraNovo', 'cardFormMedicamento', 'cardListaMedicamentos'].map((id) => document.getElementById(id)).filter(Boolean);
    const destino = consultorio
      ? document.getElementById('configMedicamentosSlot')
      : document.getElementById('tab-medicamentos');
    if (!destino) return;
    blocos.forEach((el) => { if (el.parentElement !== destino) destino.appendChild(el); });
  }

  // Campos do modal "Registrar Utilização" que não existem no Consultório (profissional único, sem especialidades)
  function ajustarModalUtilizacao(consultorio) {
    ['utilProcDentista', 'utilProcEsp'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.required = !consultorio;
    });
  }

  function aplicar(consultorio) {
    posicionarMedicamentos(consultorio);
    ajustarModalUtilizacao(consultorio);
    if (!consultorio) {
      visaoPacientes = '';
      document.body.classList.remove('visao-prontuarios');
    }
  }

  function abaInicial() {
    return ativo() ? 'agenda' : 'mapa';
  }

  // ---------- Resumo dia ----------
  function calcularResumo(data) {
    const atendimentos = (window.db?.atendimentos || []).filter((a) => a.data === data);
    const saidas = (window.db?.saidas || []).filter((s) => s.data === data && s.origem !== 'Desconto Produção');
    const faturado = atendimentos.reduce((s, a) => s + (Number(a.valorPago) || 0), 0);
    const totalSaidas = saidas.reduce((s, x) => s + (Number(x.valor) || 0), 0);
    return { atendimentos, saidas, faturado, totalSaidas, saldo: faturado - totalSaidas };
  }

  function renderizarResumo() {
    const secao = document.getElementById('tab-resumo');
    if (!secao || !window.db) return;
    const data = dataDia();
    const r = calcularResumo(data);

    const titulo = document.getElementById('resumoDataTitulo');
    if (titulo) titulo.textContent = data === hojeServidor() ? `Hoje, ${dataBR(data)}` : dataBR(data);
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('resumoFaturado', brl(r.faturado));
    set('resumoQtd', `${r.atendimentos.length} atendimento${r.atendimentos.length === 1 ? '' : 's'}`);
    set('resumoSaidas', brl(r.totalSaidas));
    set('resumoSaldo', brl(r.saldo));
    document.getElementById('resumoSaldo')?.classList.toggle('text-danger', r.saldo < 0);

    const corpoAt = document.getElementById('resumoAtendimentosBody');
    if (corpoAt) {
      corpoAt.innerHTML = r.atendimentos.length
        ? r.atendimentos.map((a) => `
            <tr>
              <td><strong>${esc(a.paciente)}</strong></td>
              <td>${esc(a.procedimento)}</td>
              <td>${esc(a.formaNome || '-')}</td>
              <td class="text-right"><strong>${brl(a.valorPago)}</strong></td>
            </tr>`).join('')
        : '<tr><td colspan="4" class="hint">Nenhum atendimento neste dia. As utilizações registradas no orçamento do paciente aparecem aqui automaticamente.</td></tr>';
    }

    const lista = document.getElementById('resumoSaidasLista');
    if (lista) {
      lista.innerHTML = r.saidas.length
        ? r.saidas.map((s) => `
            <li>
              <div><strong>${esc(s.descricaoFinal || s.categoria)}</strong></div>
              <div class="item-actions">
                <strong class="text-danger">${brl(s.valor)}</strong>
                ${s.vinculoTipo ? '' : `<button type="button" class="btn-danger-sm" onclick="ConsultorioModule.excluirSaida('${esc(s.id)}')">Excluir</button>`}
              </div>
            </li>`).join('')
        : '<li class="hint">Nenhuma saída neste dia.</li>';
    }

    renderizarResumoMes();
  }

  // ---------- Resumo do mês ----------
  const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const pad2 = (n) => String(n).padStart(2, '0');
  let mesResumo = '';              // 'AAAA-MM' exibido (começa no mês atual)
  const cacheAgMes = new Map();    // 'AAAA-MM' → agendamentos do mês (vindos do D1)
  let seqAgMes = 0;

  const mesAtual = () => hojeServidor().slice(0, 7);
  function somarMeses(ym, n) {
    const [a, m] = ym.split('-').map(Number);
    const d = new Date(a, m - 1 + n, 1);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  }
  function ultimoDiaDoMes(ym) {
    const [a, m] = ym.split('-').map(Number);
    return `${ym}-${pad2(new Date(a, m, 0).getDate())}`;
  }
  const resumoAtivo = () => document.getElementById('tab-resumo')?.classList.contains('active');

  // Cálculo puro (também usado nos testes): faturamento pelos atendimentos lançados;
  // contadores pelos status dos agendamentos do mês
  function calcularResumoMes(ym, agendamentos = null) {
    const atendimentos = (window.db?.atendimentos || []).filter((a) => String(a.data || '').startsWith(ym));
    const faturamento = Math.round(atendimentos.reduce((s, a) => s + (Number(a.valorPago) || 0), 0) * 100) / 100;
    const lista = Array.isArray(agendamentos) ? agendamentos.filter((g) => String(g.data || '').startsWith(ym)) : null;
    const comStatus = (st) => (lista || []).filter((g) => g.status === st);
    return {
      faturamento,
      lancamentos: atendimentos.length,
      agendaCarregada: Boolean(lista),
      atendidos: comStatus('atendido'),
      desmarcados: comStatus('desmarcado'),
      faltosos: comStatus('faltou')
    };
  }

  function preencherSeletoresMes() {
    const selMes = document.getElementById('resumoMesSel');
    const selAno = document.getElementById('resumoAnoSel');
    if (!selMes || !selAno) return;
    if (!selMes.options.length) {
      selMes.innerHTML = MESES.map((n, i) => `<option value="${pad2(i + 1)}">${n}</option>`).join('');
    }
    const anoSel = Number(mesResumo.slice(0, 4));
    const anoHoje = Number(mesAtual().slice(0, 4));
    const ini = Math.min(2025, anoSel);
    const fim = Math.max(anoHoje + 1, anoSel);
    const anos = [];
    for (let a = fim; a >= ini; a--) anos.push(a);
    if (selAno.dataset.faixa !== `${ini}-${fim}`) {
      selAno.innerHTML = anos.map((a) => `<option value="${a}">${a}</option>`).join('');
      selAno.dataset.faixa = `${ini}-${fim}`;
    }
    selMes.value = mesResumo.slice(5, 7);
    selAno.value = String(anoSel);
  }

  function avisoMes(texto, erro = false) {
    const el = document.getElementById('rmAviso');
    if (!el) return;
    el.textContent = texto || '';
    el.classList.toggle('hidden', !texto);
    el.classList.toggle('text-danger', Boolean(erro));
  }

  const pacientesDiferentes = (lista) => new Set(lista.map((g) => g.paciente_id || g.paciente_nome)).size;
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

  function renderizarResumoMes() {
    if (!document.getElementById('cardResumoMes') || !window.db) return;
    if (!mesResumo) mesResumo = mesAtual();
    preencherSeletoresMes();
    document.getElementById('resumoMesAtual')?.classList.toggle('hidden', mesResumo === mesAtual());

    const r = calcularResumoMes(mesResumo, cacheAgMes.get(mesResumo));
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('rmFaturamento', brl(r.faturamento));
    set('rmFaturamentoInfo', plural(r.lancamentos, 'atendimento lançado', 'atendimentos lançados'));
    const contador = (lista) => (r.agendaCarregada ? String(lista.length) : '…');
    set('rmAtendidos', contador(r.atendidos));
    set('rmDesmarcados', contador(r.desmarcados));
    set('rmFaltosos', contador(r.faltosos));
    if (r.agendaCarregada) {
      set('rmAtendidosInfo', plural(pacientesDiferentes(r.atendidos), 'paciente atendido', 'pacientes diferentes atendidos'));
      set('rmDesmarcadosInfo', r.desmarcados.length ? plural(pacientesDiferentes(r.desmarcados), 'paciente', 'pacientes') : 'Nenhum agendamento desmarcado');
      set('rmFaltososInfo', r.faltosos.length ? plural(pacientesDiferentes(r.faltosos), 'paciente faltou', 'pacientes faltaram') : 'Nenhuma falta no mês');
    }

    const corpo = document.getElementById('rmListaBody');
    if (corpo) {
      const lista = [...r.desmarcados, ...r.faltosos].sort((a, b) => `${a.data} ${a.hora}`.localeCompare(`${b.data} ${b.hora}`));
      corpo.innerHTML = !r.agendaCarregada
        ? '<tr><td colspan="4" class="hint">Carregando a agenda do mês...</td></tr>'
        : lista.length
          ? lista.map((g) => `
              <tr>
                <td>${dataBR(g.data)}</td>
                <td>${esc(g.hora)}</td>
                <td><strong>${esc(g.paciente_nome)}</strong></td>
                <td><span class="rm-tag ${g.status === 'faltou' ? 'faltou' : 'desmarcado'}">${g.status === 'faltou' ? 'Faltou' : 'Desmarcado'}</span></td>
              </tr>`).join('')
          : '<tr><td colspan="4" class="hint">Nenhum paciente desmarcado ou faltoso neste mês.</td></tr>';
    }
  }

  // Busca no servidor (D1) os agendamentos do mês — sempre que a aba abre, o mês muda ou a agenda é alterada
  async function carregarAgendamentosMes(ym, forcar = false) {
    if (!ym || typeof DopinAPI === 'undefined' || !DopinAPI.getToken()) return;
    if (!forcar && cacheAgMes.has(ym)) return;
    const seq = ++seqAgMes;
    if (!cacheAgMes.has(ym)) avisoMes('Carregando a agenda do mês...');
    try {
      const res = await DopinAPI.listarAgendamentos(`${ym}-01`, ultimoDiaDoMes(ym));
      cacheAgMes.set(ym, res.agendamentos || []);
      if (seq === seqAgMes) avisoMes('');
    } catch (err) {
      if (seq === seqAgMes) avisoMes(`Não foi possível carregar a agenda do mês: ${err.message}`, true);
    }
    if (ym === mesResumo) renderizarResumoMes();
  }

  function irParaMes(ym) {
    if (!/^\d{4}-\d{2}$/.test(ym)) return;
    mesResumo = ym;
    renderizarResumoMes();
    carregarAgendamentosMes(ym, true);
  }

  function limparResumoMes() {
    cacheAgMes.clear();
    mesResumo = '';
    seqAgMes++;
  }

  function aoAlterarAgenda() {
    cacheAgMes.clear();
    if (ativo() && resumoAtivo()) carregarAgendamentosMes(mesResumo || mesAtual(), true);
  }

  let salvandoSaida = false; // evita lançamento duplo com cliques repetidos
  async function salvarSaida(evento) {
    evento.preventDefault();
    if (salvandoSaida) return;
    const inpDesc = document.getElementById('resumoSaidaDesc');
    const inpValor = document.getElementById('resumoSaidaValor');
    const descricao = inpDesc.value.trim();
    const valor = Math.round((Number(inpValor.value) || 0) * 100) / 100;
    if (!descricao) { alert('Informe a descrição da saída.'); inpDesc.focus(); return; }
    if (valor <= 0) { alert('Informe um valor maior que zero.'); inpValor.focus(); return; }

    const data = dataDia();
    const botao = document.getElementById('btnResumoSalvarSaida');
    salvandoSaida = true;
    if (botao) { botao.disabled = true; botao.textContent = 'Salvando...'; }
    try {
      await DopinAPI.criarSaida({
        data,
        categoria: 'OUTROS',
        descricaoFinal: descricao.slice(0, 200),
        dentistaId: null,
        origem: 'Consultório',
        valor,
        obs: '',
        // No Consultório não há aprovação: o Worker aprova direto; o texto só atende versões antigas do Worker
        justificativaRetroativa: data < hojeServidor() ? 'Lançado pelo Resumo do dia (Consultório)' : ''
      });
      evento.target.reset();
      await carregarDadosDaNuvem(); // traz do servidor: a lista e o total já saem da fonte persistida
    } catch (err) {
      alert(`Erro ao salvar saída: ${err.message}`);
    } finally {
      salvandoSaida = false;
      if (botao) { botao.disabled = false; botao.textContent = 'Salvar'; }
    }
  }

  async function excluirSaida(id) {
    if (!confirm('Excluir esta saída?')) return;
    try {
      await DopinAPI.excluirSaida(id);
      await carregarDadosDaNuvem();
    } catch (err) {
      alert(`Erro ao excluir saída: ${err.message}`);
    }
  }

  // Ao abrir o Resumo dia, busca os dados mais recentes (ex.: utilização registrada agora no prontuário)
  let sincronizando = false;
  async function aoAtivarResumo() {
    renderizarResumo();
    carregarAgendamentosMes(mesResumo || mesAtual(), true);
    if (sincronizando || typeof carregarDadosDaNuvem !== 'function') return;
    sincronizando = true;
    try { await carregarDadosDaNuvem(); } finally { sincronizando = false; }
  }

  function init() {
    document.getElementById('formResumoSaida')?.addEventListener('submit', salvarSaida);

    const valorSel = () => `${document.getElementById('resumoAnoSel').value}-${document.getElementById('resumoMesSel').value}`;
    document.getElementById('resumoMesSel')?.addEventListener('change', () => irParaMes(valorSel()));
    document.getElementById('resumoAnoSel')?.addEventListener('change', () => irParaMes(valorSel()));
    document.getElementById('resumoMesAnterior')?.addEventListener('click', () => irParaMes(somarMeses(mesResumo || mesAtual(), -1)));
    document.getElementById('resumoMesProximo')?.addEventListener('click', () => irParaMes(somarMeses(mesResumo || mesAtual(), 1)));
    document.getElementById('resumoMesAtual')?.addEventListener('click', () => irParaMes(mesAtual()));
    window.addEventListener('dopin:agenda-alterada', aoAlterarAgenda);
  }

  window.ConsultorioModule = {
    init,
    aplicar,
    abaInicial,
    definirVisaoPacientes,
    marcarNav,
    renderizarResumo,
    aoAtivarResumo,
    excluirSaida,
    calcularResumo,
    calcularResumoMes,
    limpar: limparResumoMes, // ao sair da conta: nada do mês fica em cache para a próxima sessão
    renderizarResumoMes,
    irParaMes
  };

  document.addEventListener('DOMContentLoaded', init);
})();
