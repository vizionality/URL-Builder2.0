export type UtmOptions = {
  sources: string[];
  mediums: string[];
  campaigns: string[];
};

export type BulkRow = {
  id: string;
  baseUrl: string;
  source: string;
  medium: string;
  campaign: string;
  // UTM Content. Rows saved before the column existed have none: read it with
  // rowContent (lib/bulk-rows.ts), which takes it back from their link.
  content?: string;
  generatedUrl: string;
  // When the row's current link was made (ISO time), for Ask AI's "UTM links
  // built around then". Rows from before it was recorded have none.
  builtAt?: string;
  // Rows added to the Social posts project (lib/social-posts.ts): the day the
  // post went live (YYYY-MM-DD, optional) and the live post's link.
  postedAt?: string;
  postUrl?: string;
};

export type BulkProject = {
  id: string;
  name: string;
  rows: BulkRow[];
};

export type BulkProjectsState = {
  projects: BulkProject[];
  activeProjectId: string;
};
