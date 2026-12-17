// ==================== MÓDULO: CELULAR ====================
// • Barra fixa embaixo (Dia, Agenda, Pacientes, Financeiro, Mais) no lugar da barra de abas.
//   Cada botão só "clica" no botão original da aba, então permissões, senha das abas protegidas
//   e renderização seguem exatamente o mesmo caminho do computador.
// • "Mais" reúne Aprovações, Configurações, Resumo dia, Medicamentos (para quem não tem
//   Configurações), Atualizar dados e Sair.
// • Atendimentos do dia em cartões curtos: tocar no cartão mostra os detalhes e as ações.
// Tudo isso só aparece em telas de até 760px (CSS); no computador nada muda.
(function () {
  const $ = (id) => document.getElementById(id);
  const visivel = (id) => {
    const b = $(id);
    if (!b || b.classList.contains('hidden')) return false;
    // Botões agrupados (Financeiro/Medicamentos) ficam escondidos de propósito, mas existem
    if (b.classList.contains('agrupada')) return true;
    const consultorio = document.body.classList.contains('modo-consultorio');
    if (consultorio && b.classList.contains('so-clinica')) return false;
    if (!consultorio && b.classList.contains('so-consultorio')) return false;
    // A barra de abas some no celular, mas o botão em si continua com o display dele
    return getComputedStyle(b).display !== 'none';
  };

  const FINANCEIRO = ['caixa', 'saidas', 'pagamentos', 'geral'];
  const DO_MAIS = ['aprovacoes', 'config', 'medicamentos', 'resumo'];

  let barra;
  let menu;

  function montar() {
    const shell = $('appShell');
    if (!shell || barra) return;
    barra = document.createElement('nav');
    barra.className = 'cel-barra no-print';
    barra.setAttribute('aria-label', 'Menu');
    menu = document.createElement('div');
    menu.className = 'cel-mais-menu no-print';
    menu.id = 'celMaisMenu';
    shell.append(barra, menu);
    barra.addEventListener('click', irPara);
    menu.addEventListener('click', irPara);
    document.addEventListener('click', (e) => {
      if (!menu.classList.contains('aberto')) return;
      if (e.target.closest('.cel-mais-menu, .cel-barra')) return;
      menu.classList.remove('aberto');
    });
    const badge = $('badgeAprovacoes');
    if (badge) new MutationObserver(sincronizar).observe(badge, { attributes: true, childList: true, characterData: true, subtree: true });

    // Atendimentos do dia: toque no cartão abre/fecha os detalhes
    $('tabelaMapa')?.addEventListener('click', (e) => {
      if (!window.matchMedia('(max-width: 760px)').matches) return;
      if (e.target.closest('button, a, input, select, label')) return;
      const tr = e.target.closest('tbody tr');
      if (tr && tr.cells.length > 3) tr.classList.toggle('cel-aberto');
    });
  }

  function irPara(e) {
    const b = e.target.closest('[data-alvo]');
    if (!b) return;
    if (b.dataset.alvo === 'mais') {
      menu.classList.toggle('aberto');
      b.setAttribute('aria-expanded', menu.classList.contains('aberto') ? 'true' : 'false');
      return;
    }
    menu.classList.remove('aberto');
    $(b.dataset.alvo)?.click();
    window.scrollTo(0, 0);
  }

  function sincronizar() {
    montar();
    if (!barra) return;
    const ativa = document.querySelector('.tab-content.active')?.id?.replace('tab-', '') || '';
    const consultorio = document.body.classList.contains('modo-consultorio');
    const itens = [
      ['navTabMapa', 'clipboard-list', 'Dia', ['mapa']],
      ['navTabAgenda', 'calendar-days', 'Agenda', ['agenda']],
      ['navTabPacientes', 'folder-heart', consultorio ? 'Cadastro' : 'Pacientes', ['pacientes']],
      ['navTabProntuarios', 'file-heart', 'Prontuários', []],
      ['navTabFinanceiro', 'wallet', 'Financeiro', FINANCEIRO],
    ].filter(([id]) => visivel(id));
    const semConfig = !visivel('navTabConfig');
    const extras = [
      ['navTabAprovacoes', 'shield-check', 'Aprovações'],
      ['navTabConfig', 'settings', consultorio ? 'Configuração' : 'Configurações'],
      ['navTabResumo', 'wallet', 'Resumo dia'],
      ...(semConfig ? [['navTabMedicamentos', 'pill', 'Banco de Medicamentos']] : []),
    ].filter(([id]) => visivel(id));

    const badge = $('badgeAprovacoes');
    const qtd = badge && !badge.classList.contains('hidden') && extras.some(([id]) => id === 'navTabAprovacoes') ? badge.textContent.trim() : '';
    const visaoProntuarios = document.body.classList.contains('visao-prontuarios');
    const ativo = (id, abas) => {
      if (id === 'navTabProntuarios') return ativa === 'pacientes' && visaoProntuarios;
      if (id === 'navTabPacientes') return ativa === 'pacientes' && !(consultorio && visaoProntuarios);
      return abas.includes(ativa);
    };
    const maisAtivo = DO_MAIS.includes(ativa);
    const html =
      itens
        .map(([id, icone, rotulo, abas]) => `<button type="button" data-alvo="${id}" class="${ativo(id, abas) ? 'active' : ''}"><i data-lucide="${icone}"></i>${rotulo}</button>`)
        .join('') +
      `<button type="button" data-alvo="mais" aria-controls="celMaisMenu" aria-expanded="false" class="${maisAtivo ? 'active' : ''}"><i data-lucide="menu"></i>Mais${qtd ? `<span class="nav-badge-count">${qtd}</span>` : ''}</button>`;
    const htmlMais =
      extras
        .map(([id, icone, rotulo]) => `<button type="button" data-alvo="${id}" class="${id === 'navTabMedicamentos' ? (ativa === 'medicamentos' ? 'active' : '') : ativo(id, [$(id)?.dataset.tab]) ? 'active' : ''}"><i data-lucide="${icone}"></i> ${rotulo}${id === 'navTabAprovacoes' && qtd ? ` <span class="nav-badge-count">${qtd}</span>` : ''}</button>`)
        .join('') +
      '<button type="button" data-alvo="btnSincronizar"><i data-lucide="refresh-cw"></i> Atualizar dados</button>' +
      '<button type="button" data-alvo="btnSair"><i data-lucide="log-out"></i> Sair</button>';

    let mudou = false;
    if (barra.dataset.html !== html) {
      barra.innerHTML = html;
      barra.dataset.html = html;
      barra.style.setProperty('--n', itens.length + 1);
      mudou = true;
    }
    if (menu.dataset.html !== htmlMais) {
      menu.innerHTML = htmlMais;
      menu.dataset.html = htmlMais;
      mudou = true;
    }
    if (mudou && window.lucide?.createIcons) {
      try { window.lucide.createIcons(); } catch { /* sem ícones: os textos continuam */ }
    }
  }

  window.CelularModule = { sincronizar };
})();
