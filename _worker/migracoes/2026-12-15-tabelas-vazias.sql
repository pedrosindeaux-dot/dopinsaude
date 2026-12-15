-- Remove as tabelas prontuarios e planos_tratamento (vazias e sem uso no sistema).
-- A tabela documentos (anexos) tinha a coluna prontuario_id ligada a prontuarios, sempre vazia;
-- ela é recriada sem essa coluna para que os anexos continuem funcionando depois do DROP.
-- Rodar só depois do Worker que não grava mais prontuario_id estar publicado.
PRAGMA defer_foreign_keys = true;

CREATE TABLE documentos_novo (id TEXT PRIMARY KEY, clinica_id TEXT NOT NULL, paciente_id TEXT NOT NULL, enviado_por_usuario_id TEXT NOT NULL, nome_original TEXT NOT NULL, r2_key TEXT NOT NULL UNIQUE, mime_type TEXT NOT NULL, tamanho_bytes INTEGER NOT NULL, categoria TEXT DEFAULT 'exame', criado_em TEXT NOT NULL DEFAULT (datetime('now')), FOREIGN KEY (clinica_id) REFERENCES clinicas(id) ON DELETE CASCADE, FOREIGN KEY (paciente_id) REFERENCES pacientes(id) ON DELETE CASCADE);
INSERT INTO documentos_novo (id, clinica_id, paciente_id, enviado_por_usuario_id, nome_original, r2_key, mime_type, tamanho_bytes, categoria, criado_em)
  SELECT id, clinica_id, paciente_id, enviado_por_usuario_id, nome_original, r2_key, mime_type, tamanho_bytes, categoria, criado_em FROM documentos;
DROP TABLE documentos;
ALTER TABLE documentos_novo RENAME TO documentos;
CREATE INDEX idx_documentos_clinica_paciente ON documentos(clinica_id, paciente_id);

DROP TABLE IF EXISTS prontuarios;
DROP TABLE IF EXISTS planos_tratamento;
