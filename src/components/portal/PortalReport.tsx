"use client";

// A portal link's Monthly reports tab: the months shared from the Reports page,
// each with its summary and live numbers (GET /api/reports?month=&share=, in
// the client's wording: PortalReportContext), printable like the Reports page.
import { useState } from "react";
import { Card } from "@/components/Card";
import {
  MonthPicker,
  PortalReportContext,
  PrintButton,
  PrintFooter,
  ReportBody,
  ReportError,
  ReportHeading,
  ReportLoading,
  useReportData,
} from "@/components/reports/ClientReport";
import { PrintedSummary, SummaryText } from "@/components/reports/ReportSummary";
import { api } from "@/lib/client-scope";
import { printTitle, type MonthlyReport } from "@/lib/client-report";
import { localToday } from "@/lib/dates";
import { usePrintTitle } from "@/lib/use-print-title";

type SharedReport = MonthlyReport & { summary: string | null };

// months: the shared months, newest first; thisMonth (YYYY-MM) marks the one
// still under way in the picker.
export function PortalReport({
  clientName,
  months,
  month,
  thisMonth,
  onMonth,
}: {
  clientName: string;
  months: string[];
  month: string;
  thisMonth: string;
  onMonth: (m: string) => void;
}) {
  // Shown only once a report has loaded (in the browser), in the footer of a print.
  const [today] = useState(localToday);
  const { data, error, retry } = useReportData<SharedReport>(api(`/api/reports?month=${month}`));
  usePrintTitle(data ? printTitle(clientName, data.periods) : null);

  let body: React.ReactNode;
  if (error) body = <ReportError error={error} onRetry={retry} />;
  else if (!data) body = <ReportLoading />;
  else {
    body = (
      <PortalReportContext.Provider value>
        <ReportBody report={data} isAdmin={false} canBuild={false} onRetry={retry} />
      </PortalReportContext.Provider>
    );
  }

  return (
    <main className="flex-1 px-4 py-6 sm:px-6 print:p-0">
      <div className="report-print mx-auto max-w-6xl space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          {data ? <ReportHeading name={clientName} periods={data.periods} printOnlyName /> : <div />}
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            {months.length > 1 && <MonthPicker months={months} month={month} thisMonth={thisMonth} onChange={onMonth} />}
            <PrintButton disabled={!data} />
          </div>
        </div>
        {data?.summary && (
          <>
            <div className="print:hidden">
              <Card title="Summary">
                <SummaryText text={data.summary} />
              </Card>
            </div>
            <PrintedSummary text={data.summary} />
          </>
        )}
        {body}
        {data && <PrintFooter today={today} />}
      </div>
    </main>
  );
}
