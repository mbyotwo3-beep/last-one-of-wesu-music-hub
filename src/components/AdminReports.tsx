import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { listReports, resolveReport } from "@/lib/moderation.functions";
import { REPORT_REASONS } from "@/lib/moderation-utils";

const reasonLabel = (id: string) => REPORT_REASONS.find((r) => r.id === id)?.label ?? id;

/** Staff moderation queue: user reports with dismiss / remove / ban. */
export function AdminReports() {
  const qc = useQueryClient();
  const listReportsFn = useServerFn(listReports);
  const resolveReportFn = useServerFn(resolveReport);
  const [status, setStatus] = useState("open");

  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-reports", status],
    queryFn: () => listReportsFn({ data: { status } }),
  });
  const reports = (data?.reports ?? []) as any[];

  const resolve = useMutation({
    mutationFn: (input: { id: string; action: "dismiss" | "remove" | "ban" }) =>
      resolveReportFn({ data: input }),
    onSuccess: (result: any, input) => {
      if (result?.unavailable) {
        toast.error(result.message);
        return;
      }
      qc.invalidateQueries({ queryKey: ["admin-reports"] });
      toast.success(
        input.action === "dismiss"
          ? "Report dismissed"
          : input.action === "remove"
            ? "Content removed and report closed"
            : "Account banned and report closed",
      );
    },
    onError: (e: any) => toast.error(e?.message ?? "Could not resolve the report"),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">Reports</h2>
        <span className="text-sm text-muted-foreground">
          User reports of objectionable content. Review within 24 hours.
        </span>
        <div className="ml-auto flex gap-1">
          {["open", "actioned", "dismissed", "all"].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatus(s)}
              className={`rounded-lg border px-3 py-1.5 text-sm capitalize ${
                status === s ? "border-primary text-primary" : "border-border text-muted-foreground"
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {data?.unavailable && (
        <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">
          The moderation tables are not in the live database yet. Apply migration{" "}
          <code>20261214120000_report_block_moderation.sql</code> in the Supabase SQL editor,
          then this queue will populate.
        </p>
      )}
      {isLoading && <p className="text-sm text-muted-foreground">Loading reports…</p>}
      {error && <p className="text-sm text-destructive">Could not load reports. Please retry.</p>}
      {!isLoading && !data?.unavailable && reports.length === 0 && (
        <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">
          No {status === "all" ? "" : status} reports.
        </p>
      )}

      <div className="space-y-2">
        {reports.map((r) => (
          <div key={r.id} className="rounded-lg border border-border bg-card p-4">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-medium">{r.target_label ?? r.target_id}</span>
              <span className="text-xs uppercase tracking-wide text-muted-foreground">
                {r.target_type}
              </span>
              <span className="rounded-full border border-border px-2 py-0.5 text-xs">
                {reasonLabel(r.reason)}
              </span>
              <span className="text-xs text-muted-foreground">
                {new Date(r.created_at).toLocaleString()} · {r.status}
              </span>
            </div>
            {r.details && <p className="mt-2 text-sm text-muted-foreground">{r.details}</p>}
            {r.resolution_note && (
              <p className="mt-1 text-xs text-muted-foreground">Note: {r.resolution_note}</p>
            )}
            {r.status === "open" && (
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={resolve.isPending}
                  onClick={() => resolve.mutate({ id: r.id, action: "dismiss" })}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm disabled:opacity-50"
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  disabled={resolve.isPending}
                  onClick={() => {
                    if (window.confirm(`Remove this ${r.target_type} from Wesu+?`))
                      resolve.mutate({ id: r.id, action: "remove" });
                  }}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm disabled:opacity-50"
                >
                  Remove content
                </button>
                <button
                  type="button"
                  disabled={resolve.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Ban the account behind this content? Their artist profile is suspended and they can no longer sign in.",
                      )
                    )
                      resolve.mutate({ id: r.id, action: "ban" });
                  }}
                  className="rounded-lg bg-destructive px-3 py-1.5 text-sm font-medium text-destructive-foreground disabled:opacity-50"
                >
                  Ban account
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
