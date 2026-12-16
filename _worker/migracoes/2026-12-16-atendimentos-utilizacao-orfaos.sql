-- Limpeza: atendimentos gerados por "Registrar utilização" (id util-<procedimento>) cujo
-- procedimento foi excluído (ou não está mais utilizado). Antes da correção do PR desta correção, excluir um
-- item já utilizado deixava o atendimento no faturamento (Resumo dia).
-- Em 2026-12-16 a consulta encontrou 2 registros (profilaxia R$ 300 e "Dente 41 — cc" R$ 100, ambos de 16/12/2026).
-- Rodar SOMENTE com autorização do Pedro.

-- 1) Conferir antes
SELECT a.id, a.clinica_id, a.data, a.procedimento, a.valor_pago
FROM atendimentos a
LEFT JOIN procedimentos_paciente p ON p.id = substr(a.id, 6) AND p.clinica_id = a.clinica_id
WHERE a.id LIKE 'util-%' AND (p.id IS NULL OR COALESCE(p.utilizado, 0) = 0);

-- 2) Registrar no histórico de alterações
INSERT INTO logs_auditoria (id, clinica_id, usuario_id, acao, detalhes)
SELECT lower(hex(randomblob(16))), a.clinica_id, 'SISTEMA', 'ATENDIMENTO_EXCLUIDO',
       json_object('id', a.id, 'data', a.data, 'procedimento', a.procedimento, 'valor_pago', a.valor_pago,
                   'motivo', 'Limpeza: procedimento utilizado já excluído do orçamento')
FROM atendimentos a
LEFT JOIN procedimentos_paciente p ON p.id = substr(a.id, 6) AND p.clinica_id = a.clinica_id
WHERE a.id LIKE 'util-%' AND (p.id IS NULL OR COALESCE(p.utilizado, 0) = 0);

-- 3) Excluir
DELETE FROM atendimentos
WHERE id LIKE 'util-%'
  AND NOT EXISTS (
    SELECT 1 FROM procedimentos_paciente p
    WHERE p.id = substr(atendimentos.id, 6) AND p.clinica_id = atendimentos.clinica_id AND p.utilizado = 1
  );
