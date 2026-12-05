// ==================== INTEGRAÇÃO OPCIONAL COM O GOOGLE AGENDA (CONSULTÓRIO) ====================
// • A agenda do DôPin continua sendo a principal (padrão: "usar apenas a agenda do DôPin").
// • Conectar: o Worker gera o link de autorização do Google (OAuth); o Google devolve o navegador
//   para o Worker (/google/callback), que guarda o acesso e volta para cá com ?google=conectado.
// • Espelhar: cada agendamento criado, alterado ou excluído é copiado para o Google Agenda pelo Worker.
(function () {
  const el = (id) => document.getElementById(id);
  let estado = null;
  let ocupado = false;

  const podeUsar = () =>
    window.sessaoAtual?.perfil === 'Administração' && document.body.classList.contains('modo-consultorio');

  function mensagem(texto, erro = false) {
    const m = el('gaMensagem');
    if (!m) return;
    m.textContent = texto || '';
    m.classList.toggle('text-danger', Boolean(erro));
  }

  function dataHora(valor) {
    if (!valor) return '';
    const d = new Date(`${String(valor).replace(' ', 'T')}Z`); // o D1 grava em UTC
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  }

  function render() {
    if (!el('cardGoogleAgenda')) return;
    const s = estado;
    el('gaAvisoConfig').classList.toggle('hidden', !(s && s.configurado === false && !s.falhaStatus));
    const icone = el('gaStatusIcone');
    const titulo = el('gaStatusTitulo');
    const detalhe = el('gaStatusDetalhe');
    const conectado = Boolean(s?.conectado);
    const espelhando = conectado && s.modo === 'espelhar';

    icone.className = `ga-bolinha${s?.ultimo_erro ? ' erro' : conectado ? ' on' : ''}`;
    if (!s) {
      titulo.textContent = 'Verificando...';
      detalhe.textContent = '';
    } else {
      titulo.textContent = conectado ? `Conectado: ${s.email || 'conta Google'}` : 'Nenhuma conta Google conectada';
      if (s.ultimo_erro) detalhe.textContent = `Atenção: ${s.ultimo_erro}`;
      else if (espelhando) {
        detalhe.textContent = s.ultima_sincronizacao
          ? `Espelhamento ativo • última cópia em ${dataHora(s.ultima_sincronizacao)}`
          : 'Espelhamento ativo';
      } else if (conectado) detalhe.textContent = 'Espelhamento desligado: usando só a agenda do DôPin.';
      else detalhe.textContent = s.configurado ? 'Conecte sua conta para poder espelhar os agendamentos.' : '';
    }

    const btnCon = el('gaBtnConectar');
    btnCon.classList.toggle('hidden', conectado);
    btnCon.disabled = ocupado || !s || s.configurado === false;
    el('gaBtnDesconectar').classList.toggle('hidden', !conectado);
    el('gaBtnDesconectar').disabled = ocupado;

    const modo = espelhando ? 'espelhar' : 'interna';
    document.querySelectorAll('input[name="gaModo"]').forEach((r) => {
      r.checked = r.value === modo;
      r.disabled = ocupado || (r.value === 'espelhar' && !conectado);
    });
    el('gaBtnSincronizar').classList.toggle('hidden', !espelhando);
    el('gaBtnSincronizar').disabled = ocupado;
    el('gaLinkAbrir').classList.toggle('hidden', !conectado);
  }

  async function carregar() {
    if (!podeUsar() || !el('cardGoogleAgenda')) return;
    try {
      estado = await DopinAPI.googleStatus();
    } catch (err) {
      estado = { configurado: false, conectado: false, modo: 'interna', falhaStatus: true };
      mensagem(`Não foi possível verificar a integração: ${err.message}`, true);
    }
    render();
  }

  async function executar(acao) {
    if (ocupado) return;
    ocupado = true;
    render();
    try {
      await acao();
    } catch (err) {
      mensagem(err.message || 'Erro na integração com o Google Agenda.', true);
    } finally {
      ocupado = false;
      await carregar();
    }
  }

  async function conectar() {
    if (ocupado) return;
    ocupado = true;
    render();
    mensagem('Abrindo a tela de autorização do Google...');
    try {
      const r = await DopinAPI.googleConectar();
      window.location.href = r.url; // volta para o DôPin com ?google=conectado
    } catch (err) {
      ocupado = false;
      mensagem(err.message, true);
      render();
    }
  }

  function desconectar() {
    if (!confirm('Desconectar o Google Agenda?\n\nOs eventos já copiados continuam no seu Google Agenda; novos agendamentos deixam de ser enviados. A agenda do DôPin não muda.')) return;
    executar(async () => {
      await DopinAPI.googleDesconectar();
      mensagem('Conta Google desconectada. Usando só a agenda do DôPin.');
    });
  }

  // Envia em lotes (o servidor processa poucos por vez) os agendamentos de hoje até 90 dias à frente
  async function sincronizarTudo() {
    let offset = 0;
    let enviados = 0;
    let falhas = 0;
    let ultimoErro = '';
    for (let volta = 0; volta < 60; volta++) {
      const r = await DopinAPI.googleSincronizar(offset);
      enviados += r.enviados || 0;
      falhas += r.falhas || 0;
      if (r.erro) ultimoErro = r.erro;
      offset = r.processados;
      if (!r.restantes) break;
      mensagem(`Sincronizando... ${r.processados} de ${r.total}`);
    }
    if (falhas) throw new Error(`${enviados} enviado(s), ${falhas} com erro. Último erro: ${ultimoErro}`);
    mensagem(enviados
      ? `${enviados} agendamento(s) dos próximos 90 dias copiado(s) para o Google Agenda.`
      : 'Tudo certo: não há agendamentos futuros para copiar. Os próximos irão automaticamente.');
  }

  function trocarModo(modo) {
    const atual = estado?.conectado && estado.modo === 'espelhar' ? 'espelhar' : 'interna';
    if (modo === atual) return;
    estado = { ...estado, modo }; // mostra a escolha já marcada enquanto salva (o servidor confirma em seguida)
    executar(async () => {
      await DopinAPI.googlePreferencia(modo);
      if (modo === 'espelhar') {
        mensagem('Espelhamento ativado. Copiando os próximos agendamentos...');
        await sincronizarTudo();
      } else {
        mensagem('Pronto: usando só a agenda do DôPin. Nada mais será enviado ao Google.');
      }
    });
  }

  // Volta da tela do Google (?google=conectado|cancelado|erro): avisa e limpa o endereço
  function tratarRetornoOAuth() {
    const params = new URLSearchParams(window.location.search);
    const situacao = params.get('google');
    if (!situacao) return;
    const msg = params.get('google_msg') || '';
    params.delete('google');
    params.delete('google_msg');
    const resto = params.toString();
    try {
      history.replaceState(null, '', `${window.location.pathname}${resto ? `?${resto}` : ''}${window.location.hash}`);
    } catch { /* ignora */ }
    const texto = situacao === 'conectado'
      ? 'Conta Google conectada!\n\nEm Configurações → Integração com Google Agenda, escolha "Espelhar meus agendamentos no Google Agenda" para começar a copiar a agenda.'
      : `Google Agenda não conectado.\n\n${msg || 'Tente novamente.'}`;
    setTimeout(() => alert(texto), 300);
  }

  function limpar() {
    estado = null;
    ocupado = false;
    mensagem('');
    render();
  }

  function init() {
    el('gaBtnConectar')?.addEventListener('click', conectar);
    el('gaBtnDesconectar')?.addEventListener('click', desconectar);
    el('gaBtnSincronizar')?.addEventListener('click', () => executar(async () => {
      mensagem('Sincronizando...');
      await sincronizarTudo();
    }));
    document.querySelectorAll('input[name="gaModo"]').forEach((r) =>
      r.addEventListener('change', () => { if (r.checked) trocarModo(r.value); })
    );
    tratarRetornoOAuth();
  }

  window.GoogleAgendaModule = { carregar, limpar };
  document.addEventListener('DOMContentLoaded', init);
})();
