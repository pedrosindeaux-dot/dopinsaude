-- 04/12/2026 — Consultório: status "desmarcado" na agenda + integração opcional com o Google Agenda
-- (já aplicada no D1 dopinsaude-db; guardada aqui como registro)

-- 1) "Desmarcado" libera o horário (igual ao antigo "cancelado"): o índice único deixa de contá-lo
DROP INDEX IF EXISTS ux_agend_horario;
CREATE UNIQUE INDEX ux_agend_horario
  ON agendamentos (clinica_id, profissional_id, data, hora)
  WHERE status NOT IN ('cancelado', 'desmarcado');

-- 2) Conexão com o Google Agenda (uma por conta; refresh token cifrado pelo Worker)
CREATE TABLE IF NOT EXISTS google_agenda (
  clinica_id TEXT PRIMARY KEY,
  usuario_id TEXT,
  email TEXT,
  refresh_token TEXT,
  calendar_id TEXT NOT NULL DEFAULT 'primary',
  modo TEXT NOT NULL DEFAULT 'interna' CHECK (modo IN ('interna', 'espelhar')),
  ultimo_erro TEXT,
  ultima_sincronizacao TEXT,
  conectado_em TEXT,
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (clinica_id) REFERENCES clinicas(id) ON DELETE CASCADE
);
