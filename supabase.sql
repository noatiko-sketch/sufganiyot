begin;

create schema if not exists donut_game_private;
revoke all on schema donut_game_private from public, anon, authenticated;

create table if not exists donut_game_private.players (
    id uuid primary key default gen_random_uuid(),
    token_hash bytea not null unique,
    name text not null check (char_length(name) between 1 and 64),
    donuts bigint not null default 0 check (donuts >= 0),
    latkes bigint not null default 0 check (latkes >= 0),
    check (donuts::numeric + latkes <= 9007199254740991)
);

create table if not exists donut_game_private.groups (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null references donut_game_private.players (id),
    name text not null check (char_length(name) between 1 and 64),
    image text
);

create table if not exists donut_game_private.members (
    group_id uuid not null references donut_game_private.groups (id),
    player_id uuid not null references donut_game_private.players (id),
    removed boolean not null default false,
    primary key (group_id, player_id)
);

create index if not exists donut_game_groups_by_player
    on donut_game_private.members (player_id, group_id) where not removed;

create table if not exists donut_game_private.actions (
    player_id uuid not null references donut_game_private.players (id),
    id uuid not null,
    food text not null check (food in ('donuts', 'latkes')),
    primary key (player_id, id)
);

alter table donut_game_private.players enable row level security;
alter table donut_game_private.groups enable row level security;
alter table donut_game_private.members enable row level security;
alter table donut_game_private.actions enable row level security;
revoke all on all tables in schema donut_game_private from public, anon, authenticated;

-- Extra browsers that continued as an existing participant, per opened group.
create table if not exists donut_game_private.devices (
    token_hash bytea not null,
    group_id uuid not null references donut_game_private.groups (id) on delete cascade,
    player_id uuid not null references donut_game_private.players (id),
    primary key (token_hash, group_id)
);
alter table donut_game_private.devices enable row level security;
revoke all on donut_game_private.devices from public, anon, authenticated;

create or replace function donut_game_private.token_hash(p_token uuid)
returns bytea
language sql
immutable
strict
set search_path = ''
as $$
    select pg_catalog.sha256(pg_catalog.convert_to(p_token::text, 'UTF8'));
$$;

create or replace function donut_game_private.player_id(p_token uuid)
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
    v_hash bytea := donut_game_private.token_hash(p_token);
    v_player uuid;
begin
    select id into v_player from donut_game_private.players where token_hash = v_hash;
    if v_player is null then
        select player_id into v_player from donut_game_private.devices
        where token_hash = v_hash limit 1;
    end if;
    if v_player is null then
        raise exception 'player_not_found' using errcode = '42501';
    end if;
    return v_player;
end;
$$;

-- The original browser sees all of its groups; an added browser only the ones it opened by link.
create or replace function donut_game_private.can_access(p_token uuid, p_group uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
    select exists (
        select 1 from donut_game_private.players
        where token_hash = donut_game_private.token_hash(p_token)
    ) or exists (
        select 1 from donut_game_private.devices
        where token_hash = donut_game_private.token_hash(p_token) and group_id = p_group
    );
$$;

create or replace function donut_game_private.grant_device(p_token uuid, p_group uuid)
returns void
language sql
set search_path = ''
as $$
    insert into donut_game_private.devices (token_hash, group_id, player_id)
    select token_hash, p_group, player_id from donut_game_private.devices
    where token_hash = donut_game_private.token_hash(p_token) limit 1
    on conflict (token_hash, group_id) do nothing;
$$;

create or replace function donut_game_private.name_key(p_name text)
returns text
language sql immutable strict
set search_path = ''
as $$
    select translate(p_name, chr(9) || chr(10) || chr(11) || chr(12) || chr(13) || chr(32) || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279), '');
$$;

-- Names are unique inside a group only.
drop index if exists donut_game_private.players_name_key_unique;

alter table donut_game_private.players
    add column if not exists icon smallint check (icon between 0 and 23);


-- Each participant can be called something different in every group.
-- players.name stays as the last chosen name, used by default in the next group.
alter table donut_game_private.members
    add column if not exists name text check (char_length(name) between 1 and 64);
update donut_game_private.members as membership
set name = player.name
from donut_game_private.players as player
where player.id = membership.player_id and membership.name is null;

create or replace function donut_game_private.clean_name(p_name text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
    v_name text := btrim(p_name);
begin
    if v_name is null or char_length(v_name) not between 1 and 64
       or donut_game_private.name_key(v_name) = '' then
        raise exception 'invalid_name' using errcode = '22023';
    end if;
    return v_name;
end;
$$;

create or replace function donut_game_private.name_in_group(p_group uuid, p_name text, p_except uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
    select exists (
        select 1 from donut_game_private.members as membership
        join donut_game_private.players as other on other.id = membership.player_id
        where membership.group_id = p_group and not membership.removed
            and other.id is distinct from p_except
            and donut_game_private.name_key(coalesce(membership.name, other.name))
                = donut_game_private.name_key(p_name)
    );
$$;

create or replace function donut_game_private.game_register(p_token uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if p_token is null then
        raise exception 'missing_token' using errcode = '22023';
    end if;

    insert into donut_game_private.players (token_hash, name)
    values (donut_game_private.token_hash(p_token), donut_game_private.clean_name(p_name))
    on conflict (token_hash) do nothing;
end;
$$;

create or replace function donut_game_private.game_state_internal(
    p_token uuid, p_group uuid, p_include_images boolean
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
    v_player uuid := donut_game_private.player_id(p_token);
begin
    return (select jsonb_build_object(
        'me', jsonb_build_object(
            'id', player.id, 'name', coalesce((
                select mine.name from donut_game_private.members as mine
                where mine.group_id = p_group and mine.player_id = player.id and not mine.removed
                    and donut_game_private.can_access(p_token, p_group)
            ), player.name), 'icon', player.icon,
            'donuts', player.donuts, 'latkes', player.latkes
        ),
        'groups', coalesce((
            select jsonb_agg(
                jsonb_build_object(
                    'id', team.id, 'name', team.name,
                    'owner', team.owner_id = player.id
                ) || case when p_include_images then jsonb_build_object('image', team.image)
                     else '{}'::jsonb end
                order by team.name, team.id
            )
            from donut_game_private.members as membership
            join donut_game_private.groups as team on team.id = membership.group_id
            where membership.player_id = player.id and not membership.removed
                and donut_game_private.can_access(p_token, team.id)
        ), '[]'::jsonb),
        'board', coalesce((
            select jsonb_agg(
                jsonb_build_object(
                    'id', competitor.id, 'name', coalesce(membership.name, competitor.name),
                    'icon', competitor.icon,
                    'donuts', competitor.donuts, 'latkes', competitor.latkes
                ) order by (competitor.donuts::bigint + competitor.latkes) desc,
                    coalesce(membership.name, competitor.name), competitor.id
            )
            from donut_game_private.members as membership
            join donut_game_private.players as competitor on competitor.id = membership.player_id
            where membership.group_id = p_group and not membership.removed
            and donut_game_private.can_access(p_token, p_group)
            and exists (
                select 1 from donut_game_private.members as access
                where access.group_id = p_group and access.player_id = player.id and not access.removed
            )
        ), '[]'::jsonb)
    )
    from donut_game_private.players as player
    where player.id = v_player);
end;
$$;

create or replace function donut_game_private.game_state(p_token uuid, p_group uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    select donut_game_private.game_state_internal(p_token, p_group, true);
$$;

create or replace function donut_game_private.game_poll(p_token uuid, p_group uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    select donut_game_private.game_state_internal(p_token, p_group, false);
$$;

create or replace function donut_game_private.game_rename(p_token uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_player uuid := donut_game_private.player_id(p_token);
    v_name text := donut_game_private.clean_name(p_name);
begin
    perform pg_catalog.pg_advisory_xact_lock(7423001);
    if exists (
        select 1 from donut_game_private.players
        where id = v_player and donut_game_private.name_key(name) <> donut_game_private.name_key(v_name)
    ) and exists (
        select 1 from donut_game_private.members
        where player_id = v_player and not removed
            and donut_game_private.name_in_group(group_id, v_name, v_player)
    ) then
        raise exception 'name_taken' using errcode = '23505';
    end if;
    update donut_game_private.players set name = v_name where id = v_player;
    update donut_game_private.members set name = v_name where player_id = v_player;
end;
$$;

create or replace function donut_game_private.game_rename_in_group(p_token uuid, p_group uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_player uuid := donut_game_private.player_id(p_token);
    v_name text := donut_game_private.clean_name(p_name);
    v_current text;
begin
    perform pg_catalog.pg_advisory_xact_lock(7423001);
    select coalesce(membership.name, player.name) into v_current
    from donut_game_private.members as membership
    join donut_game_private.players as player on player.id = membership.player_id
    where membership.group_id = p_group and membership.player_id = v_player and not membership.removed
        and donut_game_private.can_access(p_token, p_group);
    if not found then
        raise exception 'removed_from_group' using errcode = '42501';
    end if;
    if donut_game_private.name_key(v_current) <> donut_game_private.name_key(v_name)
       and donut_game_private.name_in_group(p_group, v_name, v_player) then
        raise exception 'name_taken' using errcode = '23505';
    end if;
    update donut_game_private.members set name = v_name
    where group_id = p_group and player_id = v_player;
    update donut_game_private.players set name = v_name where id = v_player;
end;
$$;

create or replace function donut_game_private.game_set_icon(p_token uuid, p_icon integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_player uuid := donut_game_private.player_id(p_token);
begin
    if p_icon is null or p_icon not between 0 and 23 then
        raise exception 'invalid_icon' using errcode = '22023';
    end if;
    update donut_game_private.players set icon = p_icon where id = v_player;
end;
$$;

create or replace function donut_game_private.game_set_counts(
    p_token uuid, p_donuts bigint, p_latkes bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_player uuid := donut_game_private.player_id(p_token);
    v_totals jsonb;
begin
    if (p_donuts is null and p_latkes is null) or p_donuts < 0 or p_latkes < 0 then
        raise exception 'invalid_count' using errcode = '22023';
    end if;
    update donut_game_private.players
    set donuts = coalesce(p_donuts, donuts),
        latkes = coalesce(p_latkes, latkes)
    where id = v_player
        and coalesce(p_donuts, donuts)::numeric + coalesce(p_latkes, latkes) <= 9007199254740991
    returning jsonb_build_object('donuts', donuts, 'latkes', latkes) into v_totals;
    if not found then
        raise exception 'invalid_count' using errcode = '22023';
    end if;
    return v_totals;
end;
$$;

create or replace function donut_game_private.game_increment(p_token uuid, p_food text, p_action uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_player uuid := donut_game_private.player_id(p_token);
    v_totals jsonb;
begin
    if p_food is null or p_food not in ('donuts', 'latkes') or p_action is null then
        raise exception 'invalid_increment' using errcode = '22023';
    end if;

    insert into donut_game_private.actions (player_id, id, food)
    values (v_player, p_action, p_food)
    on conflict (player_id, id) do nothing;

    if found then
        update donut_game_private.players
        set donuts = donuts + (p_food = 'donuts')::integer,
            latkes = latkes + (p_food = 'latkes')::integer
        where id = v_player and donuts + latkes < 9007199254740991
        returning jsonb_build_object('donuts', donuts, 'latkes', latkes) into v_totals;
        if not found then
            raise exception 'invalid_count' using errcode = '22023';
        end if;
    else
        select jsonb_build_object('donuts', donuts, 'latkes', latkes) into v_totals
        from donut_game_private.players where id = v_player;
    end if;

    return v_totals;
end;
$$;

create or replace function donut_game_private.game_create_group(
    p_token uuid, p_name text, p_group uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_player uuid := donut_game_private.player_id(p_token);
    v_group uuid := coalesce(p_group, gen_random_uuid());
begin
    insert into donut_game_private.groups (id, owner_id, name)
    values (v_group, v_player, donut_game_private.clean_name(p_name))
    on conflict (id) do nothing;
    if not exists (
        select 1 from donut_game_private.groups where id = v_group and owner_id = v_player
    ) then
        raise exception 'group_id_conflict' using errcode = '23505';
    end if;
    insert into donut_game_private.members (group_id, player_id, name)
    select v_group, id, name from donut_game_private.players where id = v_player
    on conflict (group_id, player_id) do nothing;
    perform donut_game_private.grant_device(p_token, v_group);
    return v_group;
end;
$$;

create or replace function donut_game_private.invited_group_id(p_group text)
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
    v_group uuid;
begin
    if p_group is null or p_group !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
        raise exception 'group_not_found' using errcode = 'PT404';
    end if;
    v_group := p_group::uuid;
    if not exists (select 1 from donut_game_private.groups where id = v_group) then
        raise exception 'group_not_found' using errcode = 'PT404';
    end if;
    return v_group;
end;
$$;

create or replace function donut_game_private.game_invite_info(p_group text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_group uuid := donut_game_private.invited_group_id(p_group);
begin
    return (select jsonb_build_object('id', team.id, 'name', team.name, 'members', coalesce((
            select jsonb_agg(jsonb_build_object(
                    'id', person.id, 'name', coalesce(membership.name, person.name), 'icon', person.icon
                ) order by coalesce(membership.name, person.name), person.id)
            from donut_game_private.members as membership
            join donut_game_private.players as person on person.id = membership.player_id
            where membership.group_id = team.id and not membership.removed
        ), '[]'::jsonb))
        from donut_game_private.groups as team where team.id = v_group);
end;
$$;

create or replace function donut_game_private.game_join_as(p_token uuid, p_group text, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_player uuid := donut_game_private.player_id(p_token);
    v_group uuid := donut_game_private.invited_group_id(p_group);
    v_name text;
begin
    perform pg_catalog.pg_advisory_xact_lock(7423001);
    if not exists (
        select 1 from donut_game_private.members where group_id = v_group and player_id = v_player
    ) then
        if p_name is null then
            select name into v_name from donut_game_private.players where id = v_player;
        else
            v_name := donut_game_private.clean_name(p_name);
        end if;
        if donut_game_private.name_in_group(v_group, v_name, v_player) then
            raise exception 'name_taken' using errcode = '23505';
        end if;
        insert into donut_game_private.members (group_id, player_id, name)
        values (v_group, v_player, v_name);
        update donut_game_private.players set name = v_name where id = v_player;
    end if;
    if exists (
        select 1 from donut_game_private.members
        where group_id = v_group and player_id = v_player and removed
    ) then
        raise exception 'removed_from_group' using errcode = '42501';
    end if;
    perform donut_game_private.grant_device(p_token, v_group);
end;
$$;

create or replace function donut_game_private.game_join_group(p_token uuid, p_group text)
returns void
language sql
security definer
set search_path = ''
as $$
    select donut_game_private.game_join_as(p_token, p_group, null);
$$;

-- A first-time visitor: create the participant and join in one step.
create or replace function donut_game_private.game_enter(p_token uuid, p_group text, p_name text, p_icon integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    perform donut_game_private.game_register(p_token, p_name);
    perform donut_game_private.game_set_icon(p_token, p_icon);
    perform donut_game_private.game_join_as(p_token, p_group, p_name);
end;
$$;

-- A browser that forgot its user continues as an existing member of the invited group.
create or replace function donut_game_private.game_claim(p_token uuid, p_group text, p_member uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_group uuid := donut_game_private.invited_group_id(p_group);
    v_hash bytea := donut_game_private.token_hash(p_token);
begin
    if p_token is null or exists (select 1 from donut_game_private.players where token_hash = v_hash)
       or exists (select 1 from donut_game_private.devices where token_hash = v_hash and player_id <> p_member) then
        raise exception 'invalid_claim' using errcode = '22023';
    end if;
    if not exists (
        select 1 from donut_game_private.members
        where group_id = v_group and player_id = p_member and not removed
    ) then
        raise exception 'member_not_found' using errcode = 'PT404';
    end if;
    insert into donut_game_private.devices (token_hash, group_id, player_id)
    values (v_hash, v_group, p_member)
    on conflict (token_hash, group_id) do nothing;
end;
$$;

create or replace function donut_game_private.game_update_group(
    p_token uuid, p_group uuid, p_name text, p_image text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_owner uuid := donut_game_private.player_id(p_token);
    v_image text := nullif(p_image, '');
begin
    if v_image is not null and (
        char_length(v_image) > 270000
        or v_image !~ '^data:image/(jpeg|png|webp);base64,[a-zA-Z0-9+/]+={0,2}$'
    ) then
        raise exception 'invalid_image' using errcode = '22023';
    end if;

    update donut_game_private.groups
    set name = donut_game_private.clean_name(p_name), image = v_image
    where id = p_group and owner_id = v_owner and donut_game_private.can_access(p_token, p_group);

    if not found then
        raise exception 'group_owner_required' using errcode = '42501';
    end if;
end;
$$;

create or replace function donut_game_private.game_delete_group(p_token uuid, p_group uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_player uuid := donut_game_private.player_id(p_token);
    v_owner uuid;
begin
    select owner_id into v_owner
    from donut_game_private.groups
    where id = p_group
    for update;

    if not found then
        return;
    end if;

    if v_owner <> v_player or not donut_game_private.can_access(p_token, p_group) then
        raise exception 'group_owner_required' using errcode = '42501';
    end if;

    delete from donut_game_private.members where group_id = p_group;
    delete from donut_game_private.groups where id = p_group;
end;
$$;

create or replace function donut_game_private.game_remove_member(
    p_token uuid, p_group uuid, p_member uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_owner uuid := donut_game_private.player_id(p_token);
begin
    if not exists (
        select 1 from donut_game_private.groups where id = p_group and owner_id = v_owner
    ) or not donut_game_private.can_access(p_token, p_group) then
        raise exception 'group_owner_required' using errcode = '42501';
    end if;

    if p_member = v_owner then
        raise exception 'cannot_remove_owner' using errcode = '22023';
    end if;

    update donut_game_private.members
    set removed = true
    where group_id = p_group and player_id = p_member;
end;
$$;

-- Publish only these invoker entry points through the Data API.
create or replace function public.game_register(p_token uuid, p_name text)
returns void
language sql
security invoker
set search_path = ''
as $$
    select donut_game_private.game_register(p_token, p_name);
$$;

create or replace function public.game_state(p_token uuid, p_group uuid default null)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
    select donut_game_private.game_state(p_token, p_group);
$$;

create or replace function public.game_poll(p_token uuid, p_group uuid default null)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
    select donut_game_private.game_poll(p_token, p_group);
$$;

create or replace function public.game_rename(p_token uuid, p_name text)
returns void
language sql
security invoker
set search_path = ''
as $$
    select donut_game_private.game_rename(p_token, p_name);
$$;

create or replace function public.game_rename_in_group(p_token uuid, p_group uuid, p_name text)
returns void
language sql
security invoker
set search_path = ''
as $$
    select donut_game_private.game_rename_in_group(p_token, p_group, p_name);
$$;

create or replace function public.game_join_as(p_token uuid, p_group text, p_name text)
returns void
language sql
security invoker
set search_path = ''
as $$
    select donut_game_private.game_join_as(p_token, p_group, p_name);
$$;

create or replace function public.game_set_icon(p_token uuid, p_icon integer)
returns void
language sql
security invoker
set search_path = ''
as $$
    select donut_game_private.game_set_icon(p_token, p_icon);
$$;

create or replace function public.game_enter(p_token uuid, p_group text, p_name text, p_icon integer)
returns void
language sql
security invoker
set search_path = ''
as $$
    select donut_game_private.game_enter(p_token, p_group, p_name, p_icon);
$$;

create or replace function public.game_claim(p_token uuid, p_group text, p_member uuid)
returns void
language sql
security invoker
set search_path = ''
as $$
    select donut_game_private.game_claim(p_token, p_group, p_member);
$$;

create or replace function public.game_set_counts(p_token uuid, p_donuts bigint, p_latkes bigint)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
    select donut_game_private.game_set_counts(p_token, p_donuts, p_latkes);
$$;

create or replace function public.game_increment(p_token uuid, p_food text, p_action uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
    select donut_game_private.game_increment(p_token, p_food, p_action);
$$;

create or replace function public.game_create_group(p_token uuid, p_name text, p_group uuid default null)
returns uuid
language sql
security invoker
set search_path = ''
as $$
    select donut_game_private.game_create_group(p_token, p_name, p_group);
$$;

create or replace function public.game_invite_info(p_group text)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
    select donut_game_private.game_invite_info(p_group);
$$;

create or replace function public.game_join_group(p_token uuid, p_group text)
returns void
language sql
security invoker
set search_path = ''
as $$
    select donut_game_private.game_join_group(p_token, p_group);
$$;

create or replace function public.game_update_group(p_token uuid, p_group uuid, p_name text, p_image text)
returns void
language sql
security invoker
set search_path = ''
as $$
    select donut_game_private.game_update_group(p_token, p_group, p_name, p_image);
$$;

create or replace function public.game_delete_group(p_token uuid, p_group uuid)
returns void
language sql
security invoker
set search_path = ''
as $$
    select donut_game_private.game_delete_group(p_token, p_group);
$$;

create or replace function public.game_remove_member(p_token uuid, p_group uuid, p_member uuid)
returns void
language sql
security invoker
set search_path = ''
as $$
    select donut_game_private.game_remove_member(p_token, p_group, p_member);
$$;

-- All groups ranked by their total. Group ids are the invitation secret, so they are not returned.
create or replace function donut_game_private.game_groups(p_token uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_player uuid := donut_game_private.player_id(p_token);
begin
    return coalesce((
        select jsonb_agg(
            jsonb_build_object(
                'name', ranked.name, 'image', ranked.image, 'icon', ranked.icon,
                'donuts', ranked.donuts, 'latkes', ranked.latkes, 'mine', ranked.mine
            ) order by ranked.donuts + ranked.latkes desc, ranked.name, ranked.id
        )
        from (
            select team.id, team.name, team.image,
                abs(pg_catalog.hashtext(team.id::text)::bigint) % 24 as icon,
                sum(competitor.donuts)::bigint as donuts,
                sum(competitor.latkes)::bigint as latkes,
                bool_or(competitor.id = v_player)
                    and donut_game_private.can_access(p_token, team.id) as mine
            from donut_game_private.groups as team
            join donut_game_private.members as membership
                on membership.group_id = team.id and not membership.removed
            join donut_game_private.players as competitor on competitor.id = membership.player_id
            group by team.id
        ) as ranked
    ), '[]'::jsonb);
end;
$$;

create or replace function public.game_groups(p_token uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
    select donut_game_private.game_groups(p_token);
$$;

revoke all on all functions in schema donut_game_private from public, anon, authenticated;
grant usage on schema donut_game_private to anon, authenticated;

revoke all on function
    public.game_groups(uuid),
    public.game_register(uuid, text),
    public.game_set_icon(uuid, integer),
    public.game_enter(uuid, text, text, integer),
    public.game_claim(uuid, text, uuid),
    public.game_rename_in_group(uuid, uuid, text),
    public.game_join_as(uuid, text, text),
    public.game_state(uuid, uuid),
    public.game_poll(uuid, uuid),
    public.game_rename(uuid, text),
    public.game_set_counts(uuid, bigint, bigint),
    public.game_increment(uuid, text, uuid),
    public.game_create_group(uuid, text, uuid),
    public.game_invite_info(text),
    public.game_join_group(uuid, text),
    public.game_update_group(uuid, uuid, text, text),
    public.game_delete_group(uuid, uuid),
    public.game_remove_member(uuid, uuid, uuid)
from public, anon, authenticated;

grant execute on function
    public.game_groups(uuid),
    public.game_register(uuid, text),
    public.game_set_icon(uuid, integer),
    public.game_enter(uuid, text, text, integer),
    public.game_claim(uuid, text, uuid),
    public.game_rename_in_group(uuid, uuid, text),
    public.game_join_as(uuid, text, text),
    public.game_state(uuid, uuid),
    public.game_poll(uuid, uuid),
    public.game_rename(uuid, text),
    public.game_set_counts(uuid, bigint, bigint),
    public.game_increment(uuid, text, uuid),
    public.game_create_group(uuid, text, uuid),
    public.game_invite_info(text),
    public.game_join_group(uuid, text),
    public.game_update_group(uuid, uuid, text, text),
    public.game_delete_group(uuid, uuid),
    public.game_remove_member(uuid, uuid, uuid)
to anon, authenticated;

grant execute on function
    donut_game_private.game_groups(uuid),
    donut_game_private.game_register(uuid, text),
    donut_game_private.game_set_icon(uuid, integer),
    donut_game_private.game_enter(uuid, text, text, integer),
    donut_game_private.game_claim(uuid, text, uuid),
    donut_game_private.game_rename_in_group(uuid, uuid, text),
    donut_game_private.game_join_as(uuid, text, text),
    donut_game_private.game_state(uuid, uuid),
    donut_game_private.game_poll(uuid, uuid),
    donut_game_private.game_rename(uuid, text),
    donut_game_private.game_set_counts(uuid, bigint, bigint),
    donut_game_private.game_increment(uuid, text, uuid),
    donut_game_private.game_create_group(uuid, text, uuid),
    donut_game_private.game_invite_info(text),
    donut_game_private.game_join_group(uuid, text),
    donut_game_private.game_update_group(uuid, uuid, text, text),
    donut_game_private.game_delete_group(uuid, uuid),
    donut_game_private.game_remove_member(uuid, uuid, uuid)
to anon, authenticated;

notify pgrst, 'reload schema';
commit;

-- Usage analytics: creation times and anonymous events. Safe to run again.
begin;

-- Added without a default first, so rows that already exist keep an unknown (null) time.
alter table donut_game_private.players add column if not exists created_at timestamptz;
alter table donut_game_private.groups add column if not exists created_at timestamptz;
alter table donut_game_private.members add column if not exists created_at timestamptz;
alter table donut_game_private.actions add column if not exists created_at timestamptz;
alter table donut_game_private.devices add column if not exists created_at timestamptz;
alter table donut_game_private.players alter column created_at set default now();
alter table donut_game_private.groups alter column created_at set default now();
alter table donut_game_private.members alter column created_at set default now();
alter table donut_game_private.actions alter column created_at set default now();
alter table donut_game_private.devices alter column created_at set default now();

create table if not exists donut_game_private.events (
    id bigint generated always as identity primary key,
    at timestamptz not null default now(),
    device uuid not null,
    session uuid not null,
    name text not null,
    group_id uuid,
    source text,
    medium text,
    campaign text,
    referrer text,
    browser text,
    os text,
    new_device boolean not null default false,
    internal boolean not null default false,
    props jsonb not null default '{}'::jsonb
);
create index if not exists donut_game_events_by_time on donut_game_private.events (at);
create index if not exists donut_game_events_by_device on donut_game_private.events (device, at);
alter table donut_game_private.events enable row level security;
revoke all on donut_game_private.events from public, anon, authenticated;

-- Invalid input is dropped silently: tracking must never disturb the game.
create or replace function donut_game_private.game_track(p_context jsonb, p_events jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uuid constant text := '^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$';
    v_device uuid;
begin
    if coalesce(p_context ->> 'device', '') !~ v_uuid
        or coalesce(p_context ->> 'session', '') !~ v_uuid
        or coalesce(pg_catalog.jsonb_typeof(p_events), '') <> 'array' then
        return;
    end if;
    if pg_catalog.jsonb_array_length(p_events) > 30 then
        return;
    end if;
    v_device := (p_context ->> 'device')::uuid;
    if (select count(*) from donut_game_private.events
        where device = v_device and at > now() - interval '1 hour') >= 1000 then
        return;
    end if;

    insert into donut_game_private.events
        (device, session, name, group_id, source, medium, campaign, referrer, browser, os, new_device, internal, props)
    select v_device, (p_context ->> 'session')::uuid, e ->> 'name',
        case when e ->> 'group' ~ v_uuid then (e ->> 'group')::uuid end,
        pg_catalog.left(p_context ->> 'source', 64), pg_catalog.left(p_context ->> 'medium', 64),
        pg_catalog.left(p_context ->> 'campaign', 64), pg_catalog.left(p_context ->> 'referrer', 128),
        pg_catalog.left(p_context ->> 'browser', 16), pg_catalog.left(p_context ->> 'os', 16),
        coalesce(p_context ->> 'new_device' = 'true', false),
        coalesce(p_context ->> 'internal' = 'true', false),
        case when pg_catalog.jsonb_typeof(e -> 'props') = 'object'
            and pg_catalog.length((e -> 'props')::text) <= 500 then e -> 'props' else '{}'::jsonb end
    from pg_catalog.jsonb_array_elements(p_events) as e
    where e ->> 'name' ~ '^[a-z_]{1,32}$';
end;
$$;

create or replace function public.game_track(p_context jsonb, p_events jsonb)
returns void
language sql
security invoker
set search_path = ''
as $$
    select donut_game_private.game_track(p_context, p_events);
$$;

revoke all on function donut_game_private.game_track(jsonb, jsonb), public.game_track(jsonb, jsonb)
    from public, anon, authenticated;
grant execute on function donut_game_private.game_track(jsonb, jsonb), public.game_track(jsonb, jsonb)
    to anon, authenticated;

notify pgrst, 'reload schema';
commit;
