import { createFileRoute, Link } from "@tanstack/react-router";
import { NOINDEX_META } from "@/lib/seo";
import { routeErrorComponent } from "@/components/RouteError";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Building2, Users, DollarSign, Wallet, Camera, Inbox } from "lucide-react";
import { RoleGate } from "@/components/RoleGate";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "sonner";
import {
  getMyLabel,
  listLabelRoster,
  listLabelRevenue,
  inviteArtistToLabel,
  setArtistRoyalty,
  removeArtistFromLabel,
  requestLabelPayout,
  getLabelPayoutBalance,
  listLabelPayouts,
  updateLabel,
  listLabelReleaseRequests,
  respondToLabelReleaseRequest,
} from "@/lib/labels.functions";
import { supabase } from "@/integrations/supabase/client";
import { uploadFileToBucket } from "@/lib/storage";
import { getMyLabelAnalytics } from "@/lib/analytics.functions";
import { AnalyticsSection } from "@/components/AnalyticsSection";
import { getWithdrawalConfig } from "@/lib/pricing.functions";
import { friendlyError } from "@/lib/friendly-error";

export const Route = createFileRoute("/label-dashboard")({
  head: () => ({ meta: [NOINDEX_META, { title: "Label Dashboard — Wesu+" }] }),
  component: () => (
    // "label", not "user": any signed-in user was loading this and landing
    // on the empty "no label" state instead of a clear "not a label" message.
    <RoleGate require="label">
      <Page />
    </RoleGate>
  ),
  errorComponent: routeErrorComponent(),
  notFoundComponent: () => <div className="p-12 text-center">Not found</div>,
});

type Tab = "overview" | "roster" | "requests" | "revenue" | "payouts" | "settings";

function Page() {
  const { user } = useAuth();
  const getLabel = useServerFn(getMyLabel);
  const {
    data: label,
    isLoading,
    error,
  } = useQuery({
    queryKey: ["my-label"],
    queryFn: () => getLabel(),
    retry: 1,
    enabled: !!user,
  });
  const [tab, setTab] = useState<Tab>("overview");

  if (error) {
    return (
      <div className="max-w-xl mx-auto px-6 py-16 text-center">
        <p className="text-destructive mb-4">Failed to load label data</p>
        <p className="text-sm text-muted-foreground">
          {/* Was the raw error message, which leaked server internals. */}
          {friendlyError(error, "We couldn't load your label. Try again in a moment.")}
        </p>
      </div>
    );
  }
  if (isLoading)
    return <div className="p-12 text-center text-muted-foreground">Loading label data…</div>;
  if (!label) {
    return (
      <div className="max-w-xl mx-auto px-6 py-16 text-center">
        <Building2 className="size-12 mx-auto text-muted-foreground mb-4" />
        <h1 className="text-2xl font-bold mb-2">You don't run a label yet</h1>
        <Link
          to="/apply-label"
          className="inline-block mt-2 px-5 py-2.5 rounded-full bg-primary text-primary-foreground font-semibold cursor-pointer hover:scale-105 transition-transform"
        >
          Apply for a label
        </Link>
      </div>
    );
  }
  if ((label as any).status !== "approved") {
    return (
      <div className="max-w-xl mx-auto px-6 py-16 text-center">
        <Building2 className="size-12 mx-auto text-muted-foreground mb-4" />
        <h1 className="text-2xl font-bold mb-2">{(label as any).name}</h1>
        <p className="text-muted-foreground">
          Your label is{" "}
          <span className="font-semibold text-foreground">{(label as any).status}</span>. We'll
          notify you once an admin reviews it.
        </p>
      </div>
    );
  }

  const tabs: { id: Tab; label: string; icon: any }[] = [
    { id: "overview", label: "Overview", icon: Building2 },
    { id: "roster", label: "Roster", icon: Users },
    { id: "requests", label: "Requests", icon: Inbox },
    { id: "revenue", label: "Revenue", icon: DollarSign },
    { id: "payouts", label: "Payouts", icon: Wallet },
    { id: "settings", label: "Settings", icon: Building2 },
  ];

  return (
    <div className="max-w-6xl mx-auto px-6 py-12">
      <div className="flex items-center gap-4 mb-6">
        <div className="size-16 rounded-xl bg-secondary overflow-hidden">
          {(label as any).logo_url && (
            <img src={(label as any).logo_url} alt="" className="w-full h-full object-cover" />
          )}
        </div>
        <div>
          <h1 className="text-3xl font-bold">{(label as any).name}</h1>
          <p className="text-sm text-muted-foreground">
            Commission {(label as any).commission_pct}% of artists' net revenue
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 mb-8 border-b border-border pb-3">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium cursor-pointer transition-colors ${tab === t.id ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-foreground hover:bg-accent"}`}
          >
            <t.icon className="size-4" /> {t.label}
          </button>
        ))}
      </div>
      {tab === "overview" && <Overview labelId={(label as any).id} />}
      {tab === "roster" && <Roster labelId={(label as any).id} />}
      {tab === "requests" && <ReleaseRequests labelId={(label as any).id} />}
      {tab === "revenue" && <Revenue labelId={(label as any).id} />}
      {tab === "payouts" && <Payouts labelId={(label as any).id} />}
      {tab === "settings" && <Settings label={label as any} />}
    </div>
  );
}

function Overview({ labelId }: { labelId: string }) {
  const rosterFn = useServerFn(listLabelRoster);
  const revFn = useServerFn(listLabelRevenue);
  const analyticsFn = useServerFn(getMyLabelAnalytics);
  const { data: roster } = useQuery({
    queryKey: ["roster", labelId],
    queryFn: () => rosterFn({ data: { label_id: labelId } }),
    retry: false,
  });
  const { data: rev } = useQuery({
    queryKey: ["label-rev", labelId],
    queryFn: () => revFn({ data: { label_id: labelId } }),
    retry: false,
  });
  const { data: analytics } = useQuery({
    queryKey: ["label-analytics", labelId],
    queryFn: () => analyticsFn(),
    staleTime: 60_000,
  });
  return (
    <div className="space-y-8">
      <div className="grid sm:grid-cols-3 gap-4">
        <div className="bg-card border border-border rounded-2xl p-6">
          <p className="text-2xl font-bold">{roster?.length ?? 0}</p>
          <p className="text-xs text-muted-foreground mt-1">Active artists</p>
        </div>
        <div className="bg-card border border-border rounded-2xl p-6">
          <p className="text-2xl font-bold">ZMW {Number(rev?.total ?? 0).toFixed(2)}</p>
          <p className="text-xs text-muted-foreground mt-1">Lifetime revenue</p>
        </div>
        <div className="bg-card border border-border rounded-2xl p-6">
          <p className="text-2xl font-bold">{rev?.splits.length ?? 0}</p>
          <p className="text-xs text-muted-foreground mt-1">Recent splits</p>
        </div>
      </div>
      <AnalyticsSection data={analytics} scope="label" title="Roster audience analytics" />
    </div>
  );
}

/**
 * Releases artists asked to put under this label (searched by name, no
 * email). Accepting attaches songs.label_id — money only routes after
 * this explicit consent.
 */
function ReleaseRequests({ labelId }: { labelId: string }) {
  const qc = useQueryClient();
  const listFn = useServerFn(listLabelReleaseRequests);
  const respondFn = useServerFn(respondToLabelReleaseRequest);
  const { data, isLoading } = useQuery({
    queryKey: ["label-release-requests", labelId],
    queryFn: () => listFn({ data: { label_id: labelId } }),
    retry: false,
  });
  const m = useMutation({
    mutationFn: respondFn,
    onSuccess: (_res, vars: any) => {
      qc.invalidateQueries({ queryKey: ["label-release-requests", labelId] });
      toast.success(vars?.data?.accept ? "Release attached to your label" : "Request declined");
    },
    onError: (error) => {
      toast.error(`Failed: ${(error as Error).message}`);
    },
  });

  if (isLoading) return <div className="p-6 text-muted-foreground">Loading requests…</div>;
  const rows: any[] = (data as any[]) ?? [];
  return (
    <div className="bg-card border border-border rounded-2xl p-6">
      <h3 className="font-semibold mb-1">Release requests</h3>
      <p className="text-sm text-muted-foreground mb-4">
        Artists who want this label on their song or album. Accepting attaches the label — revenue
        splits route to you from that point on.
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No pending requests.</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-4 py-3"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium truncate">
                  {r.release_title}{" "}
                  <span className="text-muted-foreground font-normal">
                    ({r.album_id ? "album" : "song"})
                  </span>
                </p>
                <p className="text-xs text-muted-foreground">by {r.artist_name}</p>
              </div>
              <div className="flex gap-2 shrink-0">
                <button
                  onClick={() => m.mutate({ data: { invitation_id: r.id, accept: true } })}
                  disabled={m.isPending}
                  className="text-xs px-3 py-1.5 rounded-full bg-primary text-primary-foreground font-semibold disabled:opacity-50"
                >
                  Accept
                </button>
                <button
                  onClick={() => m.mutate({ data: { invitation_id: r.id, accept: false } })}
                  disabled={m.isPending}
                  className="text-xs px-3 py-1.5 rounded-full bg-secondary border border-border disabled:opacity-50"
                >
                  Decline
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Roster({ labelId }: { labelId: string }) {
  const qc = useQueryClient();
  const listFn = useServerFn(listLabelRoster);
  const inviteFn = useServerFn(inviteArtistToLabel);
  const royaltyFn = useServerFn(setArtistRoyalty);
  const removeFn = useServerFn(removeArtistFromLabel);
  const { data } = useQuery({
    queryKey: ["roster", labelId],
    queryFn: () => listFn({ data: { label_id: labelId } }),
    retry: false,
  });
  const inviteM = useMutation({
    mutationFn: inviteFn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["roster", labelId] });
      toast.success("🎤 Artist invited successfully!");
    },
    onError: (error) => {
      toast.error(`Failed to invite artist: ${error.message}`);
    },
  });
  const royaltyM = useMutation({
    mutationFn: royaltyFn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["roster", labelId] });
      toast.success("💰 Royalty percentage updated!");
    },
    onError: (error) => {
      // Refetch to roll the input back to the server value.
      qc.invalidateQueries({ queryKey: ["roster", labelId] });
      toast.error(`Failed to update royalty: ${error.message}`);
    },
  });
  const removeM = useMutation({
    mutationFn: removeFn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["roster", labelId] });
      toast.success("👋 Artist removed from label roster.");
    },
    onError: (error) => {
      toast.error(`Failed to remove artist: ${error.message}`);
    },
  });

  const [search, setSearch] = useState("");
  const [results, setResults] = useState<any[]>([]);
  async function find() {
    if (!search.trim()) {
      toast.error("Type an artist name to search");
      return;
    }
    try {
      const { data, error } = await supabase
        .from("artists")
        .select("id, name")
        .ilike("name", `%${search.trim()}%`)
        .eq("status", "approved")
        .limit(8);
      if (error) throw error;
      setResults(data ?? []);
      if ((data ?? []).length === 0) toast.info("No approved artists found");
    } catch (err) {
      toast.error(`Artist search failed: ${(err as Error).message}`);
    }
  }

  return (
    <div className="space-y-6">
      <div className="bg-card border border-border rounded-2xl p-6">
        <h3 className="font-semibold mb-3">Invite an artist</h3>
        <div className="flex gap-2">
          <input
            className="flex-1 px-3 py-2 rounded-lg bg-secondary border border-border"
            placeholder="Search by name"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void find();
              }
            }}
          />
          <button
            onClick={find}
            className="px-4 py-2 rounded-full bg-secondary border border-border text-sm cursor-pointer hover:bg-accent transition-colors"
          >
            Search
          </button>
        </div>
        {results.length > 0 && (
          <ul className="mt-3 space-y-2">
            {results.map((a) => (
              <li key={a.id} className="flex justify-between items-center text-sm">
                <span>{a.name}</span>
                <button
                  onClick={() => inviteM.mutate({ data: { label_id: labelId, artist_id: a.id } })}
                  className="text-xs px-3 py-1 rounded-full bg-primary text-primary-foreground cursor-pointer hover:scale-105 transition-transform"
                >
                  Invite
                </button>
              </li>
            ))}
          </ul>
        )}
        {inviteM.error && (
          <p className="text-sm text-destructive mt-2">{(inviteM.error as Error).message}</p>
        )}
      </div>

      <div className="bg-card border border-border rounded-2xl overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-secondary text-muted-foreground">
            <tr>
              <th className="text-left p-3">Artist</th>
              <th className="text-left p-3">Status</th>
              <th className="text-left p-3">Royalty %</th>
              <th className="text-left p-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {(data ?? []).map((r: any) => (
              <tr key={r.id} className="border-t border-border">
                <td className="p-3">{r.artists?.name}</td>
                <td className="p-3 text-xs">{r.status}</td>
                <td className="p-3">
                  <input
                    key={`${r.id}-${r.royalty_pct}`}
                    type="number"
                    defaultValue={r.royalty_pct}
                    min={0}
                    max={100}
                    onBlur={(e) => {
                      const v = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                      if (v !== r.royalty_pct)
                        royaltyM.mutate({ data: { id: r.id, royalty_pct: v } });
                      else e.target.value = String(r.royalty_pct);
                    }}
                    className="w-20 px-2 py-1 rounded bg-secondary border border-border"
                  />
                </td>
                <td className="p-3">
                  <button
                    onClick={() => removeM.mutate({ data: { id: r.id } })}
                    className="text-xs text-destructive cursor-pointer hover:underline"
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
            {(data ?? []).length === 0 && (
              <tr>
                <td colSpan={4} className="p-6 text-center text-muted-foreground">
                  No artists yet — invite one above.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Revenue({ labelId }: { labelId: string }) {
  const fn = useServerFn(listLabelRevenue);
  const { data } = useQuery({
    queryKey: ["label-rev", labelId],
    queryFn: () => fn({ data: { label_id: labelId } }),
    retry: false,
  });
  if (!data) return <div className="text-muted-foreground">Loading…</div>;
  return (
    <div>
      <div className="bg-card border border-border rounded-2xl p-6 mb-4">
        <p className="text-sm text-muted-foreground">Lifetime revenue</p>
        <p className="text-3xl font-bold mt-1">ZMW {Number(data.total).toFixed(2)}</p>
      </div>
      <div className="bg-card border border-border rounded-2xl overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-secondary text-muted-foreground">
            <tr>
              <th className="text-left p-3">When</th>
              <th className="text-left p-3">Role</th>
              <th className="text-left p-3">Amount</th>
            </tr>
          </thead>
          <tbody>
            {data.splits.map((s: any) => (
              <tr key={s.created_at + s.amount} className="border-t border-border">
                <td className="p-3 text-xs text-muted-foreground">
                  {new Date(s.created_at).toLocaleString()}
                </td>
                <td className="p-3">{s.payee_role}</td>
                <td className="p-3">ZMW {Number(s.amount).toFixed(2)}</td>
              </tr>
            ))}
            {data.splits.length === 0 && (
              <tr>
                <td colSpan={3} className="p-6 text-center text-muted-foreground">
                  No revenue yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Payouts({ labelId }: { labelId: string }) {
  const qc = useQueryClient();
  const fn = useServerFn(requestLabelPayout);
  const withdrawalFn = useServerFn(getWithdrawalConfig);
  const balanceFn = useServerFn(getLabelPayoutBalance);
  const listPayoutsFn = useServerFn(listLabelPayouts);

  const { data: balanceData } = useQuery({
    queryKey: ["label-payout-balance", labelId],
    queryFn: () => balanceFn({ data: { label_id: labelId } }),
    retry: false,
  });
  const { data: payouts } = useQuery({
    queryKey: ["label-payouts", labelId],
    queryFn: () => listPayoutsFn({ data: { label_id: labelId } }),
    retry: false,
  });
  const { data: withdrawalConfig } = useQuery({
    queryKey: ["withdrawal-config"],
    queryFn: () => withdrawalFn(),
    retry: false,
  });
  const m = useMutation({
    mutationFn: fn,
    onSuccess: () => {
      toast.success("💵 Payout request submitted successfully!");
      qc.invalidateQueries({ queryKey: ["label-payout-balance", labelId] });
      qc.invalidateQueries({ queryKey: ["label-payouts", labelId] });
    },
    onError: (error) => {
      toast.error(`Payout request failed: ${error.message}`);
    },
  });
  const availableBalance = Number(balanceData?.available ?? 0);
  const minWithdrawal = withdrawalConfig?.min_amount ?? 500;
  const eligible = availableBalance > minWithdrawal;
  const [form, setForm] = useState({
    amount: minWithdrawal,
    method_code: "MTN_MOMO",
    destination: "",
  });

  return (
    <div className="space-y-6">
      <div className={`space-y-6 ${!eligible ? "opacity-60" : ""}`}>
        <div className="bg-card border border-border rounded-2xl p-6">
          <p className="text-sm text-muted-foreground">Available earnings</p>
          <p className="text-3xl font-bold mt-1">ZMW {availableBalance.toFixed(2)}</p>
          <div className={`mt-2 text-xs ${eligible ? "text-primary" : "text-amber-500"}`}>
            {eligible
              ? `✓ You can withdraw (Minimum: K${minWithdrawal})`
              : `⚠️ You can only apply for withdrawal when your available money is over K${minWithdrawal} (Current: K${availableBalance.toFixed(2)})`}
          </div>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (form.amount < minWithdrawal) {
              toast.error(`Minimum withdrawal amount is K${minWithdrawal}`);
              return;
            }
            m.mutate({ data: { label_id: labelId, ...form } });
          }}
          className="bg-card border border-border rounded-2xl p-6 space-y-3 max-w-md"
        >
          <h3 className="font-semibold">Request label payout</h3>
          <label className="block text-xs text-muted-foreground">
            Withdrawal amount (Minimum K{minWithdrawal})
            <input
              required
              type="number"
              min={minWithdrawal}
              step="0.01"
              placeholder="Amount"
              className="mt-1 w-full px-3 py-2 rounded-lg bg-secondary border border-border"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })}
            />
          </label>
          <select
            className="w-full px-3 py-2 rounded-lg bg-secondary border border-border"
            value={form.method_code}
            onChange={(e) => setForm({ ...form, method_code: e.target.value })}
          >
            <option value="MTN_MOMO">MTN Mobile Money</option>
            <option value="AIRTEL_MONEY">Airtel Money</option>
            <option value="ZAMTEL_KWACHA">Zamtel Kwacha</option>
            <option value="BANK">Bank transfer</option>
          </select>
          <input
            required
            placeholder="Destination (phone or account number)"
            className="w-full px-3 py-2 rounded-lg bg-secondary border border-border"
            value={form.destination}
            onChange={(e) => setForm({ ...form, destination: e.target.value })}
          />
          {m.error && <p className="text-sm text-destructive">{(m.error as Error).message}</p>}
          {m.isSuccess && <p className="text-sm text-primary">Submitted — pending review.</p>}
          <button
            disabled={!eligible || m.isPending}
            className="w-full px-4 py-2 rounded-full bg-primary text-primary-foreground text-sm font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            {m.isPending ? "Submitting..." : "Request Payout"}
          </button>
        </form>
      </div>

      {/* Payout History */}
      <div className="bg-card border border-border rounded-2xl p-6">
        <h3 className="font-semibold mb-4">Payout History</h3>
        {(payouts ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No payout requests yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-secondary/50 text-muted-foreground text-xs uppercase">
                <tr>
                  <th className="text-left p-3">Requested</th>
                  <th className="text-left p-3">Amount</th>
                  <th className="text-left p-3">Method</th>
                  <th className="text-left p-3">Destination</th>
                  <th className="text-left p-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(payouts ?? []).map((p: any) => (
                  <tr key={p.id}>
                    <td className="p-3 text-xs text-muted-foreground">
                      {new Date(p.requested_at).toLocaleDateString()}
                    </td>
                    <td className="p-3 font-semibold text-foreground">
                      ZMW {Number(p.amount).toFixed(2)}
                    </td>
                    <td className="p-3 text-xs">{p.method_code}</td>
                    <td className="p-3 text-xs font-mono">{p.destination}</td>
                    <td className="p-3">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-medium capitalize ${
                          ["approved", "paid", "completed"].includes(p.status)
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                            : p.status === "rejected"
                              ? "bg-destructive/15 text-destructive"
                              : "bg-yellow-500/15 text-yellow-600 dark:text-yellow-400"
                        }`}
                      >
                        {p.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function Settings({ label }: { label: any }) {
  const qc = useQueryClient();
  const fn = useServerFn(updateLabel);
  const m = useMutation({
    mutationFn: async (data: any) => {
      let logoUrl = data.logo_url;

      // Upload logo file if provided
      if (data.logo_file) {
        logoUrl = await uploadFileToBucket("label-images", label.id, data.logo_file);
      }

      return fn({
        data: {
          id: label.id,
          name: data.name,
          bio: data.bio,
          contact_email: data.contact_email,
          logo_url: logoUrl,
        },
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-label"] });
      toast.success("🏷️ Label settings updated successfully!");
    },
    onError: (error) => {
      toast.error(`Failed to update settings: ${error.message}`);
    },
  });
  const [form, setForm] = useState({
    name: label.name,
    bio: label.bio ?? "",
    contact_email: label.contact_email ?? "",
    logo_url: label.logo_url ?? "",
    logo_file: null as File | null,
  });
  const [logoPreview, setLogoPreview] = useState<string | null>(label.logo_url ?? null);

  const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      toast.error("Please select an image file");
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      toast.error("Image must be less than 5MB");
      return;
    }

    setForm({ ...form, logo_file: file });
    const reader = new FileReader();
    reader.onloadend = () => {
      setLogoPreview(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        m.mutate(form);
      }}
      className="bg-card border border-border rounded-2xl p-6 space-y-3 max-w-xl"
    >
      <label className="block text-sm font-medium">
        Label name
        <input
          required
          className="mt-1 w-full px-3 py-2 rounded-lg bg-secondary border border-border"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
      </label>
      <label className="block text-sm font-medium">
        Contact email
        <input
          type="email"
          required
          className="mt-1 w-full px-3 py-2 rounded-lg bg-secondary border border-border"
          value={form.contact_email}
          onChange={(e) => setForm({ ...form, contact_email: e.target.value })}
        />
      </label>
      <div>
        <p className="block text-sm font-medium mb-2">Logo</p>
        <div className="flex items-center gap-4 mb-3">
          <div className="w-20 h-20 rounded-lg bg-secondary overflow-hidden">
            {logoPreview ? (
              <img src={logoPreview} alt="Logo" className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full flex items-center justify-center">
                <Camera className="size-8 text-muted-foreground" />
              </div>
            )}
          </div>
          <div>
            <label
              htmlFor="label-logo-upload"
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground cursor-pointer hover:brightness-110 transition"
            >
              <Camera className="size-4" />
              {form.logo_file ? "Change logo" : "Upload logo"}
            </label>
            <input
              id="label-logo-upload"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleLogoChange}
              className="sr-only"
            />
            <p className="text-xs text-muted-foreground mt-1">Max 5MB</p>
            {form.logo_file && (
              <p className="mt-1 max-w-48 truncate text-xs text-primary">
                Selected: {form.logo_file.name}
              </p>
            )}
          </div>
        </div>
      </div>
      <label className="block text-sm font-medium">
        About the label
        <textarea
          rows={4}
          className="mt-1 w-full px-3 py-2 rounded-lg bg-secondary border border-border"
          value={form.bio}
          onChange={(e) => setForm({ ...form, bio: e.target.value })}
        />
      </label>
      {m.isSuccess && <p className="text-sm text-primary">Saved.</p>}
      <button
        type="submit"
        disabled={m.isPending}
        className="w-full px-4 py-2 rounded-full bg-primary text-primary-foreground text-sm font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
      >
        {m.isPending ? "Saving..." : "Save Settings"}
      </button>
    </form>
  );
}
