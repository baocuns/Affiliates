-- Đồng bộ các dự án Supabase đã chạy migration ban đầu.
BEGIN;

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS zalo_id TEXT;
ALTER TABLE public.commissions ADD COLUMN IF NOT EXISTS tax_amount DECIMAL(15,2);

CREATE INDEX IF NOT EXISTS idx_profiles_zalo_id
    ON public.profiles(zalo_id) WHERE zalo_id IS NOT NULL;

COMMIT;
