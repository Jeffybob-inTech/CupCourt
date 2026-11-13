begin;

create type public.card_family as enum ('personal', 'group', 'team', 'court', 'mini_game');
create type public.card_action as enum ('avoid', 'perform', 'compete', 'record', 'judge');
create type public.card_intensity as enum ('chill', 'party', 'wild');

create table public.card_packs (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{1,100}$'),
  name text not null check (char_length(name) between 1 and 80),
  description text,
  is_public boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.cards (
  id uuid primary key default gen_random_uuid(),
  slug text unique check (slug ~ '^[a-z0-9-]{1,100}$'),
  family public.card_family not null,
  primary_action public.card_action not null,
  title text not null check (char_length(btrim(title)) between 2 and 64),
  description text not null check (char_length(btrim(description)) between 1 and 260),
  intensity public.card_intensity not null default 'party',
  interaction_type text not null default 'simple' check (
    interaction_type in ('simple', 'nomination_reveal', 'persistent_rule', 'escalation', 'team_formation', 'duel', 'delayed_audio', 'liar_bluff')
  ),
  actions jsonb not null default '[]' check (jsonb_typeof(actions) = 'array'),
  modifiers jsonb not null default '[]' check (jsonb_typeof(modifiers) = 'array'),
  config jsonb not null default '{"version":1}' check (jsonb_typeof(config) = 'object' and config -> 'version' is not distinct from '1'::jsonb),
  min_players integer not null default 1 check (min_players between 1 and 100),
  max_players integer check (max_players between min_players and 100),
  expected_duration_seconds integer not null default 20 check (expected_duration_seconds between 5 and 120),
  physical boolean not null default false,
  is_active boolean not null default true,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.pack_cards (
  pack_id uuid not null references public.card_packs(id) on delete cascade,
  card_id uuid not null references public.cards(id) on delete cascade,
  weight integer not null default 1 check (weight between 1 and 1000),
  primary key (pack_id, card_id)
);
create index pack_cards_card_idx on public.pack_cards(card_id);

create table public.submission_sessions (
  id uuid primary key default gen_random_uuid(),
  public_code text not null unique check (public_code ~ '^[a-f0-9]{20}$'),
  host_secret_hash text not null check (host_secret_hash ~ '^[a-f0-9]{64}$'),
  is_open boolean not null default true,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null check (expires_at > created_at)
);
create index submission_sessions_expiry_idx on public.submission_sessions(expires_at);

create table public.card_submissions (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.submission_sessions(id) on delete cascade,
  request_id uuid not null,
  proposed_family public.card_family not null,
  proposed_action public.card_action not null check (proposed_action <> 'record'),
  proposed_title text not null check (char_length(btrim(proposed_title)) between 2 and 64),
  proposed_description text not null check (char_length(btrim(proposed_description)) between 1 and 260),
  proposed_config jsonb not null default '{}' check (proposed_config = '{}'::jsonb),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (session_id, request_id)
);
create index card_submissions_review_idx on public.card_submissions(session_id, created_at, id);

create table public.submission_rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  hits integer not null,
  primary key (bucket, window_start)
);
create index submission_rate_window_idx on public.submission_rate_limits(window_start);

alter table public.card_packs enable row level security;
alter table public.cards enable row level security;
alter table public.pack_cards enable row level security;
alter table public.card_submissions enable row level security;
alter table public.submission_sessions enable row level security;
alter table public.submission_rate_limits enable row level security;

revoke all on public.card_packs, public.cards, public.pack_cards, public.card_submissions, public.submission_sessions, public.submission_rate_limits from public, anon, authenticated;
grant select on public.card_packs, public.cards, public.pack_cards to anon, authenticated;
grant select, insert, update, delete on public.card_packs, public.cards, public.pack_cards, public.card_submissions, public.submission_sessions, public.submission_rate_limits to service_role;

create policy read_published_packs on public.card_packs for select to anon, authenticated using (is_public and is_active);
create policy read_published_cards on public.cards for select to anon, authenticated using (is_published and is_active);
create policy read_published_membership on public.pack_cards for select to anon, authenticated using (
  exists (select 1 from public.card_packs p where p.id = pack_id and p.is_public and p.is_active)
  and exists (select 1 from public.cards c where c.id = card_id and c.is_published and c.is_active)
);

create function public.cup_court_touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create trigger card_updated_at before update on public.cards for each row execute function public.cup_court_touch_updated_at();
create trigger pack_updated_at before update on public.card_packs for each row execute function public.cup_court_touch_updated_at();

create function public.cup_court_take_rate(p_bucket text, p_seconds integer, p_limit integer)
returns boolean language plpgsql set search_path = '' as $$
declare
  current_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_seconds) * p_seconds);
  hits_now integer;
begin
  insert into public.submission_rate_limits as limits (bucket, window_start, hits)
  values (p_bucket, current_window, 1)
  on conflict (bucket, window_start) do update set hits = limits.hits + 1
  where limits.hits < p_limit
  returning hits into hits_now;
  return hits_now is not null;
end;
$$;

create function public.cup_court_public_submission(p_row public.card_submissions)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', p_row.id, 'createdAt', p_row.created_at, 'status', p_row.status,
    'draft', jsonb_build_object('family', p_row.proposed_family, 'action', p_row.proposed_action,
      'title', p_row.proposed_title, 'description', p_row.proposed_description)
  );
$$;

create function public.cup_court_guest(
  p_operation text, p_client text, p_code text default null, p_host_hash text default null,
  p_submission uuid default null, p_status text default null, p_draft jsonb default null, p_request_id uuid default null
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  room public.submission_sessions%rowtype;
  item public.card_submissions%rowtype;
  output jsonb;
begin
  if p_operation is null or p_operation not in ('create', 'status', 'submit', 'list', 'review', 'close')
    or p_client is null or p_client !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('status', 400, 'body', jsonb_build_object('error', 'Invalid request.'));
  end if;

  -- Budgets include a per-operation global bound, so rotating identifiers cannot
  -- bypass all limits. Row locks keep room capacity and moderation consistent.
  if not public.cup_court_take_rate('global:' || p_operation, 60, 1500)
    or not public.cup_court_take_rate('client:' || p_operation || ':' || p_client, 60,
      case p_operation when 'create' then 6 when 'submit' then 15 else 90 end) then
    return jsonb_build_object('status', 429, 'body', jsonb_build_object('error', 'Too many requests. Try again in a minute.'));
  end if;

  if p_operation = 'create' then
    if not public.cup_court_take_rate('rooms:' || p_client, 3600, 18)
      or not public.cup_court_take_rate('rooms:global', 3600, 500) then
      return jsonb_build_object('status', 429, 'body', jsonb_build_object('error', 'Room limit reached. Try again later.'));
    end if;
    delete from public.submission_rate_limits where window_start < now() - interval '1 day';
    delete from public.submission_sessions where expires_at < now() - interval '7 days';
    insert into public.submission_sessions (public_code, host_secret_hash, expires_at)
      values (p_code, p_host_hash, now() + interval '8 hours')
      returning * into room;
    return jsonb_build_object('status', 201, 'body', jsonb_build_object('code', room.public_code, 'expiresAt', room.expires_at));
  end if;

  if p_operation = 'status' then
    return jsonb_build_object('status', 200, 'body', jsonb_build_object('open', exists (
      select 1 from public.submission_sessions where public_code = p_code and is_open and expires_at > now()
    )));
  end if;

  select * into room from public.submission_sessions where public_code = p_code for update;
  if p_operation = 'submit' then
    if room.id is null or not room.is_open or room.expires_at <= now() then
      return jsonb_build_object('status', 404, 'body', jsonb_build_object('error', 'This submission room is closed or expired.'));
    end if;
    if not public.cup_court_take_rate('room:' || room.id::text, 60, 45) then
      return jsonb_build_object('status', 429, 'body', jsonb_build_object('error', 'The room is receiving too many cards. Try again in a minute.'));
    end if;
    if exists (select 1 from public.card_submissions where session_id = room.id and request_id = p_request_id) then
      return jsonb_build_object('status', 200, 'body', jsonb_build_object('ok', true));
    end if;
    if (select count(*) from public.card_submissions where session_id = room.id) >= 120 then
      return jsonb_build_object('status', 409, 'body', jsonb_build_object('error', 'This room is full.'));
    end if;
    insert into public.card_submissions (
      session_id, request_id, proposed_family, proposed_action, proposed_title, proposed_description
    ) values (
      room.id, p_request_id, (p_draft ->> 'family')::public.card_family, (p_draft ->> 'action')::public.card_action,
      p_draft ->> 'title', p_draft ->> 'description'
    );
    return jsonb_build_object('status', 201, 'body', jsonb_build_object('ok', true));
  end if;

  if room.id is null or room.expires_at <= now() or p_host_hash is distinct from room.host_secret_hash then
    return jsonb_build_object('status', 403, 'body', jsonb_build_object('error', 'A valid host credential is required.'));
  end if;

  if p_operation = 'close' then
    update public.submission_sessions set is_open = false where id = room.id;
    return jsonb_build_object('status', 200, 'body', jsonb_build_object('ok', true));
  elsif p_operation = 'list' then
    select coalesce(jsonb_agg(public.cup_court_public_submission(s) order by s.created_at, s.id), '[]'::jsonb)
      into output from public.card_submissions s where s.session_id = room.id;
    return jsonb_build_object('status', 200, 'body', output);
  end if;

  update public.card_submissions set status = p_status, reviewed_at = coalesce(reviewed_at, now())
    where id = p_submission and session_id = room.id and (status = 'pending' or status = p_status)
    returning * into item;
  if item.id is null then
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error', 'That suggestion is missing or has already been reviewed.'));
  end if;
  return jsonb_build_object('status', 200, 'body', public.cup_court_public_submission(item));
end;
$$;

revoke all on function public.cup_court_touch_updated_at() from public, anon, authenticated;
revoke all on function public.cup_court_take_rate(text, integer, integer) from public, anon, authenticated;
revoke all on function public.cup_court_public_submission(public.card_submissions) from public, anon, authenticated;
revoke all on function public.cup_court_guest(text, text, text, text, uuid, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.cup_court_take_rate(text, integer, integer) to service_role;
grant execute on function public.cup_court_public_submission(public.card_submissions) to service_role;
grant execute on function public.cup_court_guest(text, text, text, text, uuid, text, jsonb, uuid) to service_role;

commit;
