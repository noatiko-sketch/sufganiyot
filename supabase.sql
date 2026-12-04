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
    v_player uuid;
begin
    select id into v_player
    from donut_game_private.players
    where token_hash = donut_game_private.token_hash(p_token);

    if not found then
        raise exception 'player_not_found' using errcode = '42501';
    end if;
    return v_player;
end;
$$;

create or replace function donut_game_private.name_key(p_name text)
returns text
language sql immutable strict
set search_path = ''
as $$
    select translate(p_name, chr(9) || chr(10) || chr(11) || chr(12) || chr(13) || chr(32) || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279), '');
$$;

create unique index if not exists players_name_key_unique
    on donut_game_private.players (donut_game_private.name_key(name));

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
exception when unique_violation then
    raise exception 'name_taken' using errcode = '23505';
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
            'id', player.id, 'name', player.name,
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
        ), '[]'::jsonb),
        'board', coalesce((
            select jsonb_agg(
                jsonb_build_object(
                    'id', competitor.id, 'name', competitor.name,
                    'donuts', competitor.donuts, 'latkes', competitor.latkes
                ) order by (competitor.donuts::bigint + competitor.latkes) desc,
                    competitor.name, competitor.id
            )
            from donut_game_private.members as membership
            join donut_game_private.players as competitor on competitor.id = membership.player_id
            where membership.group_id = p_group and not membership.removed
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
begin
    update donut_game_private.players
    set name = donut_game_private.clean_name(p_name)
    where id = donut_game_private.player_id(p_token);
exception when unique_violation then
    raise exception 'name_taken' using errcode = '23505';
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
    insert into donut_game_private.members (group_id, player_id)
    values (v_group, v_player)
    on conflict (group_id, player_id) do nothing;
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
    return (select jsonb_build_object('id', id, 'name', name)
        from donut_game_private.groups where id = v_group);
end;
$$;

create or replace function donut_game_private.game_join_group(p_token uuid, p_group text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_player uuid := donut_game_private.player_id(p_token);
    v_group uuid := donut_game_private.invited_group_id(p_group);
begin
    insert into donut_game_private.members (group_id, player_id)
    values (v_group, v_player)
    on conflict (group_id, player_id) do nothing;
    if exists (
        select 1 from donut_game_private.members
        where group_id = v_group and player_id = v_player and removed
    ) then
        raise exception 'removed_from_group' using errcode = '42501';
    end if;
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
    where id = p_group and owner_id = v_owner;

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

    if v_owner <> v_player then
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
    ) then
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

revoke all on all functions in schema donut_game_private from public, anon, authenticated;
grant usage on schema donut_game_private to anon, authenticated;

revoke all on function
    public.game_register(uuid, text),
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
    public.game_register(uuid, text),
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
    donut_game_private.game_register(uuid, text),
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
