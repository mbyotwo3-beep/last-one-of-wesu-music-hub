import { useState } from "react";
import { Ban, Flag } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/hooks/use-auth";
import { submitReport, toggleBlock, getMyBlocks } from "@/lib/moderation.functions";
import { REPORT_REASONS, type ReportTargetType } from "@/lib/moderation-utils";

/** The signed-in user's blocks. Empty (never an error) when signed out
 *  or before the moderation tables are live. */
export function useMyBlocks() {
  const { user } = useAuth();
  const getMyBlocksFn = useServerFn(getMyBlocks);
  const query = useQuery({
    queryKey: ["my-blocks", user?.id],
    queryFn: () => getMyBlocksFn(),
    enabled: !!user?.id,
    staleTime: 60_000,
  });
  const blocks = (query.data?.blocks ?? []) as any[];
  const blockedArtistIds = new Set<string>(
    blocks.map((b) => b.blocked_artist_id).filter(Boolean),
  );
  return { blocks, blockedArtistIds, unavailable: !!query.data?.unavailable, isLoading: query.isLoading };
}

export function ReportDialog({
  open,
  onOpenChange,
  targetType,
  targetId,
  targetLabel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targetType: ReportTargetType;
  targetId: string;
  targetLabel?: string;
}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const submitReportFn = useServerFn(submitReport);
  const [reason, setReason] = useState<string>("");
  const [details, setDetails] = useState("");

  const mutation = useMutation({
    mutationFn: () =>
      submitReportFn({
        data: { target_type: targetType, target_id: targetId, reason, details: details || undefined },
      }),
    onSuccess: (result: any) => {
      if (result?.unavailable) {
        toast.error(result.message);
        return;
      }
      toast.success(
        result?.alreadyReported
          ? "You have already reported this — our team is reviewing it."
          : "Report sent. Our team will review it within 24 hours.",
      );
      setReason("");
      setDetails("");
      onOpenChange(false);
    },
    onError: (e: any) => toast.error(e?.message ?? "Could not send the report"),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Report {targetLabel ? `“${targetLabel}”` : "this content"}</DialogTitle>
          <DialogDescription>
            Tell us what is wrong. Reports are reviewed by the Wesu+ team and the
            person you report is not told who reported them.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1" role="radiogroup" aria-label="Reason">
          {REPORT_REASONS.map((r) => (
            <label
              key={r.id}
              className="flex cursor-pointer items-center gap-3 rounded-lg border border-border px-3 py-2.5 text-sm hover:bg-accent"
            >
              <input
                type="radio"
                name="report-reason"
                value={r.id}
                checked={reason === r.id}
                onChange={() => setReason(r.id)}
                className="accent-primary"
              />
              {r.label}
            </label>
          ))}
        </div>

        <textarea
          value={details}
          onChange={(e) => setDetails(e.target.value.slice(0, 1000))}
          placeholder="Anything else we should know? (optional)"
          rows={3}
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
        />

        <DialogFooter className="gap-2 sm:gap-2">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="rounded-lg border border-border px-4 py-2 text-sm"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!reason || mutation.isPending}
            onClick={() => {
              if (!user) {
                onOpenChange(false);
                navigate({ to: "/auth" });
                return;
              }
              mutation.mutate();
            }}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >
            {mutation.isPending ? "Sending…" : "Send report"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Report + Block actions for an artist profile. */
export function ArtistSafetyActions({ artistId, artistName }: { artistId: string; artistName?: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toggleBlockFn = useServerFn(toggleBlock);
  const { blockedArtistIds } = useMyBlocks();
  const [reportOpen, setReportOpen] = useState(false);
  const isBlocked = blockedArtistIds.has(artistId);

  const blockMutation = useMutation({
    mutationFn: () => toggleBlockFn({ data: { artist_id: artistId } }),
    onSuccess: (result: any) => {
      if (result?.unavailable) {
        toast.error(result.message);
        return;
      }
      qc.invalidateQueries({ queryKey: ["my-blocks"] });
      toast.success(
        result?.blocked
          ? `${artistName ?? "This artist"} blocked — their music is hidden from you.`
          : `${artistName ?? "This artist"} unblocked.`,
      );
    },
    onError: (e: any) => toast.error(e?.message ?? "Could not update the block"),
  });

  const requireAuth = (fn: () => void) => () => {
    if (!user) {
      navigate({ to: "/auth" });
      return;
    }
    fn();
  };

  return (
    <>
      <button
        type="button"
        onClick={requireAuth(() => setReportOpen(true))}
        className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <Flag className="size-4" /> Report
      </button>
      <button
        type="button"
        disabled={blockMutation.isPending}
        onClick={requireAuth(() => blockMutation.mutate())}
        className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-muted-foreground hover:text-foreground disabled:opacity-50"
      >
        <Ban className="size-4" /> {isBlocked ? "Unblock" : "Block"}
      </button>
      <ReportDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        targetType="artist"
        targetId={artistId}
        targetLabel={artistName}
      />
    </>
  );
}
