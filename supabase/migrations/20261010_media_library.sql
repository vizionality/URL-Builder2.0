-- Media Library: the image assets in a client's Google Ads accounts (synced,
-- read-only) and images the team uploads for other channels.
--
-- google_ads_images: one row per account and image asset (Google's asset
-- library: name, image URL, size, policy review). Refreshed by every Google Ads
-- sync; an image Google no longer lists is deleted.
-- google_ads_image_links: where each image is set up now: Performance Max asset
-- groups ('pmax') and Responsive Display ads ('display', which Google gives no
-- per-image results for). Replaced per source on every sync.
-- google_ads_image_daily: results per account, day, image, source, campaign and
-- field type. Sources: 'pmax' (asset groups), 'ads' (Demand Gen and App ads),
-- 'account' / 'campaign' / 'ad_group' (image assets on Search and Performance
-- Max brand logos; account-level rows have campaign_id ''). Filled like
-- google_ads_campaign_daily (90 days the first time, 30 days once a week, else
-- the last 3); the nightly cron deletes days older than 120.
-- google_ads_accounts gains the image sync state, kept apart from the campaign
-- and search-term sync so an account synced before this still gets 90 days.
--
-- media_assets: images uploaded on the Media Library page (LinkedIn, Meta, new
-- variants). The file and a small WebP thumbnail live in the private storage
-- bucket 'media-library' under <owner>/<client>/; the browser uploads them with
-- one-time signed upload URLs and shows them with signed URLs that expire after
-- an hour. utm_content links an upload to its GA4 sessions (tagged links).
--
-- RLS enabled with no policies on every table, and no storage policies:
-- server-only access via the service role. updated_at has no trigger: the app
-- sets it on every write that changes a row.

alter table public.google_ads_accounts add column if not exists images_backfilled_at timestamptz;
alter table public.google_ads_accounts add column if not exists images_deep_synced_at timestamptz;
alter table public.google_ads_accounts add column if not exists images_synced_at timestamptz;
alter table public.google_ads_accounts add column if not exists images_error text;

create table if not exists public.google_ads_images (
  owner_id uuid not null,
  customer_id text not null,
  asset_id text not null,
  name text,
  url text,
  width integer,
  height integer,
  file_size bigint,
  mime_type text,
  -- asset.source: ADVERTISER or AUTOMATICALLY_CREATED.
  source text,
  approval_status text,
  review_status text,
  first_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, customer_id, asset_id),
  foreign key (owner_id, customer_id) references public.google_ads_accounts (owner_id, customer_id) on delete cascade
);
alter table public.google_ads_images enable row level security;

create table if not exists public.google_ads_image_links (
  owner_id uuid not null,
  customer_id text not null,
  asset_id text not null,
  source text not null check (source in ('pmax', 'display')),
  campaign_id text not null,
  -- The asset group (pmax) or ad group (display).
  group_id text not null,
  -- The ad (display); '' for pmax.
  ad_id text not null default '',
  field_type text not null default '',
  campaign_name text,
  group_name text,
  status text,
  updated_at timestamptz not null default now(),
  primary key (owner_id, customer_id, asset_id, source, campaign_id, group_id, ad_id, field_type),
  foreign key (owner_id, customer_id) references public.google_ads_accounts (owner_id, customer_id) on delete cascade
);
alter table public.google_ads_image_links enable row level security;

create table if not exists public.google_ads_image_daily (
  owner_id uuid not null,
  customer_id text not null,
  date date not null,
  asset_id text not null,
  source text not null check (source in ('pmax', 'ads', 'account', 'campaign', 'ad_group')),
  campaign_id text not null default '',
  field_type text not null default '',
  campaign_name text,
  channel_type text,
  impressions bigint not null default 0,
  clicks bigint not null default 0,
  cost_micros bigint not null default 0,
  conversions numeric not null default 0,
  conversions_value numeric not null default 0,
  updated_at timestamptz not null default now(),
  primary key (owner_id, customer_id, date, asset_id, source, campaign_id, field_type),
  foreign key (owner_id, customer_id) references public.google_ads_accounts (owner_id, customer_id) on delete cascade
);
create index if not exists google_ads_image_daily_date on public.google_ads_image_daily (date);
alter table public.google_ads_image_daily enable row level security;

create table if not exists public.media_assets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  storage_path text not null unique check (char_length(storage_path) <= 300),
  thumb_path text check (char_length(thumb_path) <= 300),
  name text not null check (char_length(name) between 1 and 120),
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  file_size bigint not null check (file_size > 0 and file_size <= 10485760),
  width integer check (width > 0),
  height integer check (height > 0),
  channel text not null default 'other' check (channel in ('linkedin', 'meta', 'google', 'email', 'other')),
  campaign text check (char_length(campaign) <= 100),
  status text not null default 'draft' check (status in ('draft', 'in_review', 'approved')),
  utm_content text not null check (utm_content ~ '^[a-z0-9][a-z0-9_.-]{0,79}$'),
  uploaded_by text,
  uploaded_at timestamptz not null default now(),
  updated_by text,
  updated_at timestamptz not null default now(),
  unique (client_id, utm_content)
);
create index if not exists media_assets_client on public.media_assets (owner_id, client_id, uploaded_at desc);
alter table public.media_assets enable row level security;

-- Private bucket: 10 MB per file, images only (no SVG).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media-library', 'media-library', false, 10485760, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
