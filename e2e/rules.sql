select 'RULE ' || format('(%L, %L)', policyname, md5(concat_ws('|', cmd, roles::text, permissive, qual, with_check))) from pg_policies where schemaname = 'storage' order by policyname;
