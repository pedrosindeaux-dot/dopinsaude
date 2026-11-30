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
  function atualizarBarra(preco) {
    if ($('masterPrecoBase')) $('masterPrecoBase').textContent = Number(preco) > 0 ? `${brl(preco)}/mês` : '—';
  }

  // ---------- Modal: preço base ----------
  function abrirPrecoBase() {
    const atual = window.db?.masterPrecoBase;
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
    if (!(preco >= 1)) return mostrarMsg('pbMsg', 'Informe um preço válido (mínimo R$ 1,00).', true);
    const aplicarAtuais = document.querySelector('input[name="pbAplicar"]:checked')?.value === 'sim';
    const aviso = aplicarAtuais
      ? `Mudar o preço base para ${brl(preco)} e aplicar a TODAS as clínicas pagantes a partir da próxima cobrança?`
      : `Mudar o preço base para ${brl(preco)} só para clínicas novas?`;
    if (!confirm(aviso)) return;
    const btn = $('btnPbSalvar');
    btn.disabled = true;
    try {
      const r = await DopinAPI.masterAtualizarPlano(preco, aplicarAtuais);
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
    const cheio = Number(c.assin_valor) > 0 ? Number(c.assin_valor) : Number(window.db?.masterPrecoBase || 0);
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
    if (!(preco >= 1)) return mostrarMsg('pcMsg', 'Informe um preço válido (mínimo R$ 1,00).', true);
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
    $('btnMasterPrecoBase')?.addEventListener('click', abrirPrecoBase);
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

  window.MasterPrecos = { atualizarBarra, abrirPrecoClinica, abrirPrecoBase };
  window.masterAbrirPreco = abrirPrecoClinica;
})();
