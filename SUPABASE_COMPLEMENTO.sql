-- Execute este complemento uma única vez no Supabase > SQL Editor.
-- Mantém as tabelas existentes e adiciona os campos usados pelo sistema IlhasNet.
ALTER TABLE public.tecnicos
    ADD COLUMN IF NOT EXISTS email TEXT,
    ADD COLUMN IF NOT EXISTS equipe TEXT NOT NULL DEFAULT 'internal';

ALTER TABLE public.materiais_os
    ADD COLUMN IF NOT EXISTS unidade TEXT NOT NULL DEFAULT '';

-- Os registros de OS guardam os status usados pela interface.
ALTER TABLE public.ordens_servico
    ALTER COLUMN status SET DEFAULT 'Pendente';

-- A chave estrangeira de materiais já deve existir conforme o primeiro SQL executado.
-- RLS: os dados operacionais são compartilhados por todos os usuários autenticados.
ALTER TABLE public.tecnicos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ordens_servico ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.materiais_os ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Acesso autenticado aos tecnicos" ON public.tecnicos;
CREATE POLICY "Acesso autenticado aos tecnicos" ON public.tecnicos
    FOR ALL TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Acesso autenticado as ordens" ON public.ordens_servico;
CREATE POLICY "Acesso autenticado as ordens" ON public.ordens_servico
    FOR ALL TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Acesso autenticado aos materiais" ON public.materiais_os;
CREATE POLICY "Acesso autenticado aos materiais" ON public.materiais_os
    FOR ALL TO authenticated USING (true) WITH CHECK (true);
