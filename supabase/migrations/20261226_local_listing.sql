-- "Your place on Google Maps": the client's own Google listing, picked once on
-- the SEO tab (place ID, name, address, categories, rating, reviews, location),
-- kept in search_snapshots as kind 'local_listing'. Until this runs, picking a
-- listing says to run it.
alter table public.search_snapshots drop constraint if exists search_snapshots_kind_check;
alter table public.search_snapshots
  add constraint search_snapshots_kind_check check (kind in ('seo_competitors', 'local_rankings', 'local_listing'));
