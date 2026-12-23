-- Rollback for: 0066_product_lookup_limit
--
-- Deploy the Edge Function product-metadata from before first: the newer one
-- looks nothing up without this function. People can still type the details.

begin;

-- Give up rather than queue behind a long transaction and block the site.
set local lock_timeout = '5s';

drop function public.count_product_lookup();
delete from public.write_counts where kind = 'product_lookup';

commit;
