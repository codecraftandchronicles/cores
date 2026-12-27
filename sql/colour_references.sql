-- =============================================================================
--  colour_references — saved COLOUR WHEEL references (colour + harmony)
-- =============================================================================
--  Same architecture as sql/paint_votes_rls_hardening.sql:
--    1. Table public.colour_references: public SELECT only. Direct
--       INSERT/UPDATE/DELETE are revoked from anon.
--    2. The insert runs in a SECURITY DEFINER function in the `private`
--       schema (not exposed by the REST API), which validates the payload.
--    3. A thin SECURITY INVOKER wrapper in `public` is what the client calls:
--       /rest/v1/rpc/save_colour_reference.
--
--  Without authentication anyone who opens the site can read and add
--  references. Nicknames are unique (case-insensitive) and cannot be
--  overwritten or deleted through the API; edit or delete rows in the
--  Supabase dashboard. MAX_ROWS caps the table to contain abuse.
--
--  Run in Supabase -> SQL Editor. Idempotent.
-- =============================================================================

-- 1. Table ---------------------------------------------------------------------
create table if not exists public.colour_references (
    id          uuid primary key default gen_random_uuid(),
    nickname    text not null check (char_length(nickname) between 1 and 60 and nickname = btrim(nickname)),
    hex         text not null check (hex ~ '^#[0-9A-F]{6}$'),
    harmony     text not null check (harmony in (
                    'complementary', 'split', 'analogous', 'triadic',
                    'square', 'rectangle', 'monochromatic')),
    paint_code  text check (paint_code is null or char_length(paint_code) between 1 and 64),
    created_at  timestamptz not null default now()
);

create unique index if not exists colour_references_nickname_key
    on public.colour_references (lower(nickname));

-- 2. Public read only --------------------------------------------------------
alter table public.colour_references enable row level security;

drop policy if exists "Allow public read" on public.colour_references;
create policy "Allow public read" on public.colour_references
    for select using (true);

revoke insert, update, delete on public.colour_references from anon, authenticated;
grant  select on public.colour_references to anon;

-- 3. Privileged insert in the PRIVATE schema (not exposed) --------------------
create schema if not exists private;
grant usage on schema private to anon;

create or replace function private.save_colour_reference(
    p_nickname   text,
    p_hex        text,
    p_harmony    text,
    p_paint_code text default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    max_rows   constant integer := 1000;
    v_nickname text := btrim(regexp_replace(coalesce(p_nickname, ''), '\s+', ' ', 'g'));
    v_hex      text := upper(btrim(coalesce(p_hex, '')));
    v_code     text := nullif(btrim(coalesce(p_paint_code, '')), '');
begin
    if char_length(v_nickname) = 0 or char_length(v_nickname) > 60 then
        raise exception 'invalid nickname' using errcode = '22023';
    end if;
    if v_hex !~ '^#[0-9A-F]{6}$' then
        raise exception 'invalid hex' using errcode = '22023';
    end if;
    if p_harmony is null or p_harmony not in (
        'complementary', 'split', 'analogous', 'triadic', 'square', 'rectangle', 'monochromatic') then
        raise exception 'invalid harmony' using errcode = '22023';
    end if;
    if v_code is not null and char_length(v_code) > 64 then
        raise exception 'invalid paint_code' using errcode = '22023';
    end if;
    if (select count(*) from public.colour_references) >= max_rows then
        raise exception 'too many references' using errcode = '54000';
    end if;

    -- A duplicate nickname raises unique_violation (23505) -> HTTP 409.
    insert into public.colour_references (nickname, hex, harmony, paint_code)
    values (v_nickname, v_hex, p_harmony, v_code);
end;
$$;

-- 4. SECURITY INVOKER wrapper in the exposed schema (what the client calls) ---
create or replace function public.save_colour_reference(
    p_nickname   text,
    p_hex        text,
    p_harmony    text,
    p_paint_code text default null
) returns void
language sql
security invoker
set search_path = ''
as $$
    select private.save_colour_reference(p_nickname, p_hex, p_harmony, p_paint_code);
$$;

-- 5. Execute permissions -----------------------------------------------------
revoke all on function private.save_colour_reference(text, text, text, text) from public;
revoke all on function public.save_colour_reference(text, text, text, text)  from public;
grant execute on function private.save_colour_reference(text, text, text, text) to anon;
grant execute on function public.save_colour_reference(text, text, text, text)  to anon;
