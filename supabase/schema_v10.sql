-- Run in Supabase SQL Editor after schema.sql ... schema_v9.sql. Additive.
-- Counts each user's AI requests per day (UTC), so the server can stop one
-- account from running up the Anthropic bill. Run this BEFORE deploying the
-- code that uses it: without it, only the owner can use the AI features.

create table if not exists public.ai_usage (
  user_id uuid references auth.users(id) on delete cascade,
  day date not null default (now() at time zone 'utc')::date,
  calls int not null default 0,
  primary key (user_id, day)
);

-- Users may see their own count. There is no write policy on purpose: only the
-- function below changes it, so nobody can reset their own limit.
alter table public.ai_usage enable row level security;

drop policy if exists "read own ai_usage" on public.ai_usage;
create policy "read own ai_usage" on public.ai_usage
  for select using (auth.uid() = user_id);

-- Counts one request for the caller. True if it was within the limit; false,
-- and nothing counted, if the limit is already used up. The limit comes from
-- the server; someone calling this directly can only use up their own count.
create or replace function public.use_ai_call(daily_limit int)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or daily_limit is null or daily_limit < 1 then
    return false;
  end if;
  insert into public.ai_usage as u (user_id, calls)
  values (auth.uid(), 1)
  on conflict (user_id, day) do update set calls = u.calls + 1
    where u.calls < daily_limit;
  return found;
end;
$$;

revoke all on function public.use_ai_call(int) from public, anon;
grant execute on function public.use_ai_call(int) to authenticated;
