-- 081_gateway_call_error_diagnostics.sql
-- Additive structured error diagnostics on public.dinghy_gateway_calls so
-- non-200 gateway outcomes record `error_code` (e.g. spend_cap_exceeded,
-- x402_auth_fallback, rate_limited, upstream_unavailable) and a scrubbed
-- `error_detail` summary instead of bare http_status alone.
-- Idempotent; zero new child tables or FKs (account erasure safe).

alter table public.dinghy_gateway_calls add column if not exists error_code text;
alter table public.dinghy_gateway_calls add column if not exists error_detail text;
notify pgrst, 'reload schema';
