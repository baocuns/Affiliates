BEGIN;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'
    );
$$;

CREATE FUNCTION public.prevent_profile_role_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF current_user IN ('anon', 'authenticated') AND NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only admins can change profile roles' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER prevent_profile_role_change
    BEFORE UPDATE OF role ON public.profiles
    FOR EACH ROW WHEN (OLD.role IS DISTINCT FROM NEW.role)
    EXECUTE FUNCTION public.prevent_profile_role_change();

CREATE TABLE public.zalo_groups (
    chat_id TEXT PRIMARY KEY CHECK (char_length(chat_id) BETWEEN 1 AND 256),
    display_name TEXT CHECK (char_length(display_name) <= 160),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.zalo_group_messages (
    id UUID PRIMARY KEY,
    chat_id TEXT NOT NULL REFERENCES public.zalo_groups(chat_id),
    admin_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
    status TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed', 'unknown')),
    zalo_message_id TEXT,
    zalo_error_code TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_zalo_group_messages_created_at ON public.zalo_group_messages(created_at DESC);

ALTER TABLE public.zalo_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zalo_group_messages ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.zalo_groups, public.zalo_group_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.zalo_groups, public.zalo_group_messages TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.zalo_groups, public.zalo_group_messages TO service_role;

CREATE POLICY "Admins can read Zalo groups"
    ON public.zalo_groups FOR SELECT TO authenticated USING (public.is_admin());

CREATE POLICY "Admins can read Zalo group messages"
    ON public.zalo_group_messages FOR SELECT TO authenticated USING (public.is_admin());

COMMIT;
