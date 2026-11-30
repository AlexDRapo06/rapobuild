-- Phone notifications for admins (Web Push). Each row is one browser or
-- home-screen app that allowed notifications; an admin can have several.
create table if not exists public.push_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.admin_users (user_id) on delete cascade,
  endpoint        text not null unique,
  p256dh          text not null,
  auth            text not null,
  device          text,
  notify_signups  boolean not null default true,
  notify_waitlist boolean not null default true,
  notify_training boolean not null default true,
  notify_summary  boolean not null default true,
  created_at      timestamptz not null default now(),
  last_sent_at    timestamptz
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

-- The server's VAPID key pair, made on first use so no setup is needed.
create table if not exists public.push_keys (
  id          boolean primary key default true check (id),
  public_key  text not null,
  private_key text not null,
  created_at  timestamptz not null default now()
);

-- Server-only: RLS on, no grants, no policies.
alter table public.push_subscriptions enable row level security;
alter table public.push_keys enable row level security;
revoke all on public.push_subscriptions, public.push_keys from anon, authenticated;
