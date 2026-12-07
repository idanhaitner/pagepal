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

-- Round 1 features: gap fixer, owner answers, owner links, per-page suggestions.
create table if not exists gaps (
  id serial primary key,
  tenant_id text not null,
  label text not null,                 -- most frequent wording
  wordings jsonb not null default '[]'::jsonb,  -- up to 5 distinct sample wordings
  count int not null default 0,
  label_embedding vector(1024),
  status text not null default 'open' check (status in ('open','answered','dismissed')),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  closed_at timestamptz
);
create index if not exists gaps_tenant_status on gaps(tenant_id, status);

create table if not exists owner_answers (
  id serial primary key,
  tenant_id text not null,
  gap_id int,
  question text not null,
  answer text not null,
  embedding vector(1024),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists owner_links (
  token_hash text primary key,          -- sha256 hex of the token; the token itself is never stored
  tenant_id text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table if not exists owner_sessions (
  session_hash text primary key,         -- sha256 hex of the session id; the id itself is never stored
  tenant_id text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table if not exists page_suggestions (
  tenant_id text not null,
  url text not null,
  content_hash text not null,           -- sha256 of the page text the questions were made from
  questions jsonb not null default '[]'::jsonb,
  primary key (tenant_id, url)
);

alter table messages add column if not exists conversation_id text;  -- widget-generated id, groups one visitor's questions
alter table messages add column if not exists page_path text;         -- path only (no query/hash) the question was asked on
alter table messages add column if not exists reply_lang text;        -- language code of the question (see visitorLang)
alter table messages add column if not exists topic_id int;
create index if not exists messages_tenant_created_idx on messages (tenant_id, created_at);
alter table messages add column if not exists gap_id int;   -- set once a not_sure message is grouped
alter table messages add column if not exists refused boolean not null default false;  -- attack or off-topic: kept for security counts, never an owner gap

create table if not exists topics (
  id serial primary key,
  tenant_id text not null,
  label text not null,
  wordings jsonb not null default '[]',
  label_embedding vector(1024),
  created_at timestamptz not null default now(),
  last_seen timestamptz
);
create index if not exists topics_tenant_idx on topics (tenant_id);
create index if not exists messages_topic_idx on messages (topic_id);

-- Claude-vision ingest cache: one row per image/PDF bytes hash. Empty text = the model replied NONE.
create table if not exists image_cache (
  tenant_id text not null,
  sha256 text not null,
  text text not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, sha256)
);

-- Site-design matching: a prospect's square logo icon, read once at crawl time (raster only, at most 100 KB, base64).
create table if not exists brand_logos (
  tenant_id text primary key,
  mime text not null,
  data text not null,
  created_at timestamptz not null default now()
);
