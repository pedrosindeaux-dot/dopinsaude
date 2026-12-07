-- Paciente menor de idade sem CPF próprio: CPF do responsável e grau de parentesco
ALTER TABLE pacientes ADD COLUMN responsavel_cpf TEXT;
ALTER TABLE pacientes ADD COLUMN responsavel_parentesco TEXT;
