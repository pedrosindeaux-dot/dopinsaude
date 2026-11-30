// ==================== MÓDULO: ASSINATURA DôPin (ASAAS) ====================
// 1) Interceptor global do fetch: toda resposta da API é inspecionada.
//    • 402 + codigo ASSINATURA_BLOQUEADA → tela cheia de acesso bloqueado (com botão de regularizar)
//    • header X-Assinatura-Status (TRIAL / OVERDUE_GRACE) → banner no topo
// 2) Checkout: assinar (escolhe dia 5/10/15/20 + cartão) ou atualizar o cartão.
// 3) Card "Assinatura DôPin Saúde" em Configurações.
// Os dados do cartão só existem nos campos do formulário até o envio: vão ao Worker por HTTPS,
// que repassa ao Asaas. Nada é guardado no navegador.
(function () {
  const $ = (id) => document.getElementById(id);
  const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const dataBR = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
  const dataHoraBR = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? dataBR(iso) : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
  };
  const isAdmin = () => window.sessaoAtual?.perfil === 'Administração';

  let ultimoStatus = null;     // último resumo de assinatura recebido
  let modoCheckout = 'assinar';
  let bannerFechado = false;

  // ---------- 1. INTERCEPTOR GLOBAL ----------
  const fetchOriginal = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const resp = await fetchOriginal(input, init);
    try {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (typeof API_BASE_URL !== 'undefined' && url.startsWith(API_BASE_URL) && window.sessaoAtual && window.sessaoAtual.perfil !== 'SuperAdmin') {
        if (resp.status === 402) {
          const dados = await resp.clone().json().catch(() => ({}));
          if (dados?.codigo === 'ASSINATURA_BLOQUEADA') mostrarBloqueio(dados.assinatura || {});
        } else if (resp.ok) {
          const st = resp.headers.get('X-Assinatura-Status');
          if (st) mostrarBanner(st, resp.headers.get('X-Assinatura-Ate'));
          else if (!url.includes('/billing/')) esconderBanner();
        }
      }
    } catch {
      // o interceptor nunca pode quebrar a requisição original
    }
    return resp;
  };

  // ---------- 2. BANNER (TRIAL / CARÊNCIA) ----------
  function mostrarBanner(status, ate) {
    const el = $('bannerAssinatura');
    if (!el || bannerFechado) return;
    let texto = '';
    let botao = '';
    if (status === 'OVERDUE_GRACE') {
      texto = `<strong>Não conseguimos cobrar a mensalidade do DôPin.</strong> O acesso continua liberado até <strong>${dataHoraBR(ate)}</strong>. ${isAdmin() ? 'Atualize o cartão para evitar o bloqueio.' : 'Avise a Administração da clínica.'}`;
      botao = isAdmin() ? '<button type="button" class="btn btn-sm btn-primary" data-acao="cartao">Atualizar cartão</button>' : '';
      el.className = 'banner-assinatura grave no-print';
    } else if (status === 'TRIAL') {
      const hoje = window.db?.dataServidor || new Date().toISOString().slice(0, 10);
      const dias = Math.max(0, Math.round((new Date(`${ate}T12:00:00Z`) - new Date(`${hoje}T12:00:00Z`)) / 86400000));
      if (!isAdmin() && dias > 3) return esconderBanner();
      texto = `<strong>Período de teste gratuito</strong> até ${dataBR(ate)} (${dias === 0 ? 'último dia' : `${dias} dia${dias > 1 ? 's' : ''}`}). ${isAdmin() ? 'Assine para continuar sem interrupção.' : 'A Administração precisa assinar para continuar usando.'}`;
      botao = isAdmin() ? '<button type="button" class="btn btn-sm btn-primary" data-acao="assinar">Assinar agora</button>' : '';
      el.className = 'banner-assinatura no-print';
    } else {
      return esconderBanner();
    }
    el.innerHTML = `<span class="banner-assinatura-texto">${texto}</span>${botao}<button type="button" class="banner-fechar" data-acao="fechar" aria-label="Fechar aviso">×</button>`;
    el.classList.remove('hidden');
  }

  function esconderBanner() {
    $('bannerAssinatura')?.classList.add('hidden');
  }

  // ---------- 3. TELA DE BLOQUEIO (402) ----------
  function mostrarBloqueio(assin) {
    ultimoStatus = assin;
    const tela = $('telaBloqueioAssinatura');
    if (!tela) return;
    $('bloqMensagem').textContent = assin.mensagem || 'O acesso da clínica está pausado. Regularize a assinatura para voltar a usar o sistema.';
    const podePagar = Boolean(assin.pode_pagar);
    $('bloqSemPermissao').classList.toggle('hidden', podePagar);
    const btn = $('btnBloqRegularizar');
    btn.classList.toggle('hidden', !podePagar);
    btn.textContent = assin.tem_assinatura ? 'Atualizar cartão e regularizar' : 'Assinar agora';
    btn.dataset.modo = assin.tem_assinatura ? 'cartao' : 'assinar';
    esconderBanner();
    tela.classList.remove('hidden');
    document.body.classList.add('assinatura-bloqueada');
  }

  function esconderBloqueio() {
    $('telaBloqueioAssinatura')?.classList.add('hidden');
    document.body.classList.remove('assinatura-bloqueada');
  }

  // ---------- 4. CHECKOUT ----------
  function primeiraCobrancaPrevista(dia) {
    const s = ultimoStatus || {};
    const hoje = window.db?.dataServidor || new Date().toISOString().slice(0, 10);
    let base = hoje;
    if (s.status === 'TRIAL' && s.trial_ends_at && hoje <= s.trial_ends_at) {
      const d = new Date(`${s.trial_ends_at}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 1);
      base = d.toISOString().slice(0, 10);
    }
    const [ano, mes, d] = base.split('-').map(Number);
    if (d <= dia) return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
    return new Date(Date.UTC(ano, mes, dia)).toISOString().slice(0, 10);
  }

  function atualizarPrevisao() {
    const dia = Number(document.querySelector('input[name="ckDia"]:checked')?.value || 10);
    const s = ultimoStatus || {};
    const emTrial = s.status === 'TRIAL';
    $('ckPrimeira').textContent = `Primeira cobrança em ${dataBR(primeiraCobrancaPrevista(dia))}${emTrial ? ', depois do período de teste' : ''}. Depois, todo dia ${dia}.`;
  }

  async function abrirCheckout(modo) {
    if (!isAdmin()) return;
    modoCheckout = modo === 'cartao' ? 'cartao' : 'assinar';
    try {
      const r = await DopinAPI.billingStatus();
      ultimoStatus = r.assinatura || ultimoStatus;
    } catch {
      // segue com o último status conhecido
    }
    const s = ultimoStatus || {};
    if (modoCheckout === 'assinar' && s.tem_assinatura) modoCheckout = 'cartao';
    $('ckTitulo').textContent = modoCheckout === 'cartao' ? 'Atualizar cartão de crédito' : 'Assinar o DôPin Saúde';
    $('ckPreco').textContent = `${brl(s.valor_plano || 149)}/mês`;
    $('ckPlanoInfo').textContent = modoCheckout === 'cartao'
      ? (s.status === 'SUSPENDED' || s.status === 'OVERDUE_GRACE'
        ? 'O novo cartão será usado já para pagar a mensalidade em atraso.'
        : 'O novo cartão passa a ser usado nas próximas cobranças.')
      : `${window.sessaoAtual?.modalidade === 'consultorio' ? 'Plano Consultório' : 'Plano único'} · acesso completo · cartão de crédito recorrente`;
    $('ckGrupoDia').classList.toggle('hidden', modoCheckout === 'cartao');
    $('ckConfirmar').textContent = modoCheckout === 'cartao' ? 'Salvar cartão' : 'Confirmar assinatura';
    $('ckMsg').classList.add('hidden');
    const email = $('ckEmail');
    if (!email.value) email.value = window.db?.config?.clinica?.email || '';
    atualizarPrevisao();
    $('modalCheckout').classList.remove('hidden');
    $('ckNumero').focus();
  }

  function limparCartao() {
    ['ckNumero', 'ckNomeCartao', 'ckValidade', 'ckCvv'].forEach((id) => { if ($(id)) $(id).value = ''; });
  }

  function fecharCheckout() {
    limparCartao();
    $('modalCheckout').classList.add('hidden');
  }

  function erroCheckout(texto) {
    const el = $('ckMsg');
    el.textContent = texto;
    el.classList.remove('hidden');
  }

  async function enviarCheckout(e) {
    e.preventDefault();
    const [mes, ano] = $('ckValidade').value.split('/').map((x) => x.trim());
    const payload = {
      cartao: {
        numero: $('ckNumero').value,
        nomeImpresso: $('ckNomeCartao').value,
        mesValidade: mes || '',
        anoValidade: ano || '',
        cvv: $('ckCvv').value
      },
      titular: {
        nome: $('ckNomeCartao').value,
        cpfCnpj: $('ckDoc').value,
        email: $('ckEmail').value,
        telefone: $('ckTelefone').value,
        cep: $('ckCep').value,
        numeroEndereco: $('ckNumeroEnd').value
      }
    };
    if (modoCheckout === 'assinar') payload.diaVencimento = Number(document.querySelector('input[name="ckDia"]:checked')?.value || 0);

    const btn = $('ckConfirmar');
    const rotulo = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Processando...';
    $('ckMsg').classList.add('hidden');
    try {
      const r = modoCheckout === 'cartao'
        ? await DopinAPI.billingAtualizarCartao(payload)
        : await DopinAPI.billingAssinar(payload);
      ultimoStatus = r.assinatura || ultimoStatus;
      fecharCheckout();
      esconderBloqueio();
      bannerFechado = false;
      esconderBanner();
      alert(r.mensagem || 'Pronto!');
      if (typeof carregarDadosDaNuvem === 'function') await carregarDadosDaNuvem();
      renderizarCard();
    } catch (err) {
      if (err.status === 409 && err.dados?.codigo === 'SEM_ASSINATURA') {
        modoCheckout = 'assinar';
        $('ckTitulo').textContent = 'Assinar o DôPin Saúde';
        $('ckGrupoDia').classList.remove('hidden');
        btn.textContent = 'Confirmar assinatura';
        erroCheckout('A assinatura anterior foi cancelada. Escolha o dia de vencimento e confirme para assinar de novo.');
        return;
      }
      erroCheckout(err.message || 'Não foi possível processar. Tente novamente.');
    } finally {
      btn.disabled = false;
      if (btn.textContent === 'Processando...') btn.textContent = rotulo;
      $('ckCvv').value = ''; // CVV nunca fica no formulário depois de uma tentativa
    }
  }

  // Máscaras simples
  function mascarar(id, fn) {
    $(id)?.addEventListener('input', (e) => { e.target.value = fn(e.target.value); });
  }
  const soDig = (v) => String(v || '').replace(/\D/g, '');

  // ---------- 5. CARD EM CONFIGURAÇÕES ----------
  async function renderizarCard() {
    const box = $('assinaturaResumo');
    if (!box) return;
    if (!isAdmin()) {
      $('cardAssinatura')?.classList.add('hidden');
      return;
    }
    $('cardAssinatura')?.classList.remove('hidden');
    try {
      const r = await DopinAPI.billingStatus();
      ultimoStatus = r.assinatura || {};
    } catch (err) {
      box.innerHTML = `<p class="error-text">Não foi possível carregar a assinatura: ${window.escapeHTML(err.message)}</p>`;
      return;
    }
    const s = ultimoStatus;
    const linha = (rotulo, valor) => (valor ? `<div class="assin-item"><span>${rotulo}</span><strong>${valor}</strong></div>` : '');
    let etiqueta = '';
    if (s.isento) etiqueta = '<span class="status-tag realizado">Cortesia vitalícia</span>';
    else if (s.status === 'TRIAL') etiqueta = '<span class="status-tag andamento">Período de teste</span>';
    else if (s.status === 'ACTIVE') etiqueta = '<span class="status-tag realizado">Ativa</span>';
    else if (s.status === 'OVERDUE_GRACE') etiqueta = '<span class="status-tag pendente">Pagamento pendente</span>';
    else etiqueta = '<span class="status-tag cadastro-pendente">Bloqueada</span>';

    const botoes = s.isento
      ? ''
      : s.tem_assinatura
        ? '<button type="button" class="btn btn-outline" data-acao="cartao">Atualizar cartão</button>'
        : '<button type="button" class="btn btn-primary" data-acao="assinar">Assinar agora</button>';

    box.innerHTML = `
      <div class="assin-topo">${etiqueta}<span class="assin-preco">${brl(s.valor_plano)}/mês</span></div>
      <div class="assin-grade">
        ${s.isento ? linha('Situação', 'Sem cobrança — uso gratuito') : ''}
        ${!s.isento && s.status === 'TRIAL' ? linha('Teste gratuito até', dataBR(s.trial_ends_at)) : ''}
        ${!s.isento && s.status === 'OVERDUE_GRACE' ? linha('Acesso liberado até', dataHoraBR(s.grace_period_ends_at)) : ''}
        ${!s.isento && s.tem_preco_especial ? linha('Preço especial', s.preco_especial_ate ? `até ${dataBR(s.preco_especial_ate)} · depois ${brl(s.valor_cheio)}/mês` : 'Desconto aplicado') : ''}
        ${!s.isento && s.billing_day ? linha('Vencimento', `Todo dia ${s.billing_day}`) : ''}
        ${!s.isento && s.proxima_cobranca ? linha('Próxima cobrança', dataBR(s.proxima_cobranca)) : ''}
        ${!s.isento && s.cartao_final ? linha('Cartão', `${window.escapeHTML(s.cartao_bandeira || 'Cartão')} final ${window.escapeHTML(s.cartao_final)}`) : ''}
      </div>
      ${!s.pagamento_configurado && !s.isento ? '<p class="hint">O pagamento online ainda não foi ativado pelo DôPin.</p>' : ''}
      <div class="assin-acoes">${s.pagamento_configurado ? botoes : ''}</div>`;
  }

  function limpar() {
    ultimoStatus = null;
    bannerFechado = false;
    esconderBanner();
    esconderBloqueio();
    if ($('modalCheckout')) fecharCheckout();
  }

  // ---------- INICIALIZAÇÃO ----------
  document.addEventListener('DOMContentLoaded', () => {
    // Botões dentro do banner e do card (delegação)
    document.addEventListener('click', (e) => {
      const alvo = e.target.closest('[data-acao]');
      if (!alvo || !(alvo.closest('#bannerAssinatura') || alvo.closest('#assinaturaResumo'))) return;
      const acao = alvo.dataset.acao;
      if (acao === 'fechar') { bannerFechado = true; esconderBanner(); }
      if (acao === 'assinar') abrirCheckout('assinar');
      if (acao === 'cartao') abrirCheckout('cartao');
    });
    $('btnBloqRegularizar')?.addEventListener('click', (e) => abrirCheckout(e.currentTarget.dataset.modo));
    $('btnBloqSair')?.addEventListener('click', () => {
      esconderBloqueio();
      if (typeof encerrarSessao === 'function') encerrarSessao();
    });
    $('ckFechar')?.addEventListener('click', fecharCheckout);
    $('ckCancelar')?.addEventListener('click', fecharCheckout);
    $('formCheckout')?.addEventListener('submit', enviarCheckout);
    document.querySelectorAll('input[name="ckDia"]').forEach((r) => r.addEventListener('change', atualizarPrevisao));

    mascarar('ckNumero', (v) => soDig(v).slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 '));
    mascarar('ckValidade', (v) => { const d = soDig(v).slice(0, 4); return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d; });
    mascarar('ckCvv', (v) => soDig(v).slice(0, 4));
    mascarar('ckCep', (v) => { const d = soDig(v).slice(0, 8); return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d; });
    mascarar('ckDoc', (v) => {
      const d = soDig(v).slice(0, 14);
      if (d.length <= 11) return d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
      return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');
    });
    mascarar('ckTelefone', (v) => {
      const d = soDig(v).slice(0, 11);
      if (d.length <= 2) return d;
      if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
      return `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}`;
    });
  });

  window.BillingModule = { renderizarCard, limpar, abrirCheckout, mostrarBloqueio, mostrarBanner };
})();
