import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam } from "@/lib/clients";
import { NextResponse } from "next/server";
import { getGa4Connection } from "@/lib/ga4-connection";
import { getAccessToken } from "@/lib/google-oauth";
import { recordActivity } from "@/lib/activity-store";

// Test: link the user's saved GA4 property to our BigQuery project (daily
// export, US) through the GA4 Admin API. Google's own error text is passed
// back so we can see exactly what it requires.
const ADMIN = "https://analyticsadmin.googleapis.com/v1alpha";

type BigQueryLink = {
  name?: string;
  project?: string;
  dailyExportEnabled?: boolean;
  streamingExportEnabled?: boolean;
  datasetLocation?: string;
  createTime?: string;
};

// Admins only (a data source setting), like the Integrations page itself.
async function context(request: Request) {
  const user = await getAppUser();
  if (!user) return { error: NextResponse.json({ error: "Not authenticated." }, { status: 401 }) };
  const denied = forbidUnless(user, "admin");
  if (denied) return { error: denied };
  const conn = await getGa4Connection(user.id, clientParam(request)).catch(() => null);
  if (!conn?.property_id) return { error: NextResponse.json({ error: "Save a GA4 property first." }, { status: 400 }) };
  let token: string;
  try {
    token = await getAccessToken(conn.refresh_token);
  } catch {
    return { error: NextResponse.json({ error: "Google auth expired. Reconnect Google." }, { status: 401 }) };
  }
  return { token, propertyId: conn.property_id, user };
}

async function googleError(res: Response): Promise<string> {
  const text = await res.text();
  try {
    return JSON.parse(text).error?.message ?? text;
  } catch {
    return text;
  }
}

// Existing BigQuery links on the saved property.
export async function GET(request: Request) {
  const ctx = await context(request);
  if ("error" in ctx) return ctx.error;
  const res = await fetch(`${ADMIN}/properties/${ctx.propertyId}/bigQueryLinks`, {
    headers: { Authorization: `Bearer ${ctx.token}` },
  });
  if (!res.ok) return NextResponse.json({ error: await googleError(res), status: res.status }, { status: 502 });
  const d = await res.json();
  return NextResponse.json({
    propertyId: ctx.propertyId,
    project: process.env.BIGQUERY_PROJECT_ID ?? null,
    links: (d.bigqueryLinks ?? d.bigQueryLinks ?? []) as BigQueryLink[],
  });
}

// Create the link to BIGQUERY_PROJECT_ID.
export async function POST(request: Request) {
  const project = process.env.BIGQUERY_PROJECT_ID;
  if (!project) return NextResponse.json({ error: "BIGQUERY_PROJECT_ID is not set." }, { status: 500 });
  const ctx = await context(request);
  if ("error" in ctx) return ctx.error;
  const res = await fetch(`${ADMIN}/properties/${ctx.propertyId}/bigQueryLinks`, {
    method: "POST",
    headers: { Authorization: `Bearer ${ctx.token}`, "content-type": "application/json" },
    body: JSON.stringify({
      project: `projects/${project}`,
      dailyExportEnabled: true,
      streamingExportEnabled: false,
      datasetLocation: "US",
    }),
  });
  if (!res.ok) {
    const error = await googleError(res);
    console.error("BigQuery link failed:", res.status, error);
    return NextResponse.json({ error, status: res.status }, { status: 502 });
  }
  // The connection above was the client's own, so its slug is one the person can see.
  recordActivity(ctx.user, "sources.bigquery_link", { property: ctx.propertyId }, clientParam(request));
  return NextResponse.json({ link: (await res.json()) as BigQueryLink });
}
