/* =========================================================
   DôPin Saúde — Master: excluir clínica definitivamente.
   Exige digitar o nome da clínica. Depende de api.js e script.js.
   ========================================================= */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const normalizar = (t) => String(t || '').trim().replace(/\s+/g, ' ').toLowerCase();
  let clinicaAtual = null;

  function fechar() {
    $('modalExcluirClinica').classList.add('hidden');
    clinicaAtual = null;
  }

  function abrir(clinicaId) {
    const c = (window.db?.masterClinicas || []).find((x) => String(x.id) === String(clinicaId));
    if (!c) return;
    clinicaAtual = c;
    $('exNome').textContent = c.nome;
    $('exResumo').textContent = `${Number(c.total_usuarios || 0)} usuário(s) e ${Number(c.total_pacientes || 0)} paciente(s) cadastrados.`;
    const temAsaas = Boolean(c.assin_cartao_final) && Number(c.assin_isenta) !== 1;
    $('exAsaas').classList.toggle('hidden', !temAsaas);
    $('exConfirmacao').value = '';
    $('exConfirmacao').placeholder = c.nome;
    $('exMsg').classList.add('hidden');
    $('btnExConfirmar').disabled = true;
    $('modalExcluirClinica').classList.remove('hidden');
    $('exConfirmacao').focus();
  }

  async function confirmar(e) {
    e.preventDefault();
    if (!clinicaAtual) return;
    const digitado = $('exConfirmacao').value;
    if (normalizar(digitado) !== normalizar(clinicaAtual.nome)) return;
    const btn = $('btnExConfirmar');
    btn.disabled = true;
    btn.textContent = 'Excluindo...';
    try {
      const r = await DopinAPI.masterExcluirClinica(clinicaAtual.id, digitado);
      fechar();
      if (typeof window.carregarDadosMaster === 'function') await window.carregarDadosMaster();
      alert(r.mensagem || 'Clínica excluída.');
    } catch (err) {
      $('exMsg').textContent = err.message || 'Não foi possível excluir.';
      $('exMsg').classList.remove('hidden');
      btn.disabled = false;
    } finally {
      btn.textContent = 'Excluir definitivamente';
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('formExcluirClinica')?.addEventListener('submit', confirmar);
    $('btnExCancelar')?.addEventListener('click', fechar);
    $('exConfirmacao')?.addEventListener('input', (e) => {
      $('btnExConfirmar').disabled = !clinicaAtual || normalizar(e.target.value) !== normalizar(clinicaAtual.nome);
    });
  });

  window.masterAbrirExclusao = abrir;
})();
