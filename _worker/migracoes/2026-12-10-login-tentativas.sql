-- Limite de tentativas de login (bloqueio temporário por usuário e por IP).
-- O Worker também cria a tabela sozinho (CREATE TABLE IF NOT EXISTS) no primeiro login.
CREATE TABLE IF NOT EXISTS login_tentativas (
  chave TEXT PRIMARY KEY,
  falhas INTEGER NOT NULL DEFAULT 0,
  primeira_falha INTEGER NOT NULL,
  bloqueado_ate INTEGER NOT NULL DEFAULT 0
);
