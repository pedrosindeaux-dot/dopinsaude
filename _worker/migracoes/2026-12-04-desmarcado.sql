-- 04/12/2026 — Consultório: status "desmarcado" na agenda (libera o horário)

-- 1) "Desmarcado" libera o horário (igual ao antigo "cancelado"): o índice único deixa de contá-lo
DROP INDEX IF EXISTS ux_agend_horario;
CREATE UNIQUE INDEX ux_agend_horario
  ON agendamentos (clinica_id, profissional_id, data, hora)
  WHERE status NOT IN ('cancelado', 'desmarcado');
