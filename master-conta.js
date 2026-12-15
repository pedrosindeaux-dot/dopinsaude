// ==================== MÓDULO: CONTA MASTER (SENHA + RECUPERAÇÃO POR E-MAIL) ====================
// • Aba "Minha Conta" (somente Master): alterar senha e cadastrar e-mail de recuperação.
// • Tela de login: "Esqueci minha senha" envia o link de redefinição para o e-mail cadastrado.
// • Link do e-mail (?redefinir-master=TOKEN): abre o formulário para criar a nova senha.
(function () {
  const $ = (id) => document.getElementById(id);

  function mensagem(el, texto, tipo = 'ok') {
    if (!el) return;
    el.textContent = texto;
    el.classList.remove('hidden');
    el.classList.toggle('error-text', tipo === 'erro');
    el.classList.toggle('text-success', tipo === 'ok');
    el.classList.toggle('hint', tipo === 'info');
  }

  // ---------- Aba Minha Conta ----------
  async function carregar() {
    try {
      const conta = await DopinAPI.masterBuscarConta();
      $('mcEmail').value = conta.email || '';
      $('mcStatusSenha').textContent = conta.senha_personalizada
        ? 'Você está usando a senha definida neste painel.'
        : 'Você ainda está usando a senha inicial configurada na Cloudflare. Recomendamos trocá-la aqui.';
      const aviso = $('mcAvisoEmail');
      const avisos = [];
      if (!conta.email) avisos.push('Cadastre um <strong>e-mail de recuperação</strong> para poder redefinir a senha caso a esqueça.');
      if (!conta.envio_email_configurado) avisos.push('O envio de e-mails ainda não está ligado no Worker (Secret <strong>RESEND_API_KEY</strong>). Até lá, o "Esqueci minha senha" não envia o link.');
      aviso.innerHTML = `<span class="alerta-salarios-texto">${avisos.join('<br>')}</span>`;
      aviso.classList.toggle('hidden', avisos.length === 0);
      $('btnMcTesteEmail').disabled = !conta.email;
    } catch (err) {
      mensagem($('mcEmailMsg'), `Erro ao carregar a conta: ${err.message}`, 'erro');
    }
  }

  async function salvarSenha(e) {
    e.preventDefault();
    const msg = $('mcSenhaMsg');
    const payload = {
      senha_atual: $('mcSenhaAtual').value,
      nova_senha: $('mcNovaSenha').value,
      confirmacao_senha: $('mcConfirmaSenha').value
    };
    if (payload.nova_senha !== payload.confirmacao_senha) return mensagem(msg, 'A nova senha e a confirmação não conferem.', 'erro');
    if (payload.nova_senha.length < 8) return mensagem(msg, 'A nova senha deve ter no mínimo 8 caracteres.', 'erro');
    const btn = $('btnMcSalvarSenha');
    btn.disabled = true;
    try {
      const r = await DopinAPI.masterAlterarSenha(payload);
      // A troca de senha invalida as sessões Master antigas: guarda o token novo no mesmo lugar do atual
      if (r.token) DopinAPI.setToken(r.token, Boolean(localStorage.getItem(TOKEN_KEY)));
      e.target.reset();
      mensagem(msg, r.mensagem || 'Senha alterada com sucesso.', 'ok');
      await carregar();
    } catch (err) {
      mensagem(msg, err.message, 'erro');
    } finally {
      btn.disabled = false;
    }
  }

  async function salvarEmail(e) {
    e.preventDefault();
    const msg = $('mcEmailMsg');
    const btn = $('btnMcSalvarEmail');
    btn.disabled = true;
    try {
      await DopinAPI.masterSalvarEmail({ email: $('mcEmail').value.trim(), senha_atual: $('mcEmailSenha').value });
      $('mcEmailSenha').value = '';
      mensagem(msg, 'E-mail de recuperação salvo. Use "Enviar e-mail de teste" para conferir se chega.', 'ok');
      await carregar();
    } catch (err) {
      mensagem(msg, err.message, 'erro');
    } finally {
      btn.disabled = false;
    }
  }

  async function enviarTeste() {
    const msg = $('mcEmailMsg');
    const btn = $('btnMcTesteEmail');
    btn.disabled = true;
    mensagem(msg, 'Enviando...', 'info');
    try {
      const r = await DopinAPI.masterEmailTeste();
      mensagem(msg, `${r.mensagem} Confira a caixa de entrada (e o spam).`, 'ok');
    } catch (err) {
      mensagem(msg, err.message, 'erro');
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- Login: Esqueci minha senha ----------
  function abrirEsqueci() {
    $('esqUsuario').value = $('loginUsuario')?.value.trim() || '';
    $('esqMsg').classList.add('hidden');
    $('btnEsqEnviar').disabled = false;
    $('modalEsqueciSenha').classList.remove('hidden');
    $('esqUsuario').focus();
  }

  async function enviarEsqueci(e) {
    e.preventDefault();
    const btn = $('btnEsqEnviar');
    btn.disabled = true;
    try {
      const r = await DopinAPI.masterEsqueciSenha($('esqUsuario').value.trim());
      mensagem($('esqMsg'), r.mensagem || 'Se o usuário estiver correto, enviamos o link.', 'info');
    } catch (err) {
      mensagem($('esqMsg'), err.message, 'erro');
      btn.disabled = false;
    }
  }

  // ---------- Link do e-mail: criar nova senha ----------
  let tokenRedefinicao = '';

  function verificarLinkRedefinicao() {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('redefinir-master') || '';
    if (!/^[0-9a-f]{64}$/.test(token)) return;
    tokenRedefinicao = token;
    // Tira o token da barra de endereço (não fica no histórico nem em prints)
    params.delete('redefinir-master');
    const resto = params.toString();
    window.history.replaceState(null, '', window.location.pathname + (resto ? `?${resto}` : '') + window.location.hash);
    $('modalRedefinirMaster').classList.remove('hidden');
    setTimeout(() => $('redefNova')?.focus(), 50);
  }

  async function salvarRedefinicao(e) {
    e.preventDefault();
    const msg = $('redefMsg');
    const nova = $('redefNova').value;
    const confirma = $('redefConfirma').value;
    if (nova.length < 8) return mensagem(msg, 'A nova senha deve ter no mínimo 8 caracteres.', 'erro');
    if (nova !== confirma) return mensagem(msg, 'A nova senha e a confirmação não conferem.', 'erro');
    const btn = $('btnRedefSalvar');
    btn.disabled = true;
    try {
      await DopinAPI.masterRedefinirSenha({ token: tokenRedefinicao, nova_senha: nova, confirmacao_senha: confirma });
      tokenRedefinicao = '';
      e.target.reset();
      $('modalRedefinirMaster').classList.add('hidden');
      alert('Senha master redefinida! Entre com o usuário master e a nova senha.');
      $('loginSenha')?.focus();
    } catch (err) {
      mensagem(msg, err.message, 'erro');
    } finally {
      btn.disabled = false;
    }
  }

  function init() {
    $('formMasterSenha')?.addEventListener('submit', salvarSenha);
    $('formMasterEmail')?.addEventListener('submit', salvarEmail);
    $('btnMcTesteEmail')?.addEventListener('click', enviarTeste);
    $('btnEsqueciSenha')?.addEventListener('click', abrirEsqueci);
    $('formEsqueciSenha')?.addEventListener('submit', enviarEsqueci);
    $('btnEsqFechar')?.addEventListener('click', () => $('modalEsqueciSenha').classList.add('hidden'));
    $('formRedefinirMaster')?.addEventListener('submit', salvarRedefinicao);
    $('btnRedefCancelar')?.addEventListener('click', () => {
      tokenRedefinicao = '';
      $('modalRedefinirMaster').classList.add('hidden');
    });
    verificarLinkRedefinicao();
  }

  window.MasterContaModule = { init, carregar };
})();
