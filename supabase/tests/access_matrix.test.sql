-- Who can do what: every table, every kind of file and every function, for
-- every kind of person. docs/SECURITY_AUDIT.md §4 says the same in words.
--
-- Every row in this test belongs to one person, the owner, unless its line says
-- otherwise. The others try the same with it: read it (r), add one like it (a)
-- or at least one in their own name (n), change it or make it their own (w),
-- give it to somebody else (g), and delete it (d). After that, all of them call
-- every function. The stranger follows the owner, which must open nothing.
--
-- Which columns of a row may change, and what triggers refuse, is not in here:
-- see the tests of 0054, 0055, 0056, 0059 and 0060, among others.
--
-- A new table, view, bucket or function fails until it has a line here. So does
-- a rule that opens more, or less, than this, for the people and rows below.
--
-- Local disposable stack only. Synthetic data, rolled back. Fail-closed:
-- every failed assertion raises.

begin;

create function pg_temp.uid(n integer) returns uuid language sql immutable as $$
    select ('00000000-0000-0000-0000-00000000ac' || lpad(n::text, 2, '0'))::uuid;
$$;
-- In the lines below, #12 stands for uid(12).
create function pg_temp.with_ids(p_sql text) returns text language sql immutable as $$
    select regexp_replace(p_sql, '#(\d\d)', '''00000000-0000-0000-0000-00000000ac\1''::uuid', 'g');
$$;
create function pg_temp.publish() returns void language sql as $$
    update public.builds set visibility = 'public';
$$;
create function pg_temp.keep_files(p_name text) returns void language sql as $$
    delete from storage.objects where name not like p_name;
$$;

create temp table tables (what text, prepare text, visitor text, stranger text, owner text, moderator text, staff text, curator text);
insert into tables values
--   table (and which kind of row),       how the row becomes that kind,          visitor strang. owner   moder.  staff   catalog moderator
    ('account_deletion_challenges',      null,                                   '',     '',     '',     '',     '',     ''),
    ('account_deletion_jobs',            null,                                   '',     '',     '',     '',     '',     ''),
    ('beta_invites',                     null,                                   '',     '',     '',     '',     '',     ''),
    ('build_view_cooldowns',             null,                                   '',     '',     '',     '',     '',     ''),
    ('catalog_moderators',               null,                                   '',     '',     '',     '',     '',     ''),
    ('legal_holds',                      null,                                   '',     '',     '',     '',     '',     ''),
    ('required_agreements',              null,                                   '',     '',     '',     '',     '',     ''),
    ('write_counts',                     null,                                   '',     '',     '',     '',     '',     ''),
    ('client_errors',                    null,                                   '',     '',     '',     '',     '',     ''),
    ('agreements',                       null,                                   '',     '',     'r',    '',     '',     ''),

    ('profiles',                         null,                                   'r',    'r',    'rw',   'r',    'r',    'r'),
    ('follows',                          null,                                   'r',    'r',    'r',    'r',    'r',    'r'),
    ('social_connections: hidden',       null,                                   '',     '',     'rwd',  '',     '',     ''),
    ('social_connections: shown',        'update public.social_connections set is_public = true', 'r', 'r', 'rwd', 'r', 'r', 'r'),

    ('project_drafts',                   null,                                   '',     'n',    'rawd', 'n',    'n',    'n'),
    ('project_drafts: public build',     'select pg_temp.publish()',             '',     'n',    'rawd', 'n',    'n',    'n'),
    ('project_media',                    null,                                   '',     'n',    'rawd', 'n',    'n',    'n'),
    ('project_media: public build',      'select pg_temp.publish()',             '',     'n',    'rawd', 'n',    'n',    'n'),
    ('saved_setup_categories',           null,                                   '',     'n',    'rawd', 'n',    'n',    'n'),
    ('builds: private',                  null,                                   '',     '',     'r',    '',     '',     ''),
    ('builds: private, liked and saved by the stranger', 'insert into public.likes (build_id, user_id) values (#10, #02); insert into public.saved_builds (build_id, user_id) values (#10, #02)', '', '', 'r', '', '', ''),
    ('builds: public',                   'select pg_temp.publish()',             'r',    'r',    'r',    'r',    'r',    'r'),
    ('build_revisions: private',         null,                                   '',     '',     'r',    '',     '',     ''),
    ('build_revisions: private, liked and saved by the stranger', 'insert into public.likes (build_id, user_id) values (#10, #02); insert into public.saved_builds (build_id, user_id) values (#10, #02)', '', '', 'r', '', '', ''),
    ('build_revisions: public',          'select pg_temp.publish()',             'r',    'r',    'r',    'r',    'r',    'r'),
    ('revision_media: private',          null,                                   '',     '',     'r',    '',     '',     ''),
    ('revision_media: private, liked and saved by the stranger', 'insert into public.likes (build_id, user_id) values (#10, #02); insert into public.saved_builds (build_id, user_id) values (#10, #02)', '', '', 'r', '', '', ''),
    ('revision_media: public',           'select pg_temp.publish()',             'r',    'r',    'r',    'r',    'r',    'r'),
    ('comments: private build',          null,                                   '',     '',     'r',    '',     '',     ''),
    ('comments: private build, liked and saved by the stranger', 'insert into public.likes (build_id, user_id) values (#10, #02); insert into public.saved_builds (build_id, user_id) values (#10, #02)', '', '', 'r', '', '', ''),
    ('comments: public build',           'select pg_temp.publish()',             'r',    'r',    'r',    'r',    'r',    'r'),
    ('comments: deleted',                'select pg_temp.publish(); update public.comments set deleted_at = now()', '', '', '', '', '', ''),
    ('comments: somebody else''s, deleted', 'select pg_temp.publish(); update public.comments set user_id = #09, deleted_at = now()', '', '', '', '', '', ''),
    ('likes',                            null,                                   '',     '',     'r',    '',     '',     ''),
    ('likes: public build',              'select pg_temp.publish()',             '',     '',     'r',    '',     '',     ''),
    ('likes: somebody else''s',           'select pg_temp.publish(); update public.likes set user_id = #09', '', '', '', '', '', ''),
    ('saved_builds',                     null,                                   '',     '',     'r',    '',     '',     ''),
    ('saved_builds: public build',       'select pg_temp.publish()',             '',     '',     'r',    '',     '',     ''),
    ('saved_builds: somebody else''s',    'select pg_temp.publish(); update public.saved_builds set user_id = #09', '', '', '', '', '', ''),
    ('notifications',                    null,                                   '',     '',     'r',    '',     '',     ''),

    ('content_reports',                  null,                                   '',     '',     'r',    'r',    'r',    ''),
    ('feedback_submissions',             null,                                   '',     '',     'r',    'r',    'r',    ''),
    ('moderation_actions',               null,                                   '',     '',     '',     'r',    'r',    ''),
    ('profile_roles',                    null,                                   '',     '',     'r',    'r',    'r',    ''),

    ('components',                       null,                                   'r',    'r',    'r',    'r',    'r',    'ra'),
    ('component_aliases',                null,                                   'r',    'r',    'r',    'r',    'r',    'r'),
    ('component_retail_variants',        null,                                   'r',    'r',    'r',    'r',    'r',    'r'),
    ('component_retailer_links',         null,                                   'r',    'r',    'r',    'r',    'r',    'r'),
    ('retailers',                        null,                                   'r',    'r',    'r',    'r',    'r',    'r'),
    ('component_submissions: pending',   null,                                   '',     'n',    'rad',  'n',    'n',    'rn'),
    ('component_submissions: decided',   'update public.component_submissions set status = ''rejected'', moderator_id = #05, reviewed_at = now()', '', '', 'r', '', '', 'r'),

    ('storage.buckets',                  null,                                   '',     '',     '',     '',     '',     ''),
    ('storage.objects: in a new folder',  'select pg_temp.keep_files(''avatars/%''); update storage.objects set name = replace(name, ''avatars'', ''new'')', '', '', '', '', '', ''),
    ('storage.objects: profile picture', 'select pg_temp.keep_files(''avatars/%'')',    'r', 'rn', 'raw', 'rn', 'rn',   'rn'),
    ('storage.objects: draft picture',   'select pg_temp.keep_files(''%/draft.jpg'')',  '',  'n', 'rawd', 'n',  'n',    'n'),
    ('storage.objects: private build',   'select pg_temp.keep_files(''%/version.jpg'')', '', 'n', 'raw',  'n',  'n',    'n'),
    ('storage.objects: public build',    'select pg_temp.keep_files(''%/version.jpg''); select pg_temp.publish()', 'r', 'rn', 'raw', 'rn', 'rn', 'rn');

create temp table calls (what text, prepare text, call text, effect text, visitor text, stranger text, owner text, moderator text, staff text, curator text);
insert into calls values
--   function (and which case), preparation, the call, and what is true afterwards if it worked (null: it gives an answer)
    ('publish_draft: new', 'update public.project_drafts set published_build_id = null', 'select public.publish_draft(#12)',
        '(select count(*) = 2 from public.builds)', '', '', 'yes', '', '', ''),
    ('publish_draft: again', null, 'select public.publish_draft(#12)',
        '(select count(*) = 2 from public.build_revisions)', '', '', 'yes', '', '', ''),
    ('publish_draft_with_log', null, 'select public.publish_draft_with_log(#12, ''Quieter'')',
        'exists (select 1 from public.build_revisions where title = ''Quieter'')', '', '', 'yes', '', '', ''),
    ('edit_build_log: private build', null, 'select public.edit_build_log(#11, ''Quieter'')',
        '(select title = ''Quieter'' from public.build_revisions)', '', '', 'yes', '', '', ''),
    ('edit_build_log: public build', 'select pg_temp.publish()', 'select public.edit_build_log(#11, ''Quieter'')',
        '(select title = ''Quieter'' from public.build_revisions)', '', '', 'yes', '', '', ''),
    ('restore_revision_to_draft: over a draft', 'update public.project_drafts set updated_at = ''2026-01-01''', 'select public.restore_revision_to_draft(#11, ''2026-01-01'')',
        '(select title = ''Older'' from public.project_drafts)', '', '', 'yes', '', '', ''),
    ('restore_revision_to_draft: as a new draft', 'delete from public.project_drafts', 'select public.restore_revision_to_draft(#11)',
        'exists (select 1 from public.project_drafts)', '', '', 'yes', '', '', ''),
    ('set_build_visibility', null, 'select public.set_build_visibility(#10, ''public'')',
        '(select visibility = ''public'' from public.builds)', '', '', 'yes', '', '', ''),
    ('set_build_archived: private build', null, 'select public.set_build_archived(#10, true)',
        '(select archived_at is not null from public.builds)', '', '', 'yes', '', '', ''),
    ('set_build_archived: public build', 'select pg_temp.publish()', 'select public.set_build_archived(#10, true)',
        '(select archived_at is not null from public.builds)', '', '', 'yes', '', '', ''),
    ('delete_build', 'select pg_temp.publish()', 'select public.delete_build(#10)',
        'not exists (select 1 from public.builds)', '', '', 'yes', '', '', ''),

    ('create_comment: private build', null, 'select public.create_comment(#10, ''x'')',
        '(select count(*) = 2 from public.comments)', '', '', 'yes', '', '', ''),
    ('create_comment: public build', 'select pg_temp.publish()', 'select public.create_comment(#10, ''x'')',
        '(select count(*) = 2 from public.comments)', '', 'yes', 'yes', 'yes', 'yes', 'yes'),
    ('delete_comment: one''s own', 'select pg_temp.publish(); update public.builds set user_id = #09', 'select public.delete_comment(#13)',
        '(select deleted_at is not null from public.comments)', '', '', 'yes', '', '', ''),
    ('delete_comment: on one''s own build', 'select pg_temp.publish(); update public.comments set user_id = #09', 'select public.delete_comment(#13)',
        '(select deleted_at is not null from public.comments)', '', '', 'yes', '', '', ''),
    ('set_build_like: private build', 'delete from public.likes', 'select public.set_build_like(#10, true)',
        'exists (select 1 from public.likes)', '', '', '', '', '', ''),
    ('set_build_like: public build', 'select pg_temp.publish(); delete from public.likes', 'select public.set_build_like(#10, true)',
        'exists (select 1 from public.likes)', '', 'yes', 'yes', 'yes', 'yes', 'yes'),
    ('set_build_like: take back the owner''s', 'select pg_temp.publish()', 'select public.set_build_like(#10, false)',
        'not exists (select 1 from public.likes)', '', '', 'yes', '', '', ''),
    ('set_build_saved: private build', 'delete from public.saved_builds', 'select public.set_build_saved(#10, true)',
        'exists (select 1 from public.saved_builds)', '', '', '', '', '', ''),
    ('set_build_saved: public build', 'select pg_temp.publish(); delete from public.saved_builds', 'select public.set_build_saved(#10, true)',
        'exists (select 1 from public.saved_builds)', '', 'yes', 'yes', 'yes', 'yes', 'yes'),
    ('set_build_saved: take back the owner''s', null, 'select public.set_build_saved(#10, false)',
        'not exists (select 1 from public.saved_builds)', '', '', 'yes', '', '', ''),
    ('set_follow', 'delete from public.follows', 'select public.set_follow(#01, true)',
        'exists (select 1 from public.follows where following_id = #01)', '', 'yes', '', 'yes', 'yes', 'yes'),
    ('set_follow: take back the owner''s', 'insert into public.profiles (id, username) values (#02, ''access_stranger'')', 'select public.set_follow(#02, false)',
        'not exists (select 1 from public.follows where follower_id = #01)', '', '', 'yes', '', '', ''),
    ('mark_notification_read', null, 'select public.mark_notification_read(#18)',
        '(select read_at is not null from public.notifications)', '', '', 'yes', '', '', ''),
    ('mark_all_notifications_read', null, 'select public.mark_all_notifications_read()',
        '(select read_at is not null from public.notifications)', '', '', 'yes', '', '', ''),

    ('get_activity_feed: private build', null, 'select public.get_activity_feed(''explore'')', null, '', '', '', '', '', ''),
    ('get_activity_feed: public build', 'select pg_temp.publish()', 'select public.get_activity_feed(''explore'')', null, 'yes', 'yes', 'yes', 'yes', 'yes', 'yes'),
    ('get_activity_feed: private build, for a follower', null, 'select public.get_activity_feed(''following'')', null, '', '', '', '', '', ''),
    ('get_activity_feed: public build, for a follower', 'select pg_temp.publish()',
        'select public.get_activity_feed(''following'')', null, '', 'yes', '', '', '', ''),
    ('record_build_view: private build', null, 'select public.record_build_view(#10, #33)',
        '(select views = 1 from public.builds)', '', '', '', '', '', ''),
    ('record_build_view: public build', 'select pg_temp.publish(); delete from public.build_view_cooldowns', 'select public.record_build_view(#10, #33)',
        '(select views = 1 from public.builds)', 'yes', 'yes', '', 'yes', 'yes', 'yes'),
    ('record_build_view: number of a private one', null, 'select 1 from public.record_build_view(#10, #33) where views is not null', null, '', '', 'yes', '', '', ''),
    ('get_public_profile_roles', null, 'select public.get_public_profile_roles(#01)', null, 'yes', 'yes', 'yes', 'yes', 'yes', 'yes'),
    ('is_catalog_moderator', null, 'select 1 where public.is_catalog_moderator(#05)', null, '', 'yes', 'yes', 'yes', 'yes', 'yes'),
    ('is_platform_moderator', null, 'select 1 where public.is_platform_moderator(#03)', null, '', 'yes', 'yes', 'yes', 'yes', 'yes'),
    ('is_platform_staff', null, 'select 1 where public.is_platform_staff(#04)', null, '', 'yes', 'yes', 'yes', 'yes', 'yes'),

    ('agree', 'delete from public.agreements', 'select public.agree(''{"terms": "2026-01-01"}'')',
        'exists (select 1 from public.agreements)', '', 'yes', 'yes', 'yes', 'yes', 'yes'),
    ('count_product_lookup', null, 'select public.count_product_lookup()',
        'exists (select 1 from public.write_counts where kind = ''product_lookup'')', '', 'yes', 'yes', 'yes', 'yes', 'yes'),
    ('report_client_error', null, 'select public.report_client_error(''/'', ''new'')',
        'exists (select 1 from public.client_errors where message = ''new'')', 'yes', 'yes', 'yes', 'yes', 'yes', 'yes'),
    ('report_content', 'delete from public.content_reports', 'select public.report_content(''profile'', #02, ''x'')',
        'exists (select 1 from public.content_reports)', '', 'yes', 'yes', 'yes', 'yes', 'yes'),
    ('resolve_report', null, 'select public.resolve_report(#19, ''reviewed'')',
        '(select status = ''reviewed'' from public.content_reports)', '', '', '', 'yes', 'yes', ''),
    ('submit_feedback', 'delete from public.feedback_submissions', 'select public.submit_feedback(''bug'', ''x'')',
        'exists (select 1 from public.feedback_submissions)', '', 'yes', 'yes', 'yes', 'yes', 'yes'),
    ('update_feedback_status', null, 'select public.update_feedback_status(#30, ''open'', ''closed'')',
        '(select status = ''closed'' from public.feedback_submissions)', '', '', '', 'yes', 'yes', ''),
    ('approve_component_submission', 'delete from public.component_aliases; delete from public.components', 'select public.approve_component_submission(#31)',
        'exists (select 1 from public.components)', '', '', '', '', '', 'yes'),
    ('reject_component_submission', null, 'select public.reject_component_submission(#31, ''x'')',
        '(select status = ''rejected'' from public.component_submissions)', '', '', '', '', '', 'yes'),
    ('grant_profile_role: community', null, 'select public.grant_profile_role(#02, ''project_mentor'')',
        'exists (select 1 from public.profile_roles where user_id = #02)', '', '', '', 'yes', 'yes', ''),
    ('grant_profile_role: moderator', null, 'select public.grant_profile_role(#02, ''moderator'')',
        'exists (select 1 from public.profile_roles where user_id = #02)', '', '', '', '', 'yes', ''),
    ('grant_profile_role: staff', null, 'select public.grant_profile_role(#02, ''staff'')',
        'exists (select 1 from public.profile_roles where user_id = #02)', '', '', '', '', 'yes', ''),
    ('grant_profile_role: to oneself', null, 'select public.grant_profile_role(auth.uid(), ''project_mentor'')',
        'exists (select 1 from public.profile_roles where role = ''project_mentor'')', '', '', '', '', '', ''),
    ('grant_profile_role: moderator, to oneself', 'delete from public.profile_roles where role = ''moderator''', 'select public.grant_profile_role(auth.uid(), ''moderator'')',
        'exists (select 1 from public.profile_roles where role = ''moderator'')', '', '', '', '', '', ''),
    ('revoke_profile_role: community', null, 'select public.revoke_profile_role(#01, ''community_builder'')',
        'not exists (select 1 from public.profile_roles where user_id = #01)', '', '', '', 'yes', 'yes', ''),
    ('revoke_profile_role: moderator', null, 'select public.revoke_profile_role(#03, ''moderator'')',
        'not exists (select 1 from public.profile_roles where user_id = #03)', '', '', '', '', 'yes', ''),
    ('revoke_profile_role: staff', 'insert into public.profile_roles (user_id, role) values (#09, ''staff'')', 'select public.revoke_profile_role(#09, ''staff'')',
        'not exists (select 1 from public.profile_roles where user_id = #09)', '', '', '', '', 'yes', ''),
    ('place_legal_hold', null, 'select public.place_legal_hold(#02, ''x'')',
        'exists (select 1 from public.legal_holds where user_id = #02)', '', '', '', '', 'yes', ''),
    ('release_legal_hold', null, 'select public.release_legal_hold(#01)',
        '(select released_at is not null from public.legal_holds)', '', '', '', '', 'yes', ''),

    ('redeem_beta_invite', null, 'select public.redeem_beta_invite(''access'')',
        '(select use_count = 1 from public.beta_invites)', '', 'yes', 'yes', 'yes', 'yes', 'yes'),
    ('sync_discord_identity', 'insert into auth.identities (user_id, provider, provider_id, identity_data) values (#01, ''discord'', ''2'', ''{"provider_id": "2", "user_name": "x"}'')', 'select public.sync_discord_identity()',
        'exists (select 1 from public.social_connections where provider_user_id = ''2'')', '', '', 'yes', '', '', ''),
    ('request_account_deletion_challenge', null, 'select public.request_account_deletion_challenge()',
        '(select token <> #32 from public.account_deletion_challenges where user_id = #01)', '', '', 'yes', '', '', ''),
    ('self_delete_account: with the owner''s code', 'delete from public.legal_holds; delete from public.account_deletion_jobs', 'select public.self_delete_account(#32)',
        'exists (select 1 from public.account_deletion_jobs)', '', '', 'yes', '', '', '');

-- One row of the owner (1) in every table, and nothing but what a role needs. 2 is a stranger, 3 a
-- moderator, 4 staff, 5 a catalog moderator, 9 somebody else. The build is private, but in all else
-- as open as it can be: it is featured, and the draft belongs to it.
insert into auth.users (id, email) select pg_temp.uid(n), 'access-' || n || '@example.test' from generate_series(1, 5) as n;
set local session_replication_role = replica;
do $$
declare
    v_table text;
begin
    for v_table in select format('%I.%I', schemaname, tablename) from pg_tables where schemaname = 'public' or (schemaname, tablename) = ('storage', 'objects') loop
        execute 'delete from ' || v_table;
    end loop;
end;
$$;
insert into public.profile_roles (user_id, role, granted_by) values (pg_temp.uid(1), 'community_builder', pg_temp.uid(1)), (pg_temp.uid(3), 'moderator', null), (pg_temp.uid(4), 'staff', null);
insert into public.catalog_moderators (user_id, granted_by) values (pg_temp.uid(5), pg_temp.uid(1)), (pg_temp.uid(9), pg_temp.uid(1));
insert into public.account_deletion_challenges (user_id, token, expires_at) values (pg_temp.uid(1), pg_temp.uid(32), now() + interval '1 hour');
insert into public.account_deletion_jobs (former_user_id) values (pg_temp.uid(1));
insert into public.beta_invites (code, created_by) values ('access', pg_temp.uid(1));
insert into public.legal_holds (user_id, placed_by) values (pg_temp.uid(1), pg_temp.uid(1));
insert into public.write_counts (user_id, kind, since, writes) values (pg_temp.uid(1), 'comments', now(), 1);
insert into public.client_errors (signed_in, page, message, stack, user_agent) values (true, '/', 'x', '', '');
insert into public.required_agreements (document, version) values ('terms', '2026-01-01');
insert into public.agreements (user_id, document, version) values (pg_temp.uid(1), 'terms', '2026-01-01');
insert into public.profiles (id, username, featured_build_id) values (pg_temp.uid(1), 'access_owner', pg_temp.uid(10));
insert into public.follows (follower_id, following_id) values (pg_temp.uid(1), pg_temp.uid(2)), (pg_temp.uid(2), pg_temp.uid(1));
insert into public.social_connections (user_id, provider, provider_user_id, provider_username, is_public) values (pg_temp.uid(1), 'discord', '1', 'x', false);
insert into public.builds (id, user_id, title, slug, category, visibility, featured, status, progress) values (pg_temp.uid(10), pg_temp.uid(1), 'x', 'access', 'workstation', 'private', true, 'completed', 100);
insert into public.build_revisions (id, build_id, user_id, title, update_type, snapshot_title, snapshot_description, category, created_at) values (pg_temp.uid(11), pg_temp.uid(10), pg_temp.uid(1), 'x', 'update', 'Older', '', 'workstation', now() - interval '1 day');
insert into public.revision_media (revision_id, storage_path) values (pg_temp.uid(11), 'projects/' || pg_temp.uid(12) || '/version.jpg');
insert into public.project_drafts (id, user_id, title, description, category, published_build_id, cover_media_id) values (pg_temp.uid(12), pg_temp.uid(1), 'Draft', repeat('x', 20), 'workstation', pg_temp.uid(10), pg_temp.uid(17));
insert into public.project_media (id, draft_id, storage_path) values (pg_temp.uid(17), pg_temp.uid(12), 'projects/' || pg_temp.uid(12) || '/draft.jpg');
insert into public.saved_setup_categories (user_id, name, normalized_name) values (pg_temp.uid(1), 'x', 'x');
insert into public.build_view_cooldowns (build_id, viewer_key) values (pg_temp.uid(10), 'user:' || pg_temp.uid(1));
insert into public.comments (id, build_id, user_id, body) values (pg_temp.uid(13), pg_temp.uid(10), pg_temp.uid(1), 'x');
insert into public.likes (build_id, user_id) values (pg_temp.uid(10), pg_temp.uid(1));
insert into public.saved_builds (build_id, user_id) values (pg_temp.uid(10), pg_temp.uid(1));
insert into public.notifications (id, recipient_id, actor_id, type) values (pg_temp.uid(18), pg_temp.uid(1), pg_temp.uid(2), 'follow');
insert into public.content_reports (id, reporter_id, target_type, target_id, reason) values (pg_temp.uid(19), pg_temp.uid(1), 'profile', pg_temp.uid(2), 'spam');
insert into public.feedback_submissions (id, user_id, category, message) values (pg_temp.uid(30), pg_temp.uid(1), 'bug', 'x');
insert into public.moderation_actions (actor_id, action_type, target_type, target_id) values (pg_temp.uid(1), 'content_removed', 'profile', pg_temp.uid(2));
insert into public.components (id, technology_id, field_key, canonical_name, created_by) values (pg_temp.uid(14), 'x', 'x', 'x', pg_temp.uid(1));
insert into public.component_aliases (component_id, alias, technology_id, field_key) values (pg_temp.uid(14), 'x', 'x', 'x');
insert into public.component_retail_variants (id, component_id, variant_name) values (pg_temp.uid(15), pg_temp.uid(14), 'x');
insert into public.retailers (id, name, slug, homepage_url) values (pg_temp.uid(16), 'x', 'x', 'https://example.test');
insert into public.component_retailer_links (variant_id, retailer_id, url) values (pg_temp.uid(15), pg_temp.uid(16), 'https://example.test');
insert into public.component_submissions (id, technology_id, field_key, submitted_name, submitted_by) values (pg_temp.uid(31), 'x', 'x', 'x', pg_temp.uid(1));
insert into storage.buckets (id, name) values ('project-images', 'project-images') on conflict do nothing;
insert into storage.objects (bucket_id, name, owner_id, metadata)
    select 'project-images', name, pg_temp.uid(1)::text, '{"size": 1}'
    from unnest(array['avatars/' || pg_temp.uid(1) || '/500.jpg', 'projects/' || pg_temp.uid(12) || '/draft.jpg', 'projects/' || pg_temp.uid(12) || '/version.jpg']) as name;

-- From here on, this person is asking, as through the API (0 is not signed in).
-- They have just entered their password.
create function pg_temp.become(p_user integer) returns void language plpgsql as $$
declare
    v_role text := case p_user when 0 then 'anon' else 'authenticated' end;
begin
    perform set_config('request.jwt.claims', (jsonb_build_object('role', v_role) || case p_user when 0 then '{}' else jsonb_build_object(
        'sub', pg_temp.uid(p_user), 'amr', jsonb_build_array(jsonb_build_object('method', 'password', 'timestamp', extract(epoch from now())::bigint))) end)::text, true);
    perform set_config('role', v_role, true);
end;
$$;

-- What this person can do with the rows of a table. Nothing that it tries stays.
create function pg_temp.may(p_user integer, p_table text, p_prepare text) returns text language plpgsql as $$
declare
    v_can text := '';
    v_columns text;
    v_row jsonb;
    v_mine jsonb;
    v_signed jsonb;
    v_given jsonb;
    v_change text;
    v_changes text[];
    v_gift text;
    v_rows bigint;
begin
    if p_prepare is not null then
        execute pg_temp.with_ids(p_prepare);
    end if;
    execute format('select to_jsonb(t) from %s as t %s limit 1', p_table, case p_table
        when 'public.profile_roles' then 'order by user_id'
        when 'public.catalog_moderators' then 'order by user_id desc' -- Somebody else's, also for the catalog moderator.
        else '' end) into strict v_row;
    select string_agg(quote_ident(attname), ', ') into v_columns
        from pg_attribute where attrelid = p_table::regclass and attnum > 0 and not attisdropped and attgenerated = '';

    -- The same row as if it were this person's, in a draft of their own; as if they
    -- had only signed it (granted_by and the like); and as if it were somebody
    -- else's (9).
    v_mine := replace(replace(v_row::text, pg_temp.uid(1)::text, pg_temp.uid(p_user)::text), pg_temp.uid(12)::text, pg_temp.uid(20 + p_user)::text)::jsonb;
    select v_row || coalesce(jsonb_object_agg(key, v_mine -> key), '{}') into v_signed from jsonb_each(v_row) where key like '%\_by';
    v_given := replace(replace(v_row::text, pg_temp.uid(1)::text, pg_temp.uid(9)::text), pg_temp.uid(12)::text, pg_temp.uid(29)::text)::jsonb;
    if p_table in ('public.project_media', 'storage.objects') then
        insert into public.project_drafts (id, user_id, title, category)
            select pg_temp.uid(20 + n), pg_temp.uid(n), 'x', 'workstation' from unnest(array[p_user, 9]) as n;
    end if;
    if p_table = 'storage.objects' then
        -- Storage writes down who uploads.
        v_row := v_row || jsonb_build_object('owner_id', pg_temp.uid(p_user));
    end if;

    -- Each column to what it is, then the whole row to one's own, and then only
    -- the signature.
    select array_agg(format('(%1$s) = (select %1$s from jsonb_populate_record(null::%2$s, %3$L))', change.columns, p_table, change.value)) into v_changes
    from (
        select name as columns, v_row as value from unnest(string_to_array(v_columns, ', ')) as name
        union all
        select string_agg(quote_ident(key), ', '), v_mine from jsonb_each(v_mine) where v_row -> key <> value and quote_ident(key) = any (string_to_array(v_columns, ', ')) having count(*) > 0
        union all
        select string_agg(quote_ident(key), ', '), v_signed from jsonb_each(v_signed) where v_row -> key <> value and quote_ident(key) = any (string_to_array(v_columns, ', ')) having count(*) > 0
    ) as change;
    select format('(%1$s) = (select %1$s from jsonb_populate_record(null::%2$s, %3$L))', string_agg(quote_ident(key), ', '), p_table, v_given) into v_gift
        from jsonb_each(v_given) where v_row -> key <> value and key <> 'owner_id' and quote_ident(key) = any (string_to_array(v_columns, ', ')) having count(*) > 0;

    perform pg_temp.become(p_user);

    begin
        execute 'select count(*) from ' || p_table into v_rows;
        if v_rows > 0 then v_can := v_can || 'r'; end if;
    exception when insufficient_privilege then null;
    end;

    -- The rules for access come before those for unique values.
    begin
        execute format('insert into %1$s (%2$s) select %2$s from jsonb_populate_record(null::%1$s, %3$L)', p_table, v_columns, v_row);
        raise unique_violation;
    exception
        when insufficient_privilege then null;
        when unique_violation then v_can := v_can || 'a';
    end;

    foreach v_mine in array array[v_mine, v_signed] loop
        exit when v_can ~ '[an]';
        begin
            execute format('insert into %1$s (%2$s) select %2$s from jsonb_populate_record(null::%1$s, %3$L)', p_table, v_columns, v_mine);
            raise unique_violation;
        exception
            when insufficient_privilege then null;
            when unique_violation then v_can := v_can || 'n';
        end;
    end loop;

    foreach v_change in array v_changes loop
        begin
            execute format('update %s set %s', p_table, v_change);
            get diagnostics v_rows = row_count;
        exception when insufficient_privilege then v_rows := 0;
        end;
        if v_rows > 0 then
            v_can := v_can || 'w';
            exit;
        end if;
    end loop;

    if v_gift is not null then
        begin
            execute format('update %s set %s', p_table, v_gift);
            get diagnostics v_rows = row_count;
            if v_rows > 0 then v_can := v_can || 'g'; end if;
        exception when insufficient_privilege then null;
        end;
    end if;

    begin
        execute 'delete from ' || p_table;
        get diagnostics v_rows = row_count;
        if v_rows > 0 then v_can := v_can || 'd'; end if;
    exception when insufficient_privilege then null;
    end;

    raise exception '%', v_can using errcode = 'AC000';
exception when sqlstate 'AC000' then
    return sqlerrm;
end;
$$;

-- Whether a call works for this person. Nothing that it does stays.
create function pg_temp.works(p_user integer, p_prepare text, p_call text, p_effect text) returns text language plpgsql as $$
declare
    v_call text := pg_temp.with_ids(p_call);
    v_rows bigint := 0;
    v_works boolean;
begin
    if p_prepare is not null then
        execute pg_temp.with_ids(p_prepare);
    end if;

    perform pg_temp.become(p_user);
    begin
        execute v_call;
        get diagnostics v_rows = row_count;
    exception when insufficient_privilege or raise_exception then null;
    end;
    perform set_config('role', 'none', true);

    if p_effect is null then
        v_works := v_rows > 0;
    else
        execute 'select ' || pg_temp.with_ids(p_effect) into strict v_works;
    end if;
    raise exception '%', case when v_works then 'yes' else '' end using errcode = 'AC000';
exception when sqlstate 'AC000' then
    return sqlerrm;
end;
$$;

do $$
declare
    v record;
    v_missing text;
    v_bad integer := 0;
begin
    for v in
        select what, array[visitor, stranger, owner, moderator, staff, curator] as expected,
            array(select pg_temp.may(n, case when what like '%.%' then '' else 'public.' end || split_part(what, ':', 1), prepare) from unnest(array[0, 2, 1, 3, 4, 5]) with ordinality as u (n, i) order by i) as found
        from tables
        union all
        select what || '()', array[visitor, stranger, owner, moderator, staff, curator],
            array(select pg_temp.works(n, prepare, call, effect) from unnest(array[0, 2, 1, 3, 4, 5]) with ordinality as u (n, i) order by i)
        from calls
    loop
        if v.found = v.expected then
            raise notice 'PASS: %', v.what;
        else
            v_bad := v_bad + 1;
            raise warning 'FAIL: % (visitor, stranger, owner, moderator, staff, catalog moderator): expected %, found %', v.what, v.expected, v.found;
        end if;
    end loop;

    for v_missing in
        select relname::text from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p', 'v', 'm', 'f')
            and relname not in (select split_part(what, ':', 1) from tables)
        union all
        select proname || '()' from pg_proc as p where pronamespace = 'public'::regnamespace and prorettype <> 'trigger'::regtype
            and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))
            group by proname having count(*) > 1 or proname not in (select split_part(what, ':', 1) from calls)
        union all
        select 'bucket ' || id from storage.buckets where id <> 'project-images' or public
        union all
        -- By name and content, too: a rule for a folder that no row above is in
        -- changes no result. After changing a rule on purpose, check that the
        -- rows above cover it, and copy its new fingerprint from the message.
        select format('rule for files "%s" (%s)', policyname, print) from (
            select policyname, tablename, concat(qual, with_check) as rule,
                md5(concat_ws('|', cmd, roles::text, permissive, qual, with_check)) as print
            from pg_policies where schemaname = 'storage'
        ) as rules
        where tablename <> 'objects' or rule not like '%''project-images''%' or (policyname, print) not in (values
            ('Anyone can read avatar files', '55b14c094100cd99150a603564cf937e'),
            ('Build covers are readable with the build', 'c00e45d58ade1a037e7fff03bbc743ed'),
            ('Owners can delete their draft media files', 'e4c735d10bf807a22a4168c056986b03'),
            ('Owners can insert their draft media files', 'e8451e1d6866fae61af5f091ec67d4a5'),
            ('Owners can read their revision media', 'd17da35a0223045575ec19f26920b053'),
            ('Owners can select their draft media files', '1e239bcdb67edd6b2ffcfc4c64f4c96e'),
            ('Owners can update their draft media files', '1d1e80de21567a7d6a1bc9f0705d03b9'),
            ('Owners can update their own avatar files', '8da1d3516e9c7d965bae6c591cbe7838'),
            ('Owners can upload their own avatar files', 'ec6c60db9ac569a1a2a68c45745544f4'),
            ('Public can read revision media for public builds', '2a5b42bd405429f97894bab6c60b82f6')
        )
    loop
        v_bad := v_bad + 1;
        raise warning 'FAIL: % has no line here', v_missing;
    end loop;

    if v_bad > 0 then
        raise exception 'FAIL: % line(s) differ', v_bad;
    end if;
end;
$$;

rollback;
