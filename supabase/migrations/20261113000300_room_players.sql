begin;

alter table public.submission_sessions add column join_required boolean not null default false;

create table public.cup_court_players (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.submission_sessions(id) on delete cascade,
  credential_hash text not null check (credential_hash ~ '^[a-f0-9]{64}$'),
  seat integer not null check (seat > 0),
  display_name text not null check (char_length(display_name) between 1 and 24 and display_name !~ '[[:cntrl:]]'),
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  left_at timestamptz,
  unique (session_id, id),
  unique (session_id, credential_hash),
  unique (session_id, seat)
);

alter table public.card_submissions
  add column player_id uuid,
  add constraint card_submissions_player_fk foreign key (session_id, player_id)
    references public.cup_court_players(session_id, id) on delete cascade;
create index card_submissions_player_idx on public.card_submissions(session_id, player_id, created_at, id)
  where player_id is not null;

alter table public.cup_court_players enable row level security;
revoke all on public.cup_court_players from public, anon, authenticated;
grant select, insert, update, delete on public.cup_court_players to service_role;

drop function public.cup_court_guest(text, text, text, text, uuid, text, jsonb, uuid);

create function public.cup_court_guest(
  p_operation text, p_client text, p_code text default null, p_host_hash text default null,
  p_submission uuid default null, p_status text default null, p_draft jsonb default null, p_request_id uuid default null,
  p_player_hash text default null, p_name text default null, p_join_required boolean default false
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  room public.submission_sessions%rowtype;
  player public.cup_court_players%rowtype;
  item public.card_submissions%rowtype;
  output jsonb;
  next_seat integer;
  joined_count integer;
  guest_limit integer;
begin
  if p_operation is null or p_operation not in ('create', 'status', 'submit', 'list', 'review', 'close', 'join', 'player_state', 'leave', 'room_state')
    or p_client is null or p_client !~ '^[a-f0-9]{64}$'
    or (p_player_hash is not null and p_player_hash !~ '^[a-f0-9]{64}$')
    or (p_name is not null and (char_length(p_name) not between 1 and 24 or p_name ~ '[[:cntrl:]]')) then
    return jsonb_build_object('status', 400, 'body', jsonb_build_object('error', 'Invalid room request.'));
  end if;

  -- The client budget lets an entire room share one Wi-Fi address.
  if not public.cup_court_take_rate('global:' || p_operation, 60, case p_operation when 'player_state' then 6000 else 1500 end)
    or not public.cup_court_take_rate('client:' || p_operation || ':' || p_client, 60,
      case p_operation
        when 'create' then 6
        when 'submit' then case when p_player_hash is null then 15 else 180 end
        when 'join' then 120
        when 'player_state' then 420
        else 90
      end) then
    return jsonb_build_object('status', 429, 'body', jsonb_build_object('error', 'Too many requests. Try again in a minute.'));
  end if;

  if p_operation = 'create' then
    if not public.cup_court_take_rate('rooms:' || p_client, 3600, 18)
      or not public.cup_court_take_rate('rooms:global', 3600, 500) then
      return jsonb_build_object('status', 429, 'body', jsonb_build_object('error', 'Room limit reached. Try again later.'));
    end if;
    delete from public.submission_rate_limits where window_start < now() - interval '1 day';
    delete from public.submission_sessions where expires_at < now() - interval '7 days';
    insert into public.submission_sessions (public_code, host_secret_hash, expires_at, join_required)
      values (p_code, p_host_hash, now() + interval '8 hours', p_join_required)
      returning * into room;
    return jsonb_build_object('status', 201, 'body', jsonb_build_object('code', room.public_code, 'expiresAt', room.expires_at));
  end if;

  if p_operation = 'status' then
    return jsonb_build_object('status', 200, 'body', jsonb_build_object('open', exists (
      select 1 from public.submission_sessions where public_code = p_code and is_open and expires_at > now()
    )));
  end if;

  -- Serialize writes with room closure and with other joins in the same room.
  select * into room from public.submission_sessions where public_code = p_code for update;

  if p_operation in ('join', 'player_state', 'leave', 'submit') then
    if room.id is null or not room.is_open or room.expires_at <= now() then
      return jsonb_build_object('status', 404, 'body', jsonb_build_object('error', 'This room has closed or expired.'));
    end if;

    if p_player_hash is not null then
      select * into player from public.cup_court_players
        where session_id = room.id and credential_hash = p_player_hash;
    end if;

    if p_operation = 'join' then
      if p_player_hash is null then
        return jsonb_build_object('status', 401, 'body', jsonb_build_object('error', 'This phone needs a player credential.'));
      end if;
      if player.id is null or player.left_at is not null then
        select count(*) into joined_count from public.cup_court_players where session_id = room.id and left_at is null;
        if joined_count >= 64 then
          return jsonb_build_object('status', 409, 'body', jsonb_build_object('error', 'This room already has 64 joined phones.'));
        end if;
      end if;
      if player.id is null then
        select coalesce(max(seat), 0) + 1 into next_seat from public.cup_court_players where session_id = room.id;
        if next_seat > 256 then
          return jsonb_build_object('status', 409, 'body', jsonb_build_object('error', 'This room has reached its device limit.'));
        end if;
        insert into public.cup_court_players (session_id, seat, display_name, credential_hash)
          values (room.id, next_seat, coalesce(p_name, 'Player ' || next_seat), p_player_hash)
          returning * into player;
      else
        update public.cup_court_players set last_seen_at = now(),
          display_name = case when left_at is not null then coalesce(p_name, display_name) else display_name end, left_at = null
          where id = player.id returning * into player;
      end if;
    elsif (p_operation <> 'submit' or room.join_required or p_player_hash is not null)
      and (player.id is null or (player.left_at is not null and p_operation <> 'leave')) then
      return jsonb_build_object('status', 401, 'body', jsonb_build_object('error', 'Join this room to continue.'));
    end if;

    if p_operation = 'leave' then
      update public.cup_court_players set left_at = now() where id = player.id and left_at is null;
      return jsonb_build_object('status', 200, 'body', jsonb_build_object('ok', true));
    end if;

    if p_operation = 'player_state' then
      update public.cup_court_players set last_seen_at = now() where id = player.id;
    end if;

    if p_operation in ('join', 'player_state') then
      select coalesce(jsonb_agg(public.cup_court_public_submission(s) order by s.created_at desc, s.id), '[]'::jsonb)
        into output from public.card_submissions s where s.session_id = room.id and s.player_id = player.id;
      return jsonb_build_object('status', 200, 'body', jsonb_build_object(
        'player', jsonb_build_object('id', player.id, 'name', player.display_name), 'prompts', output
      ));
    end if;

    if p_operation = 'submit' then
      guest_limit := case when player.id is null then 45 else 120 end;
      if not public.cup_court_take_rate('room:' || room.id::text, 60, guest_limit)
        or (player.id is not null and not public.cup_court_take_rate('player:' || player.id::text, 60, 8)) then
        return jsonb_build_object('status', 429, 'body', jsonb_build_object('error', 'Too many prompts. Try again in a minute.'));
      end if;

      select * into item from public.card_submissions where session_id = room.id and request_id = p_request_id;
      if item.id is not null then
        if item.player_id is distinct from player.id then
          return jsonb_build_object('status', 409, 'body', jsonb_build_object('error', 'This prompt could not be saved. Edit the prompt and try again.'));
        end if;
        return jsonb_build_object('status', 200, 'body', jsonb_build_object('ok', true, 'prompt', public.cup_court_public_submission(item)));
      end if;
      if (select count(*) from public.card_submissions where session_id = room.id) >= 120 then
        return jsonb_build_object('status', 409, 'body', jsonb_build_object('error', 'This room has reached its prompt limit.'));
      end if;
      insert into public.card_submissions (
        session_id, request_id, proposed_family, proposed_action, proposed_title, proposed_description, player_id
      ) values (
        room.id, p_request_id, (p_draft ->> 'family')::public.card_family, (p_draft ->> 'action')::public.card_action,
        p_draft ->> 'title', p_draft ->> 'description', player.id
      ) returning * into item;
      return jsonb_build_object('status', 201, 'body', jsonb_build_object('ok', true, 'prompt', public.cup_court_public_submission(item)));
    end if;
  end if;

  if room.id is null or p_host_hash is distinct from room.host_secret_hash then
    return jsonb_build_object('status', 403, 'body', jsonb_build_object('error', 'A valid host credential is required.'));
  end if;
  if room.expires_at <= now() then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error', 'This room has expired.'));
  end if;

  if p_operation = 'close' then
    update public.submission_sessions set is_open = false where id = room.id;
    return jsonb_build_object('status', 200, 'body', jsonb_build_object('ok', true));
  elsif p_operation = 'list' then
    select coalesce(jsonb_agg(public.cup_court_public_submission(s) order by s.created_at, s.id), '[]'::jsonb)
      into output from public.card_submissions s where s.session_id = room.id;
    return jsonb_build_object('status', 200, 'body', output);
  elsif p_operation = 'room_state' then
    return jsonb_build_object('status', 200, 'body', jsonb_build_object(
      'open', room.is_open,
      'players', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', p.id, 'name', p.display_name, 'connected', p.last_seen_at > now() - interval '70 seconds'
        ) order by p.seat), '[]'::jsonb)
        from public.cup_court_players p where p.session_id = room.id and p.left_at is null
      ),
      'prompts', (
        select coalesce(jsonb_agg(
          public.cup_court_public_submission(s) || jsonb_build_object('playerName', p.display_name) order by s.created_at desc, s.id
        ), '[]'::jsonb)
        from public.card_submissions s left join public.cup_court_players p on p.session_id = s.session_id and p.id = s.player_id
        where s.session_id = room.id
      )
    ));
  end if;

  update public.card_submissions set status = p_status, reviewed_at = coalesce(reviewed_at, now())
    where id = p_submission and session_id = room.id and (status = 'pending' or status = p_status)
    returning * into item;
  if item.id is null then
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error', 'That prompt is missing or has already been reviewed.'));
  end if;
  return jsonb_build_object('status', 200, 'body', public.cup_court_public_submission(item));
end;
$$;

revoke all on function public.cup_court_guest(text, text, text, text, uuid, text, jsonb, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.cup_court_guest(text, text, text, text, uuid, text, jsonb, uuid, text, text, boolean) to service_role;

commit;
