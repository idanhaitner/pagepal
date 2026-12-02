create table if not exists tenants (
  id text primary key,
  config jsonb not null default '{}'::jsonb,
  expires_at timestamptz
);

create table if not exists chunks (
  id serial primary key,
  tenant_id text not null,
  url text not null,
  title text not null default '',
  content text not null,
  content_hash text not null,
  embedding vector(1024),
  unique (tenant_id, content_hash)
);

create table if not exists usage (
  tenant_id text not null,
  day date not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_usd numeric not null default 0,
  primary key (tenant_id, day)
);

create table if not exists rate_limits (
  tenant_id text not null,
  visitor_key text not null,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (tenant_id, visitor_key, window_start)
);

create table if not exists messages (
  id serial primary key,
  tenant_id text not null,
  created_at timestamptz not null default now(),
  question text not null,
  answer text not null,
  answered boolean not null default false,
  sources text[] not null default '{}'
);

create table if not exists handoffs (
  id serial primary key,
  tenant_id text not null,
  email text not null,
  question text not null,
  created_at timestamptz not null default now(),
  delete_after timestamptz not null default (now() + interval '30 days')
);

create table if not exists outbox (
  id serial primary key,
  channel text not null,
  tenant_id text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists provider_usage (
  provider text not null,
  month text not null, -- YYYY-MM (UTC)
  tokens bigint not null default 0,
  cost_usd numeric not null default 0,
  primary key (provider, month)
);
