-- Remove índices repetidos (cada par cobria exatamente as mesmas colunas).
-- Ficam: idx_evolucoes_clinica_pac, idx_pag_pac_clinica e idx_proc_pac_clinica.
DROP INDEX IF EXISTS idx_evol_paciente;
DROP INDEX IF EXISTS idx_pagpac_paciente;
DROP INDEX IF EXISTS idx_proc_paciente;
