-- Tencent CloudBase PostgreSQL schema for 达西记账
-- Run once in CloudBase Console -> PostgreSQL -> SQL Editor (or via `tcb db pg migration`)

CREATE TABLE IF NOT EXISTS public.users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  normalized_username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_expires_at
  ON public.sessions (expires_at);

CREATE TABLE IF NOT EXISTS public.expenses (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  expense_date TEXT NOT NULL,
  title TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_expenses_user_date
  ON public.expenses (user_id, expense_date, created_at);

-- Lock down direct anonymous/client access; backend uses CLOUDBASE_APIKEY (service_role)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.users, public.sessions, public.expenses FROM anon, authenticated;

-- The REST backend must verify the session, change the hash and revoke other
-- devices in one transaction. Only the server may submit password hashes.
CREATE OR REPLACE FUNCTION public.change_ledger_password(
  account_id TEXT, current_token_hash TEXT, previous_hash TEXT, next_hash TEXT,
  new_token_hash TEXT, new_expiry TIMESTAMPTZ
) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY INVOKER AS $$
BEGIN
  UPDATE public.users SET password_hash = next_hash
    WHERE id = account_id AND password_hash = previous_hash AND EXISTS (
      SELECT 1 FROM public.sessions
      WHERE token_hash = current_token_hash AND user_id = account_id AND expires_at > NOW() FOR UPDATE
    );
  IF NOT FOUND THEN RETURN FALSE; END IF;
  DELETE FROM public.sessions WHERE user_id = account_id AND token_hash <> current_token_hash;
  UPDATE public.sessions SET token_hash = new_token_hash, expires_at = new_expiry
    WHERE user_id = account_id AND token_hash = current_token_hash;
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.change_ledger_password(TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.change_ledger_password(TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ) TO service_role;
