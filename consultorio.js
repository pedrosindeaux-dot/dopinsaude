// ==================== MODALIDADE CONSULTÓRIO (DÔPIN SAÚDE) ====================
// 1) Navegação enxuta: Agenda • Pacientes • Prontuários • Resumo dia • Configuração
//    ("Pacientes" e "Prontuários" usam a mesma aba de pacientes, em visões diferentes)
// 2) Resumo dia: atendimentos do dia (inclusive as utilizações do orçamento), total faturado
//    e saídas simples (descrição + valor)
// 3) Banco de medicamentos dentro de Configuração (o mesmo bloco é movido, sem duplicar)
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
    const blocos = ['cardFormMedicamento', 'cardListaMedicamentos'].map((id) => document.getElementById(id)).filter(Boolean);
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
    if (sincronizando || typeof carregarDadosDaNuvem !== 'function') return;
    sincronizando = true;
    try { await carregarDadosDaNuvem(); } finally { sincronizando = false; }
  }

  function init() {
    document.getElementById('formResumoSaida')?.addEventListener('submit', salvarSaida);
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
    calcularResumo
  };

  document.addEventListener('DOMContentLoaded', init);
})();
