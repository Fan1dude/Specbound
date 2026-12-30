-- Migration: 0066_product_lookup_limit
-- Status: see migrations.md.
--
-- The Edge Function product-metadata opens links to shops for people. It counted
-- its requests in its own memory, which is empty again whenever it restarts and
-- which its copies do not share. This counts them like everything else (0060).
--
-- Rollback: 0066_product_lookup_limit_rollback.sql.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

-- Counts one lookup of whoever is signed in. False: too many in the last hour.
create function public.count_product_lookup()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_lookups integer;
begin
    if auth.uid() is null then
        raise exception 'You must be signed in.' using errcode = 'insufficient_privilege';
    end if;

    insert into public.write_counts as w (user_id, kind, since, writes)
    values (auth.uid(), 'product_lookup', now(), 1)
    on conflict (user_id, kind) do update set
        writes = case when w.since > now() - interval '1 hour' then least(w.writes, 1000) + 1 else 1 end,
        since = case when w.since > now() - interval '1 hour' then w.since else now() end
    returning w.writes into v_lookups;

    return v_lookups <= 100;
end;
$$;

revoke all on function public.count_product_lookup() from public, anon;
grant execute on function public.count_product_lookup() to authenticated;

commit;
