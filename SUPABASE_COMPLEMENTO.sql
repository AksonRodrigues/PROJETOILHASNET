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

-- Catálogos compartilhados usados como sugestões nos formulários.
CREATE TABLE IF NOT EXISTS public.tipos_servico (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome TEXT NOT NULL,
    created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.catalogo_materiais (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome TEXT NOT NULL,
    created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS tipos_servico_nome_normalizado_idx
    ON public.tipos_servico (lower(btrim(nome)));
CREATE UNIQUE INDEX IF NOT EXISTS catalogo_materiais_nome_normalizado_idx
    ON public.catalogo_materiais (lower(btrim(nome)));

ALTER TABLE public.tipos_servico ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catalogo_materiais ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.tipos_servico TO authenticated;
GRANT SELECT, INSERT ON public.catalogo_materiais TO authenticated;

DROP POLICY IF EXISTS "Acesso autenticado aos tipos de servico" ON public.tipos_servico;
CREATE POLICY "Acesso autenticado aos tipos de servico" ON public.tipos_servico
    FOR ALL TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Acesso autenticado ao catalogo de materiais" ON public.catalogo_materiais;
CREATE POLICY "Acesso autenticado ao catalogo de materiais" ON public.catalogo_materiais
    FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- Publica alterações das tabelas no Realtime para todos os usuários autenticados.
DO $$
DECLARE
    tabela TEXT;
BEGIN
    FOREACH tabela IN ARRAY ARRAY[
        'tecnicos',
        'ordens_servico',
        'materiais_os',
        'tipos_servico',
        'catalogo_materiais'
    ]
    LOOP
        IF NOT EXISTS (
            SELECT 1
            FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = tabela
        ) THEN
            EXECUTE format(
                'ALTER PUBLICATION supabase_realtime ADD TABLE public.%I',
                tabela
            );
        END IF;
    END LOOP;
END;
$$;
