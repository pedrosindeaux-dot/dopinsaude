/* =========================================================
   DôPin Saúde — Master: preço base do plano e preço especial
   (desconto) por clínica. Depende de api.js e script.js.
   ========================================================= */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const dataBR = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
  const lerValor = (txt) => {
    let t = String(txt || '').replace(/[^\d,.]/g, '');
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    const n = Number(t);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
  };
  const valorParaCampo = (v) => (Number(v) > 0 ? Number(v).toFixed(2).replace('.', ',') : '');

  function mostrarMsg(id, texto, erro) {
    const el = $(id);
    if (!el) return;
    el.textContent = texto;
    el.className = erro ? 'error-text' : 'hint';
    el.classList.toggle('hidden', !texto);
  }

  async function recarregar() {
    if (typeof window.carregarDadosMaster === 'function') await window.carregarDadosMaster();
  }

  // ---------- Barra do preço base ----------
  function atualizarBarra(preco, precoConsultorio) {
    if ($('masterPrecoBase')) $('masterPrecoBase').textContent = Number(preco) > 0 ? `${brl(preco)}/mês` : '—';
    if ($('masterPrecoBaseConsultorio')) {
      $('masterPrecoBaseConsultorio').textContent = Number(precoConsultorio) > 0 ? `${brl(precoConsultorio)}/mês` : '—';
    }
  }

  // ---------- Status da chave do Asaas (verificação diária no Worker) ----------
  function atualizarAsaas(v) {
    const box = $('masterAsaasStatus');
    if (!box) return;
    const txt = $('masterAsaasTexto');
    const det = $('masterAsaasDetalhe');
    box.classList.remove('ok', 'erro', 'alerta');
    if (!v) {
      box.classList.add('alerta');
      txt.textContent = 'Ainda não verificada';
      det.textContent = 'Clique em "Verificar agora". A verificação automática diária começa quando o agendamento (Cron Trigger) estiver ligado no Worker.';
      return;
    }
    const quando = new Date(v.em);
    const horas = (Date.now() - quando.getTime()) / 3600e3;
    const dataTxt = quando.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const amb = v.ambiente === 'production' ? 'produção' : 'sandbox (teste)';
    if (!v.ok) {
      box.classList.add('erro');
      txt.textContent = 'Com problema';
      det.textContent = `${v.erro || 'Falha na verificação.'} (verificado em ${dataTxt})`;
    } else if (horas > 50) {
      box.classList.add('alerta');
      txt.textContent = 'OK, mas sem verificação recente';
      det.textContent = `Última verificação em ${dataTxt} (${amb}). Confira se o agendamento diário (Cron Trigger) está ligado no Worker.`;
    } else {
      box.classList.add('ok');
      txt.textContent = 'Funcionando';
      det.textContent = `Chave de ${amb} verificada em ${dataTxt} (${v.origem === 'manual' ? 'manual' : 'automática'}).`;
    }
  }

  async function verificarAsaasAgora() {
    const btn = $('btnMasterVerificarAsaas');
    if (btn) btn.disabled = true;
    try {
      const r = await DopinAPI.masterVerificarAsaas();
      atualizarAsaas(r.asaas);
    } catch (err) {
      alert(`Não foi possível verificar: ${err.message}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  const NOMES_MODALIDADE = { clinica: 'Clínica', consultorio: 'Consultório' };

  // ---------- Modal: preço base (por modalidade) ----------
  function abrirPrecoBase(modalidade = 'clinica') {
    const mod = modalidade === 'consultorio' ? 'consultorio' : 'clinica';
    const atual = mod === 'consultorio' ? window.db?.masterPrecoBaseConsultorio : window.db?.masterPrecoBase;
    if ($('pbModalidade')) $('pbModalidade').value = mod;
    if ($('pbModalidadeNome')) $('pbModalidadeNome').textContent = NOMES_MODALIDADE[mod];
    $('pbPreco').value = valorParaCampo(atual);
    const nao = document.querySelector('input[name="pbAplicar"][value="nao"]');
    if (nao) nao.checked = true;
    mostrarMsg('pbMsg', '');
    $('btnPbSalvar').disabled = false;
    $('modalPrecoBase').classList.remove('hidden');
    $('pbPreco').focus();
  }

  async function salvarPrecoBase(e) {
    e.preventDefault();
    const preco = lerValor($('pbPreco').value);
    if (!(preco >= 5)) return mostrarMsg('pbMsg', 'Informe um preço válido (mínimo R$ 5,00, exigido pelo Asaas para cartão).', true);
    const aplicarAtuais = document.querySelector('input[name="pbAplicar"]:checked')?.value === 'sim';
    const mod = $('pbModalidade')?.value === 'consultorio' ? 'consultorio' : 'clinica';
    const nomeMod = NOMES_MODALIDADE[mod];
    const aviso = aplicarAtuais
      ? `Mudar o preço base (${nomeMod}) para ${brl(preco)} e aplicar a TODOS os cadastros pagantes de ${nomeMod} a partir da próxima cobrança?`
      : `Mudar o preço base (${nomeMod}) para ${brl(preco)} só para novos cadastros de ${nomeMod}?`;
    if (!confirm(aviso)) return;
    const btn = $('btnPbSalvar');
    btn.disabled = true;
    try {
      const r = await DopinAPI.masterAtualizarPlano(preco, aplicarAtuais, mod);
      $('modalPrecoBase').classList.add('hidden');
      await recarregar();
      alert(r.mensagem || 'Preço atualizado.');
    } catch (err) {
      mostrarMsg('pbMsg', err.message || 'Não foi possível salvar.', true);
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- Modal: preço especial da clínica ----------
  let clinicaAtual = null;

  function abrirPrecoClinica(clinicaId) {
    const c = (window.db?.masterClinicas || []).find((x) => String(x.id) === String(clinicaId));
    if (!c) return;
    if (Number(c.assin_isenta) === 1) {
      alert('Esta clínica tem cortesia vitalícia (não paga nada). Tire a cortesia antes de definir um preço especial.');
      return;
    }
    clinicaAtual = c;
    const baseMod = c.modalidade === 'consultorio' ? window.db?.masterPrecoBaseConsultorio : window.db?.masterPrecoBase;
    const cheio = Number(c.assin_valor) > 0 ? Number(c.assin_valor) : Number(baseMod || 0);
    const temEspecial = Number(c.assin_preco_especial) > 0;
    $('pcClinica').innerHTML = `<strong>${window.escapeHTML(c.nome)}</strong> — preço cheio: ${brl(cheio)}/mês` +
      (temEspecial ? `<br>Hoje paga ${brl(c.assin_preco_especial)}${c.assin_especial_ate ? ` até ${dataBR(c.assin_especial_ate)}` : ' (permanente)'}` : '');
    $('pcPreco').value = valorParaCampo(temEspecial ? c.assin_preco_especial : '');
    const sempre = document.querySelector('input[name="pcDuracao"][value="sempre"]');
    const meses = document.querySelector('input[name="pcDuracao"][value="meses"]');
    if (temEspecial && c.assin_especial_ate) meses.checked = true; else sempre.checked = true;
    $('pcMeses').value = 3;
    $('btnPcRemover').classList.toggle('hidden', !temEspecial);
    mostrarMsg('pcMsg', '');
    $('modalPrecoClinica').classList.remove('hidden');
    $('pcPreco').focus();
  }

  async function enviarPrecoClinica(dados, botao) {
    botao.disabled = true;
    try {
      const r = await DopinAPI.masterPrecoClinica(clinicaAtual.id, dados);
      $('modalPrecoClinica').classList.add('hidden');
      await recarregar();
      alert(r.mensagem || 'Preço atualizado.');
    } catch (err) {
      mostrarMsg('pcMsg', err.message || 'Não foi possível salvar.', true);
    } finally {
      botao.disabled = false;
    }
  }

  function salvarPrecoClinica(e) {
    e.preventDefault();
    if (!clinicaAtual) return;
    const preco = lerValor($('pcPreco').value);
    if (!(preco >= 5)) return mostrarMsg('pcMsg', 'Informe um preço válido (mínimo R$ 5,00, exigido pelo Asaas para cartão).', true);
    const porMeses = document.querySelector('input[name="pcDuracao"]:checked')?.value === 'meses';
    let meses = null;
    if (porMeses) {
      meses = Number.parseInt($('pcMeses').value, 10);
      if (!(meses >= 1 && meses <= 36)) return mostrarMsg('pcMsg', 'A duração deve ser de 1 a 36 mensalidades.', true);
    }
    enviarPrecoClinica({ preco, meses }, $('btnPcSalvar'));
  }

  function removerPrecoClinica() {
    if (!clinicaAtual) return;
    if (!confirm(`Remover o preço especial de ${clinicaAtual.nome}? Ela volta a pagar o preço cheio a partir da próxima cobrança.`)) return;
    enviarPrecoClinica({ remover: true }, $('btnPcRemover'));
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('btnMasterPrecoBase')?.addEventListener('click', () => abrirPrecoBase('clinica'));
    $('btnMasterVerificarAsaas')?.addEventListener('click', verificarAsaasAgora);
    $('btnMasterPrecoBaseConsultorio')?.addEventListener('click', () => abrirPrecoBase('consultorio'));
    $('formPrecoBase')?.addEventListener('submit', salvarPrecoBase);
    $('btnPbCancelar')?.addEventListener('click', () => $('modalPrecoBase').classList.add('hidden'));
    $('formPrecoClinica')?.addEventListener('submit', salvarPrecoClinica);
    $('btnPcCancelar')?.addEventListener('click', () => $('modalPrecoClinica').classList.add('hidden'));
    $('btnPcRemover')?.addEventListener('click', removerPrecoClinica);
    // Clicar no campo de meses já escolhe a opção "por X mensalidades"
    $('pcMeses')?.addEventListener('focus', () => {
      const r = document.querySelector('input[name="pcDuracao"][value="meses"]');
      if (r) r.checked = true;
    });
  });

  window.MasterPrecos = { atualizarBarra, atualizarAsaas, abrirPrecoClinica, abrirPrecoBase };
  window.masterAbrirPreco = abrirPrecoClinica;
})();
