import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { NOINDEX_META } from "@/lib/seo";
import { routeErrorComponent } from "@/components/RouteError";
import { useRef, useState, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Upload,
  Wallet,
  FolderPlus,
  Users,
  Building2,
  Star,
  ImagePlus,
  FileAudio,
  X,
  Calendar,
  Copy,
  GripVertical,
  Plus,
  ListOrdered,
  ChevronUp,
  ChevronDown,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Clock,
} from "lucide-react";
import { RoleGate } from "@/components/RoleGate";
import { GenreSelect } from "@/components/GenreSelect";
import { useAuth } from "@/hooks/use-auth";
import { uploadFileToBucket } from "@/lib/storage";

/**
 * Escape a user's search text for PostgREST `ilike`: `%`, `_` and `\` are
 * wildcards/escape characters there, so searching "100%" or "a_b" without
 * this matched nearly everything instead of the literal name.
 */
function escapeIlike(raw: string): string {
  return raw.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}
import { copyTextToClipboard } from "@/lib/external-url";
import { toast } from "sonner";
import {
  uploadSong,
  createAlbum,
  listMyAlbums,
  requestPayout,
  listMyPayouts,
  setCollabPrefs,
  leaveLabel,
  listMyLabelInvites,
  listMySongs,
  updateAlbum,
  getArtistAvailableBalanceFn,
} from "@/lib/artist.functions";
import { addSongCredit } from "@/lib/collabs.functions";
import { getMyArtistOverview } from "@/lib/user.functions";
import { inviteCollaborator } from "@/lib/collabs.functions";
import { respondToLabelInvite, requestLabelForRelease } from "@/lib/labels.functions";
import { inviteArtistForFeature, inviteLabelForRelease } from "@/lib/invitations.functions";
import { supabase } from "@/integrations/supabase/client";
import { getPricingConfig, DEFAULT_PRICING, getWithdrawalConfig } from "@/lib/pricing.functions";

export const Route = createFileRoute("/artist-studio")({
  head: () => ({ meta: [NOINDEX_META, { title: "Artist Studio — Wesu+" }] }),
  component: () => (
    <RoleGate require="artist">
      <ArtistStudioRoute />
    </RoleGate>
  ),
  errorComponent: routeErrorComponent(),
  notFoundComponent: () => <div className="p-12 text-center">Not found</div>,
});

function ArtistStudioRoute() {
  return <Page />;
}

type Tab = "upload" | "collabs" | "label" | "features" | "payouts";

// ─── In-memory upload draft (module singleton) ─────────────────
// File objects cannot go in sessionStorage, and previously any Outlet
// remount / navigation wiped staged cover + tracks. Keeping the File
// handles here survives in-app navigation (same tab) so going to the
// dashboard and back restores the draft instead of losing everything.
interface DraftTrack {
  id: string;
  file: File;
  title: string;
}
const uploadDraft: { cover: File | null; tracks: DraftTrack[] } = {
  cover: null,
  tracks: [],
};

function Page() {
  const [tab, setTab] = useState<Tab>("upload");
  const tabs: { id: Tab; label: string; icon: any }[] = [
    { id: "upload", label: "Upload Music", icon: Upload },
    { id: "collabs", label: "Collaborators", icon: Users },
    { id: "label", label: "Label", icon: Building2 },
    { id: "features", label: "Features", icon: Star },
    { id: "payouts", label: "Payouts", icon: Wallet },
  ];
  return (
    <div className="max-w-4xl mx-auto px-4 py-6 sm:px-6 sm:py-12">
      <h1 className="text-3xl font-bold mb-6">Artist Studio</h1>
      <div className="flex flex-wrap gap-2 mb-8 border-b border-border pb-3">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium ${
              tab === t.id
                ? "bg-primary text-primary-foreground"
                : "bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            <t.icon className="size-4" /> {t.label}
          </button>
        ))}
      </div>
      {tab === "upload" && <UploadWizard />}
      {tab === "collabs" && <CollabsTab />}
      {tab === "label" && <LabelTab />}
      {tab === "features" && <FeaturesTab />}
      {tab === "payouts" && <PayoutTab />}
    </div>
  );
}

function CollabsTab() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const songsFn = useServerFn(listMySongs);
  const inviteFn = useServerFn(inviteCollaborator);
  const creditFn = useServerFn(addSongCredit);
  const { data: songs } = useQuery({
    queryKey: ["my-songs"],
    queryFn: () => songsFn(),
    retry: false,
    enabled: !!user,
  });
  const m = useMutation({
    mutationFn: inviteFn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-collabs"] });
      toast.success("🎵 Collaborator invite sent successfully!");
    },
    onError: (error) => {
      toast.error(`Failed to send invite: ${error.message}`);
    },
  });
  // Name-only credit: producer/writer/remixer with no Wesu account. Credit
  // only — no earnings share, because there is no account to pay. A FEATURED
  // credit always needs an account, so it is not offered here (use the invite
  // form above, which sends them a registration link).
  const credit = useMutation({
    mutationFn: creditFn,
    onSuccess: (_res, vars) => {
      qc.invalidateQueries({ queryKey: ["my-collabs"] });
      qc.invalidateQueries({ queryKey: ["song-credits", (vars as any)?.data?.song_id] });
      toast.success("Credit added — it now shows on the song page.");
    },
    onError: (error) => {
      toast.error(`Could not add credit: ${error.message}`);
    },
  });
  const [creditForm, setCreditForm] = useState({
    song_id: "",
    credit_name: "",
    role: "producer" as "producer" | "writer" | "remixer",
  });
  const [form, setForm] = useState({
    song_id: "",
    artist_id: "",
    role: "featured" as any,
    split_pct: 10,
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
        .ilike("name", `%${escapeIlike(search.trim())}%`)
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
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Invite collaborators to one of your songs and assign a revenue split. Total splits cannot
        exceed 100%. Registered artists get an in-app invite — no email needed. They approve it in
        their Collabs inbox (and get notified), and the credit goes live on the song page.
      </p>
      {/* The co-lead / featured distinction, spelled out. Getting this wrong is
          what made a joint song display as "A feat. B" — nobody featured
          anybody. */}
      <div className="p-3 rounded-xl bg-primary/5 border border-primary/20 text-xs">
        <p className="font-semibold text-primary mb-1">Pick the relationship honestly</p>
        <p className="text-muted-foreground">
          <strong>Co-lead artist</strong> — you both made it together. The song lists as{" "}
          <em>You &amp; Them</em> as the artist, with no "feat." anywhere.
          <br />
          <strong>Featured artist</strong> — they came in on your song. The song lists as{" "}
          <em>You</em> with <em>(feat. Them)</em>.
          <br />
          Either way they need their own account. Without one their credit is a bare name and they
          receive none of the earnings — so send them your registration link.
        </p>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const pct = Math.max(0, Math.min(100, Number(form.split_pct) || 0));
          m.mutate({ data: { ...form, split_pct: pct } });
        }}
        className="bg-card border border-border rounded-2xl p-6 space-y-3"
      >
        <select
          required
          className="w-full px-3 py-2 rounded-lg bg-secondary border border-border"
          value={form.song_id}
          onChange={(e) => setForm({ ...form, song_id: e.target.value })}
        >
          <option value="">— Select your song —</option>
          {(songs ?? []).map((s: any) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>
        <div className="flex gap-2">
          <input
            className="flex-1 px-3 py-2 rounded-lg bg-secondary border border-border"
            placeholder="Search artist by name"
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
            type="button"
            onClick={find}
            className="px-4 py-2 rounded-full bg-secondary border border-border text-sm"
          >
            Search
          </button>
        </div>
        {results.length > 0 && (
          <select
            className="w-full px-3 py-2 rounded-lg bg-secondary border border-border"
            value={form.artist_id}
            onChange={(e) => setForm({ ...form, artist_id: e.target.value })}
          >
            <option value="">— Pick artist —</option>
            {results.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        )}
        <div className="grid grid-cols-2 gap-3">
          <select
            className="px-3 py-2 rounded-lg bg-secondary border border-border"
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value as any })}
          >
            {/* Co-lead vs featured is the distinction that was missing: a song two
                artists made together is NOT "A feat. B". They are both the
                artist. */}
            <option value="main">Co-lead artist (made it together)</option>
            <option value="featured">Featured artist (on their song)</option>
            <option value="producer">Producer</option>
            <option value="writer">Writer</option>
            <option value="remixer">Remixer</option>
          </select>
          <input
            type="number"
            min={0}
            max={100}
            className="px-3 py-2 rounded-lg bg-secondary border border-border"
            value={form.split_pct}
            onChange={(e) => setForm({ ...form, split_pct: Number(e.target.value) })}
          />
        </div>
        {m.error && <p className="text-sm text-destructive">{(m.error as Error).message}</p>}
        {m.isSuccess && <p className="text-sm text-primary">Invite sent.</p>}
        <button
          disabled={m.isPending || !form.song_id || !form.artist_id}
          className="px-4 py-2 rounded-full bg-primary text-primary-foreground text-sm font-semibold"
        >
          Send invite
        </button>
      </form>

      {/* Name-only credit: the other person does NOT need an account. For a
          producer, writer or remixer who will never sign up, a name is enough
          to show the credit on the song page. No earnings share is attached —
          there is no account to pay. If they need a FEATURE credit or a share
          of the earnings, they must register (use the invite form above). */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const name = creditForm.credit_name.trim();
          if (!creditForm.song_id || !name) return;
          credit.mutate({
            data: {
              song_id: creditForm.song_id,
              role: creditForm.role,
              credit_name: name,
            },
          });
        }}
        className="bg-card border border-border rounded-2xl p-6 space-y-3"
      >
        <div>
          <p className="text-sm font-semibold">Credit someone without an account</p>
          <p className="text-xs text-muted-foreground mt-1">
            Producer, writer or remixer — just a name on the song page. No account needed, no
            earnings share. A <em>featured</em> artist always needs their own account.
          </p>
        </div>
        <select
          required
          className="w-full px-3 py-2 rounded-lg bg-secondary border border-border"
          value={creditForm.song_id}
          onChange={(e) => setCreditForm({ ...creditForm, song_id: e.target.value })}
        >
          <option value="">— Select your song —</option>
          {(songs ?? []).map((s: any) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>
        <input
          required
          maxLength={80}
          className="w-full px-3 py-2 rounded-lg bg-secondary border border-border"
          placeholder="Their name (e.g. DJ Banda)"
          value={creditForm.credit_name}
          onChange={(e) => setCreditForm({ ...creditForm, credit_name: e.target.value })}
        />
        <select
          className="w-full px-3 py-2 rounded-lg bg-secondary border border-border"
          value={creditForm.role}
          onChange={(e) =>
            setCreditForm({
              ...creditForm,
              role: e.target.value as "producer" | "writer" | "remixer",
            })
          }
        >
          <option value="producer">Producer</option>
          <option value="writer">Writer</option>
          <option value="remixer">Remixer</option>
        </select>
        {credit.error && (
          <p className="text-sm text-destructive">{(credit.error as Error).message}</p>
        )}
        {credit.isSuccess && <p className="text-sm text-primary">Credit added.</p>}
        <button
          disabled={credit.isPending || !creditForm.song_id || !creditForm.credit_name.trim()}
          className="px-4 py-2 rounded-full bg-secondary border border-border text-sm font-semibold disabled:opacity-50"
        >
          {credit.isPending ? "Adding…" : "Add credit"}
        </button>
      </form>
      <Link to="/collabs" className="text-sm text-primary underline">
        See your incoming &amp; outgoing invites →
      </Link>
    </div>
  );
}

function LabelTab() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const fn = useServerFn(listMyLabelInvites);
  const respondFn = useServerFn(respondToLabelInvite);
  const leaveFn = useServerFn(leaveLabel);
  const { data } = useQuery({
    queryKey: ["my-label-invites"],
    queryFn: () => fn(),
    retry: false,
    enabled: !!user,
  });
  const respondM = useMutation({
    mutationFn: respondFn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-label-invites"] });
      qc.invalidateQueries({ queryKey: ["artist-overview", user?.id] });
      toast.success("🤝 Label invite response recorded!");
    },
    onError: (error) => {
      toast.error(`Failed to respond to invite: ${error.message}`);
    },
  });
  const leaveM = useMutation({
    mutationFn: () => (leaveFn as any)(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-label-invites"] });
      qc.invalidateQueries({ queryKey: ["artist-overview", user?.id] });
      toast.success("🚀 Successfully left label. You're now independent!");
    },
    onError: (error) => {
      toast.error(`Failed to leave label: ${error.message}`);
    },
  });

  return (
    <div className="space-y-4">
      <div className="bg-card border border-border rounded-2xl p-6">
        <h3 className="font-semibold mb-2">Your label</h3>
        {(data as any)?.current?.label_id ? (
          <div className="flex justify-between items-center">
            <span className="text-sm text-muted-foreground">You're signed to a label.</span>
            <button
              onClick={() => {
                if (window.confirm("Leave your label? You'll become an independent artist.")) {
                  leaveM.mutate();
                }
              }}
              className="text-xs text-destructive"
            >
              Leave label
            </button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            You're independent. Labels can invite you below.
          </p>
        )}
      </div>
      <div className="bg-card border border-border rounded-2xl p-6">
        <h3 className="font-semibold mb-3">Pending invites</h3>
        {!data || data.invites.length === 0 ? (
          <p className="text-sm text-muted-foreground">No invites.</p>
        ) : (
          <ul className="space-y-2">
            {data.invites.map((i: any) => (
              <li key={i.id} className="flex justify-between items-center text-sm">
                <span>
                  {i.labels?.name} — {i.royalty_pct}% royalty to you
                </span>
                <div className="flex gap-2">
                  <button
                    onClick={() => respondM.mutate({ data: { id: i.id, accept: true } })}
                    className="text-xs px-3 py-1 rounded-full bg-primary text-primary-foreground"
                  >
                    Accept
                  </button>
                  <button
                    onClick={() => respondM.mutate({ data: { id: i.id, accept: false } })}
                    className="text-xs px-3 py-1 rounded-full bg-secondary border border-border"
                  >
                    Decline
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function FeaturesTab() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const overviewFn = useServerFn(getMyArtistOverview);
  const fn = useServerFn(setCollabPrefs);
  const m = useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["artist-overview"] });
      toast.success("⚡ Feature settings saved successfully!");
    },
    onError: (error) => {
      toast.error(`Failed to save settings: ${error.message}`);
    },
  });
  const [form, setForm] = useState({
    accepts_collabs: true,
    allow_features: false,
    feature_rate: 0,
  });
  // Prefill from the saved prefs: the old hardcoded defaults meant an artist
  // opening this tab saw values that were not theirs, and saving without
  // touching anything silently overwrote their real settings.
  const { data: overview } = useQuery({
    queryKey: ["artist-overview"],
    queryFn: () => overviewFn(),
    retry: false,
    enabled: !!user,
  });
  const seeded = useRef(false);
  useEffect(() => {
    const a = (overview as any)?.artist;
    if (!a || seeded.current) return;
    seeded.current = true;
    setForm({
      accepts_collabs: a.accepts_collabs ?? true,
      allow_features: a.available_for_features ?? false,
      feature_rate: Number(a.feature_rate ?? 0),
    });
  }, [overview]);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        m.mutate({ data: form });
      }}
      className="bg-card border border-border rounded-2xl p-6 space-y-3 max-w-md"
    >
      <h3 className="font-semibold">Feature availability</h3>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={form.accepts_collabs}
          onChange={(e) => setForm({ ...form, accepts_collabs: e.target.checked })}
        />{" "}
        Accept collaboration invites from other artists
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={form.allow_features}
          onChange={(e) => setForm({ ...form, allow_features: e.target.checked })}
        />{" "}
        Available to be featured on fan-requested tracks
      </label>
      <label className="block text-sm">
        Feature rate (ZMW)
        <input
          type="number"
          min={0}
          max={100000}
          step="0.01"
          value={form.feature_rate}
          onChange={(e) =>
            setForm({
              ...form,
              feature_rate: Math.max(0, Math.min(100000, Number(e.target.value) || 0)),
            })
          }
        />
      </label>
      {m.isSuccess && <p className="text-sm text-primary">Saved.</p>}
      <button
        disabled={m.isPending}
        className="px-4 py-2 rounded-full bg-primary text-primary-foreground text-sm font-semibold"
      >
        Save
      </button>
    </form>
  );
}

// ---------- Unified Upload Wizard (single OR album) ----------

type UploadMode = "single" | "album";

interface TrackEntry {
  id: string; // client-side uuid for stable keys
  file: File;
  title: string;
}

function UploadWizard() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const uploadFn = useServerFn(uploadSong);
  const createAlbumFn = useServerFn(createAlbum);
  const updateAlbumFn = useServerFn(updateAlbum);
  const pricingFn = useServerFn(getPricingConfig);
  const overviewFn = useServerFn(getMyArtistOverview);
  const inviteFeatureFn = useServerFn(inviteArtistForFeature);
  const inviteLabelFn = useServerFn(inviteLabelForRelease);
  const directCollabFn = useServerFn(inviteCollaborator);
  const labelRequestFn = useServerFn(requestLabelForRelease);

  const { data: pricing = DEFAULT_PRICING } = useQuery({
    queryKey: ["pricing-config"],
    queryFn: () => pricingFn(),
    staleTime: 5 * 60 * 1000,
  });

  // Label signing state — the server rejects has_label uploads when the
  // artist isn't signed, so resolve it BEFORE uploading any bytes.
  const { data: overview } = useQuery({
    queryKey: ["artist-overview", user?.id],
    queryFn: () => overviewFn(),
    enabled: !!user,
    staleTime: 5 * 60 * 1000,
  });
  const signedLabelId = (overview as any)?.artist?.label_id ?? null;

  const [step, setStep] = useState<1 | 2 | 3>(() => {
    const saved = sessionStorage.getItem("upload-wizard-step");
    return saved ? (parseInt(saved) as 1 | 2 | 3) : 1;
  });
  const [mode, setMode] = useState<UploadMode>(() => {
    const saved = sessionStorage.getItem("upload-wizard-mode");
    return (saved as UploadMode) || "single";
  });
  const [title, setTitle] = useState(() => sessionStorage.getItem("upload-wizard-title") || "");
  const [description, setDescription] = useState(
    () => sessionStorage.getItem("upload-wizard-description") || "",
  );
  const [genre, setGenre] = useState(() => sessionStorage.getItem("upload-wizard-genre") || "");
  const [releaseDate, setReleaseDate] = useState(
    () => sessionStorage.getItem("upload-wizard-releaseDate") || "",
  );
  const [hasFeature, setHasFeature] = useState(
    () => sessionStorage.getItem("upload-wizard-hasFeature") === "true",
  );
  const [hasLabel, setHasLabel] = useState(
    () => sessionStorage.getItem("upload-wizard-hasLabel") === "true",
  );
  const [tier, setTier] = useState<"free" | "paid">(() => {
    const saved = sessionStorage.getItem("upload-wizard-tier");
    return (saved as "free" | "paid") || "paid";
  });
  const [price, setPrice] = useState<number>(() => {
    const saved = sessionStorage.getItem("upload-wizard-price");
    return saved ? parseFloat(saved) : pricing.song_min;
  });
  const [feeAgreed, setFeeAgreed] = useState(
    () => sessionStorage.getItem("upload-wizard-feeAgreed") === "true",
  );
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [featureInviteLink, setFeatureInviteLink] = useState<string[]>([]);
  const [labelInviteLink, setLabelInviteLink] = useState<string | null>(null);
  // Registered-artist/label pickers: search by name and attach directly —
  // no email needed. Persisted in sessionStorage like the email fields.
  const [artistSearch, setArtistSearch] = useState("");
  const [artistResults, setArtistResults] = useState<any[]>([]);
  const [pickedFeatureArtist, setPickedFeatureArtist] = useState<{
    id: string;
    name: string;
  } | null>(() => {
    const id = sessionStorage.getItem("upload-wizard-featureArtistId");
    if (!id) return null;
    return { id, name: sessionStorage.getItem("upload-wizard-featureName") || "Picked artist" };
  });
  const [featureSplit, setFeatureSplit] = useState<number>(() =>
    Math.max(0, Math.min(100, Number(sessionStorage.getItem("upload-wizard-featureSplit") || 0))),
  );
  const [labelSearch, setLabelSearch] = useState("");
  const [labelResults, setLabelResults] = useState<any[]>([]);
  // Email fallback fields are controlled (defaultValue + sessionStorage went
  // stale after "Upload another" resets).
  const [featureEmail, setFeatureEmail] = useState(
    () => sessionStorage.getItem("upload-wizard-featureEmail") || "",
  );
  const [featureNameInput, setFeatureNameInput] = useState(
    () => sessionStorage.getItem("upload-wizard-featureName") || "",
  );
  const [labelEmailInput, setLabelEmailInput] = useState(
    () => sessionStorage.getItem("upload-wizard-labelEmail") || "",
  );
  const [labelNameInput, setLabelNameInput] = useState(
    () => sessionStorage.getItem("upload-wizard-labelName") || "",
  );
  const [pickedLabel, setPickedLabel] = useState<{ id: string; name: string } | null>(() => {
    const id = sessionStorage.getItem("upload-wizard-labelId");
    if (!id) return null;
    return { id, name: sessionStorage.getItem("upload-wizard-labelName") || "Picked label" };
  });

  async function searchRegisteredArtists() {
    if (!artistSearch.trim()) {
      toast.error("Type an artist name to search");
      return;
    }
    try {
      const { data, error } = await supabase
        .from("artists")
        .select("id, name")
        .ilike("name", `%${escapeIlike(artistSearch.trim())}%`)
        .eq("status", "approved")
        .limit(8);
      if (error) throw error;
      setArtistResults(data ?? []);
      if ((data ?? []).length === 0) toast.info("No registered artists found — use email below");
    } catch (err) {
      toast.error(`Artist search failed: ${(err as Error).message}`);
    }
  }

  function pickFeatureArtist(a: any) {
    setPickedFeatureArtist({ id: a.id, name: a.name });
    sessionStorage.setItem("upload-wizard-featureArtistId", a.id);
    sessionStorage.setItem("upload-wizard-featureName", a.name);
    setArtistResults([]);
    setArtistSearch("");
  }

  function clearPickedFeatureArtist() {
    setPickedFeatureArtist(null);
    sessionStorage.removeItem("upload-wizard-featureArtistId");
    // The pick also wrote the display name — remove it so a stale name
    // doesn't resurface in the email field later.
    sessionStorage.removeItem("upload-wizard-featureName");
  }

  async function searchRegisteredLabels() {
    if (!labelSearch.trim()) {
      toast.error("Type a label name to search");
      return;
    }
    try {
      const { data, error } = await supabase
        .from("labels")
        .select("id, name")
        .ilike("name", `%${escapeIlike(labelSearch.trim())}%`)
        .eq("status", "approved")
        .limit(8);
      if (error) throw error;
      setLabelResults(data ?? []);
      if ((data ?? []).length === 0) toast.info("No registered labels found — use email below");
    } catch (err) {
      toast.error(`Label search failed: ${(err as Error).message}`);
    }
  }

  function pickLabel(l: any) {
    setPickedLabel({ id: l.id, name: l.name });
    sessionStorage.setItem("upload-wizard-labelId", l.id);
    sessionStorage.setItem("upload-wizard-labelName", l.name);
    setLabelResults([]);
    setLabelSearch("");
  }

  function clearPickedLabel() {
    setPickedLabel(null);
    sessionStorage.removeItem("upload-wizard-labelId");
    sessionStorage.removeItem("upload-wizard-labelName");
  }
  const [cover, setCover] = useState<File | null>(() => uploadDraft.cover);
  const [tracks, setTracksState] = useState<TrackEntry[]>(() => uploadDraft.tracks);
  // Sync every staged change to the module draft so back-navigation restores files.
  const setTracks: typeof setTracksState = (v) => {
    setTracksState((prev) => {
      const next = typeof v === "function" ? (v as (p: TrackEntry[]) => TrackEntry[])(prev) : v;
      uploadDraft.tracks = next;
      return next;
    });
  };
  const setCoverSync = (f: File | null) => {
    uploadDraft.cover = f;
    setCover(f);
  };
  const coverInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const singleAudioInputRef = useRef<HTMLInputElement>(null);
  const dragSrcIndex = useRef<number | null>(null);

  // Live itemized upload progress state
  const [uploadStates, setUploadStates] = useState<
    Array<{
      id: string;
      name: string;
      stage: "waiting" | "uploading" | "saving" | "done" | "error";
      percent: number;
      errorMsg?: string;
    }>
  >([]);
  const [overallProgress, setOverallProgress] = useState<number>(0);
  const [currentStageText, setCurrentStageText] = useState<string>("");

  // Prevent accidental tab close, navigation, or reload while uploading or when files are staged
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (busy || tracks.length > 0 || cover) {
        e.preventDefault();
        e.returnValue =
          "You have unsaved upload progress. Leaving this page will cancel your upload.";
        return e.returnValue;
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [busy, tracks.length, cover]);

  // Persist form state to sessionStorage - combined into single effect
  useEffect(() => {
    const formData = {
      step: step.toString(),
      mode,
      title,
      description,
      genre,
      releaseDate,
      hasFeature: hasFeature.toString(),
      hasLabel: hasLabel.toString(),
      tier,
      price: price.toString(),
      feeAgreed: feeAgreed.toString(),
    };

    // Only write if data exists to avoid unnecessary writes
    Object.entries(formData).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "") {
        sessionStorage.setItem(`upload-wizard-${key}`, value);
      }
    });
  }, [
    step,
    mode,
    title,
    description,
    genre,
    releaseDate,
    hasFeature,
    hasLabel,
    tier,
    price,
    feeAgreed,
  ]);

  // Clear sessionStorage on successful upload
  const clearSessionStorage = () => {
    uploadDraft.cover = null;
    uploadDraft.tracks = [];
    sessionStorage.removeItem("upload-wizard-step");
    sessionStorage.removeItem("upload-wizard-mode");
    sessionStorage.removeItem("upload-wizard-title");
    sessionStorage.removeItem("upload-wizard-description");
    sessionStorage.removeItem("upload-wizard-genre");
    sessionStorage.removeItem("upload-wizard-releaseDate");
    sessionStorage.removeItem("upload-wizard-hasFeature");
    sessionStorage.removeItem("upload-wizard-hasLabel");
    sessionStorage.removeItem("upload-wizard-tier");
    sessionStorage.removeItem("upload-wizard-price");
    sessionStorage.removeItem("upload-wizard-feeAgreed");
    sessionStorage.removeItem("upload-wizard-featureEmail");
    sessionStorage.removeItem("upload-wizard-featureName");
    sessionStorage.removeItem("upload-wizard-featureArtistId");
    sessionStorage.removeItem("upload-wizard-featureSplit");
    sessionStorage.removeItem("upload-wizard-labelEmail");
    sessionStorage.removeItem("upload-wizard-labelName");
    sessionStorage.removeItem("upload-wizard-labelId");
  };

  const SINGLE_MIN = pricing.song_min;
  const SINGLE_MAX = pricing.song_max;
  const ALBUM_MIN = pricing.album_min;
  const ALBUM_MAX = pricing.album_max;
  const FREE_SONG_FEE = pricing.free_song_fee;

  function switchMode(next: UploadMode) {
    if (next !== mode && tracks.length > 0) {
      const ok = window.confirm(
        "Switching upload type will clear your currently staged audio files. Continue?",
      );
      if (!ok) return;
    }
    setMode(next);
    setTier("paid");
    setPrice(next === "album" ? ALBUM_MIN : SINGLE_MIN);
    setTracks([]);
  }

  function setCoverFile(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Cover art must be an image file (JPG, PNG, or WEBP)");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("Cover art must be smaller than 10MB");
      return;
    }
    setError(null);
    setCoverSync(file);
  }

  function audioFilesToEntries(fileList: FileList | File[]): TrackEntry[] {
    const skipped: string[] = [];
    const entries = Array.from(fileList)
      .filter((f) => {
        const ok =
          f.type.startsWith("audio/") || /\.(mp3|wav|m4a|aac|flac|ogg|opus)$/i.test(f.name);
        if (!ok) skipped.push(f.name);
        return ok;
      })
      .filter((f) => {
        if (f.size > 100 * 1024 * 1024) {
          skipped.push(`${f.name} (over 100MB)`);
          return false;
        }
        return true;
      })
      .map((f) => ({
        id: `${f.name}-${f.lastModified}-${Math.random()}`,
        file: f,
        title: f.name.replace(/\.[^.]+$/, ""),
      }));
    if (skipped.length > 0) {
      toast.error(`Skipped ${skipped.length} file(s): ${skipped.slice(0, 3).join(", ")}`);
    }
    return entries;
  }

  function addAudioFiles(fileList: FileList | File[], replace = false) {
    const entries = audioFilesToEntries(fileList);
    if (entries.length === 0) {
      setError("Choose at least one audio file (MP3, WAV, M4A, AAC, FLAC, OGG, or OPUS)");
      return;
    }
    setError(null);
    if (mode === "single" || replace) {
      setTracks(entries.slice(0, mode === "single" ? 1 : undefined));
    } else {
      setTracks((prev) => [...prev, ...entries]);
    }
  }

  // drag-to-reorder helpers
  function handleDragStart(index: number) {
    dragSrcIndex.current = index;
  }
  function handleDragOver(e: React.DragEvent, index: number) {
    e.preventDefault();
    if (dragSrcIndex.current === null || dragSrcIndex.current === index) return;
    setTracks((prev) => {
      const next = [...prev];
      const [moved] = next.splice(dragSrcIndex.current!, 1);
      next.splice(index, 0, moved);
      dragSrcIndex.current = index;
      return next;
    });
  }
  function handleDragEnd() {
    dragSrcIndex.current = null;
  }

  function moveTrack(fromIndex: number, direction: -1 | 1) {
    const toIndex = fromIndex + direction;
    if (toIndex < 0 || toIndex >= tracks.length) return;
    setTracks((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }

  function validatePricing(): string | null {
    if (mode === "single") {
      if (tier === "free") {
        if (!feeAgreed) return `Please acknowledge the K${FREE_SONG_FEE} maintenance fee`;
        return null;
      }
      if (!Number.isFinite(price) || price < SINGLE_MIN || price > SINGLE_MAX) {
        return `Song price must be between K${SINGLE_MIN} and K${SINGLE_MAX}`;
      }
    } else {
      if (!Number.isFinite(price) || price < 0 || price > ALBUM_MAX) {
        return `Album price must be between 0 and K${ALBUM_MAX}`;
      }
      if (price === 0 && !feeAgreed) {
        return `Free albums require acknowledging the K${FREE_SONG_FEE} maintenance fee per track`;
      }
      if (price > 0 && price < ALBUM_MIN) {
        return `Album price must be 0 or between K${ALBUM_MIN} and K${ALBUM_MAX}`;
      }
    }
    return null;
  }

  async function submit() {
    if (!user) return;
    if (busyRef.current) return;
    const perr = validatePricing();
    if (perr) return setError(perr);
    if (!title.trim()) return setError("Title is required");
    if (tracks.length === 0) return setError("Please add at least one audio file");
    // Client-side audio cap (covers already cap at 10MB) — fail fast.
    const oversized = tracks.find((t) => t.file.size > 100 * 1024 * 1024);
    if (oversized) return setError(`"${oversized.file.name}" exceeds the 100MB per-track limit`);

    // Resolve invite intent up front from storage (not state set later).
    const featureEmail = (sessionStorage.getItem("upload-wizard-featureEmail") ?? "").trim();
    const featureName = sessionStorage.getItem("upload-wizard-featureName") ?? "";
    const labelEmail = (sessionStorage.getItem("upload-wizard-labelEmail") ?? "").trim();
    const labelName = sessionStorage.getItem("upload-wizard-labelName") ?? "";
    // Registered picks: searched by name, attached directly — no email.
    const pickedFeatureArtistId = (
      sessionStorage.getItem("upload-wizard-featureArtistId") ?? ""
    ).trim();
    const featureSplitPct = Math.max(
      0,
      Math.min(100, Number(sessionStorage.getItem("upload-wizard-featureSplit") || 0)),
    );
    const pickedLabelId = (sessionStorage.getItem("upload-wizard-labelId") ?? "").trim();
    // Checked box + no artist/label picked or entered = user error. Block
    // instead of silently downgrading to a solo upload the artist didn't ask for.
    if (hasFeature && !featureEmail && !pickedFeatureArtistId) {
      return setError(
        "Feature is checked but no artist was picked or entered — search for a registered artist or enter their email.",
      );
    }
    if (hasLabel && !labelEmail && !pickedLabelId) {
      return setError(
        "Label is checked but no label was picked or entered — search for a registered label or enter their email.",
      );
    }
    const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (featureEmail && !emailRe.test(featureEmail)) {
      return setError("The feature email address doesn't look valid.");
    }
    if (labelEmail && !emailRe.test(labelEmail)) {
      return setError("The label email address doesn't look valid.");
    }
    const doFeatureInvite = hasFeature && !!featureEmail;
    const doFeatureDirect = hasFeature && !!pickedFeatureArtistId;
    // has_label uploads are rejected server-side unless signed to a label.
    // Never burn an upload on a flag that can't succeed.
    const doLabelInvite = hasLabel && !!labelEmail && !!signedLabelId;
    const doLabelRequest = hasLabel && !!pickedLabelId;
    if (hasLabel && !signedLabelId && !pickedLabelId) {
      toast.info("You're not signed to a label — uploading as an independent release.");
    }

    if (!cover) {
      return setError(
        "Cover art is required — upload a cover image for this release before uploading.",
      );
    }

    setError(null);
    setBusy(true);
    // Re-entrancy guard (set here, after validation): the button's disabled
    // state lags a render behind, so double-Enter/double-tap would otherwise
    // create duplicate albums, songs, and storage uploads.
    busyRef.current = true;

    // Build the initial upload tracking list
    const items: Array<{
      id: string;
      name: string;
      stage: "waiting" | "uploading" | "saving" | "done" | "error";
      percent: number;
      errorMsg?: string;
    }> = [];

    if (cover) {
      items.push({
        id: "cover-art",
        name: `Cover Art (${cover.name})`,
        stage: "waiting",
        percent: 0,
      });
    }
    if (mode === "album") {
      items.push({
        id: "album-meta",
        name: `Album Package ("${title.trim()}")`,
        stage: "waiting",
        percent: 0,
      });
    }
    tracks.forEach((t, idx) => {
      items.push({
        id: t.id,
        name: `Track ${idx + 1}: "${t.title.trim() || t.file.name}"`,
        stage: "waiting",
        percent: 0,
      });
    });

    setUploadStates(items);
    setOverallProgress(0);

    const totalSteps = items.length;
    let completedSteps = 0;

    const calcOverall = (currentPercent: number) => {
      const overall = Math.round(((completedSteps + currentPercent / 100) / totalSteps) * 100);
      setOverallProgress(Math.min(99, overall));
    };

    try {
      let cover_url: string | undefined = undefined;
      if (cover) {
        setCurrentStageText(`Uploading cover art (${cover.name})…`);
        setUploadStates((prev) =>
          prev.map((it) =>
            it.id === "cover-art" ? { ...it, stage: "uploading", percent: 0 } : it,
          ),
        );
        cover_url = await uploadFileToBucket("album-art", user.id, cover, (pct) => {
          setUploadStates((prev) =>
            prev.map((it) => (it.id === "cover-art" ? { ...it, percent: pct } : it)),
          );
          calcOverall(pct);
        });
        setUploadStates((prev) =>
          prev.map((it) => (it.id === "cover-art" ? { ...it, stage: "done", percent: 100 } : it)),
        );
        completedSteps++;
        calcOverall(0);
      }

      if (mode === "single") {
        const trackEntry = tracks[0];
        setCurrentStageText(
          `Uploading audio file: "${trackEntry.title.trim() || trackEntry.file.name}"…`,
        );
        setUploadStates((prev) =>
          prev.map((it) =>
            it.id === trackEntry.id ? { ...it, stage: "uploading", percent: 0 } : it,
          ),
        );

        const audio_url = await uploadFileToBucket(
          "song-audio",
          user.id,
          trackEntry.file,
          (pct) => {
            setUploadStates((prev) =>
              prev.map((it) => (it.id === trackEntry.id ? { ...it, percent: pct } : it)),
            );
            calcOverall(pct);
          },
        );

        setUploadStates((prev) =>
          prev.map((it) =>
            it.id === trackEntry.id ? { ...it, stage: "saving", percent: 100 } : it,
          ),
        );
        setCurrentStageText("Registering song with platform…");

        const res = await uploadFn({
          data: {
            title: title.trim(),
            audio_url,
            cover_url,
            genre: genre || undefined,
            price: tier === "free" ? 0 : price,
            album_id: null,
            release_date: releaseDate || undefined,
            has_feature: doFeatureInvite || doFeatureDirect,
            has_label: doLabelInvite,
            // Server requires this for free (price 0) releases.
            fee_acknowledged: feeAgreed,
          },
        });

        setUploadStates((prev) =>
          prev.map((it) => (it.id === trackEntry.id ? { ...it, stage: "done" } : it)),
        );
        completedSteps++;
        setOverallProgress(100);
        setCurrentStageText("Upload complete! ✓");

        // Handle feature artist invitation (locals — state setters are async).
        let newFeatureLink: string | null = null;
        let newLabelLink: string | null = null;
        // Registered artist picked by search: attach directly with the chosen
        // split — no email. They confirm in their Collabs inbox (payment
        // consent), exactly like the Collaborators tab.
        if (doFeatureDirect) {
          try {
            await directCollabFn({
              data: {
                song_id: (res as any).id,
                artist_id: pickedFeatureArtistId,
                role: "featured",
                split_pct: featureSplitPct,
              },
            });
            toast.success(
              `Featured artist added with a ${featureSplitPct}% share — they'll confirm it in Collabs.`,
            );
          } catch (directError) {
            toast.error(`Could not add featured artist: ${(directError as Error).message}`);
          }
        }
        if (doFeatureInvite) {
          try {
            const inviteRes = await inviteFeatureFn({
              data: {
                song_id: (res as any).id,
                email: featureEmail,
                artist_name: featureName || undefined,
                role: "featured",
                split_pct: 0,
              },
            });
            if ((inviteRes as any).registration_link) {
              newFeatureLink = (inviteRes as any).registration_link;
              setFeatureInviteLink(newFeatureLink ? [newFeatureLink] : []);
            } else if ((inviteRes as any).existingUser) {
              toast.success(
                `🎵 Song "${title}" uploaded! Featured artist already registered. Collaborator invite sent.`,
              );
            }
          } catch (inviteError) {
            toast.error(`Could not send feature invitation: ${(inviteError as Error).message}`);
          }
        }

        // Handle label invitation
        if (doLabelInvite) {
          try {
            const inviteRes = await inviteLabelFn({
              data: {
                song_id: (res as any).id,
                email: labelEmail,
                label_name: labelName || undefined,
              },
            });
            if ((inviteRes as any).registration_link) {
              newLabelLink = (inviteRes as any).registration_link;
              setLabelInviteLink(newLabelLink);
            } else if ((inviteRes as any).existingUser) {
              toast.success(
                `Label already registered. Please use the label dashboard to complete the process.`,
              );
            }
          } catch (inviteError) {
            toast.error(`Could not send label invitation: ${(inviteError as Error).message}`);
          }
        }

        // Registered label picked by search: request it — no email. The label
        // approves in its dashboard, which attaches it (money only routes
        // after their approval).
        if (doLabelRequest) {
          try {
            await labelRequestFn({
              data: { song_id: (res as any).id, label_id: pickedLabelId },
            });
            toast.success("Label request sent — they'll approve it in their dashboard.");
          } catch (requestError) {
            toast.error(`Could not request label: ${(requestError as Error).message}`);
          }
        }

        // Show success message
        if (!newFeatureLink && !newLabelLink) {
          const successMessage =
            tier === "free"
              ? `🎵 Song "${title}" submitted! Waiting for admin approval. (A K${FREE_SONG_FEE} fee applies)`
              : `🎵 Song "${title}" uploaded successfully! Waiting for admin approval.`;
          toast.success(successMessage);
        } else {
          toast.success(`🎵 Song "${title}" uploaded successfully!`);
        }

        qc.invalidateQueries({ queryKey: ["my-songs"] });
        qc.invalidateQueries({ queryKey: ["artist-overview"] });

        // If there are invitation links, show them in the success screen
        if (newFeatureLink || newLabelLink) {
          setDone(`🎵 Song "${title}" uploaded successfully!`);
        } else {
          clearSessionStorage();
          navigate({ to: "/artist-dashboard" });
        }
        return res;
      }

      // Album flow
      setCurrentStageText(`Creating album package: "${title.trim()}"…`);
      setUploadStates((prev) =>
        prev.map((it) => (it.id === "album-meta" ? { ...it, stage: "saving" } : it)),
      );

      const album = await createAlbumFn({
        data: {
          title: title.trim(),
          description: description || undefined,
          genre: genre || undefined,
          price,
          cover_url,
          release_date: releaseDate || undefined,
          // A finished release is a SUBMISSION, not a work in progress.
          //
          // Both the album and its tracks were being created as "draft", which
          // is the state meaning "the artist is still editing this". That put
          // the whole release in a state moderation could not act on: approving
          // the album published none of its tracks, and approving one track
          // promoted the album on its own. The only way through was approving
          // all twelve tracks one at a time, which is exactly how a release ends
          // up looking like a dozen unrelated singles.
          status: "pending",
        },
      });

      setUploadStates((prev) =>
        prev.map((it) => (it.id === "album-meta" ? { ...it, stage: "done", percent: 100 } : it)),
      );
      completedSteps++;
      calcOverall(0);

      // Upload each song sequentially in the exact ordered arrangement chosen by the artist
      const createdTrackIds: string[] = [];

      // The "album price" field is the price of the WHOLE release, but this loop
      // used to write that same figure onto every track. With albums banded at
      // K150-250 and singles at K10-100, a 12-track upload produced 12 tracks
      // each selling for the full album price — a K2400 singles catalogue
      // attached to a K200 release. Per-track prices exist for buyers who take
      // one song off the album, so they get an even share of the album price,
      // held inside the single-track band.
      const trackPrice =
        price > 0
          ? Math.min(
              SINGLE_MAX,
              Math.max(SINGLE_MIN, Math.round(price / Math.max(tracks.length, 1))),
            )
          : 0;

      for (let trackIdx = 0; trackIdx < tracks.length; trackIdx++) {
        const entry = tracks[trackIdx];
        const trackTitle = entry.title.trim() || entry.file.name.replace(/\.[^.]+$/, "");
        setCurrentStageText(
          `Uploading track ${trackIdx + 1} of ${tracks.length}: "${trackTitle}"…`,
        );
        setUploadStates((prev) =>
          prev.map((it) => (it.id === entry.id ? { ...it, stage: "uploading", percent: 0 } : it)),
        );

        const audio_url = await uploadFileToBucket("song-audio", user.id, entry.file, (pct) => {
          setUploadStates((prev) =>
            prev.map((it) => (it.id === entry.id ? { ...it, percent: pct } : it)),
          );
          calcOverall(pct);
        });

        setUploadStates((prev) =>
          prev.map((it) => (it.id === entry.id ? { ...it, stage: "saving", percent: 100 } : it)),
        );
        setCurrentStageText(`Saving track ${trackIdx + 1} of ${tracks.length}: "${trackTitle}"…`);

        await uploadFn({
          data: {
            title: trackTitle,
            audio_url,
            cover_url,
            price: trackPrice,
            album_id: album.id,
            has_feature: doFeatureInvite || doFeatureDirect,
            has_label: doLabelInvite,
            track_number: trackIdx + 1,
            // "pending", not "draft" — see the album above. Tracks uploaded as
            // part of a release are under review with the release, so approving
            // the album publishes the whole bundle in one action.
            status: "pending",
            // Server requires this when the album itself is free (price 0).
            fee_acknowledged: feeAgreed,
          },
        }).then((r: any) => {
          if (r?.id) createdTrackIds.push(r.id);
        });

        setUploadStates((prev) =>
          prev.map((it) => (it.id === entry.id ? { ...it, stage: "done" } : it)),
        );
        completedSteps++;
        calcOverall(0);
      }

      setOverallProgress(100);
      setCurrentStageText("All tracks uploaded and processed successfully! ✓");

      // Features attach per track (the collab model is per-song). Registered
      // artists get a direct in-app invite; email produces one link per track.
      const albumFeatureLinks: string[] = [];
      if ((doFeatureDirect || doFeatureInvite) && createdTrackIds.length > 0) {
        let attached = 0;
        for (const songId of createdTrackIds) {
          try {
            if (doFeatureDirect) {
              await directCollabFn({
                data: {
                  song_id: songId,
                  artist_id: pickedFeatureArtistId,
                  role: "featured",
                  split_pct: featureSplitPct,
                },
              });
              attached += 1;
            } else {
              const inviteRes = await inviteFeatureFn({
                data: {
                  song_id: songId,
                  email: featureEmail,
                  artist_name: featureName || undefined,
                  role: "featured",
                  split_pct: 0,
                },
              });
              if ((inviteRes as any).registration_link) {
                albumFeatureLinks.push((inviteRes as any).registration_link);
                attached += 1;
              }
            }
          } catch {
            // Counted below — one bad track never aborts the rest.
          }
        }
        if (attached === createdTrackIds.length && attached > 0) {
          if (doFeatureDirect) {
            toast.success(
              `Featured artist added to ${attached} track${attached === 1 ? "" : "s"} with a ${featureSplitPct}% share — they'll confirm in Collabs.`,
            );
          } else {
            setFeatureInviteLink(albumFeatureLinks);
            toast.success(`Feature invitations created for ${attached} tracks.`);
          }
        } else if (attached > 0) {
          if (!doFeatureDirect) setFeatureInviteLink(albumFeatureLinks);
          toast.error(
            `Feature attached to ${attached} of ${createdTrackIds.length} tracks — retry the rest from the Collaborators tab.`,
          );
        } else {
          toast.error("Could not attach the featured artist to any track.");
        }
      }

      // Handle label invitation for album (locals — state setters are async).
      let albumLabelLink: string | null = null;
      if (doLabelInvite) {
        try {
          const inviteRes = await inviteLabelFn({
            data: {
              album_id: album.id,
              email: labelEmail,
              label_name: labelName || undefined,
            },
          });
          if ((inviteRes as any).registration_link) {
            albumLabelLink = (inviteRes as any).registration_link;
            setLabelInviteLink(albumLabelLink);
          } else if ((inviteRes as any).existingUser) {
            toast.success(
              `💿 Album "${title}" uploaded! Label already registered. Please use the label dashboard to complete the process.`,
            );
          }
        } catch (inviteError) {
          console.error("Failed to send label invitation:", inviteError);
          toast.error(`Could not send label invitation: ${(inviteError as Error).message}`);
        }
      }

      // Registered label picked by search: one request covers the whole
      // album (attaches every track on approval) — no email.
      if (doLabelRequest) {
        try {
          await labelRequestFn({
            data: { album_id: album.id, label_id: pickedLabelId },
          });
          toast.success("Label request sent — they'll approve it in their dashboard.");
        } catch (requestError) {
          console.error("Failed to request label:", requestError);
          toast.error(`Could not request label: ${(requestError as Error).message}`);
        }
      }

      if (!albumLabelLink) {
        toast.success(
          `💿 Album "${title}" with ${tracks.length} tracks uploaded! Waiting for admin approval.`,
        );
      } else {
        toast.success(`💿 Album "${title}" uploaded successfully!`);
      }

      qc.invalidateQueries({ queryKey: ["my-albums"] });
      qc.invalidateQueries({ queryKey: ["my-songs"] });
      qc.invalidateQueries({ queryKey: ["artist-overview"] });

      // If there are invitation links, show them in the success screen
      if (albumLabelLink) {
        setDone(`💿 Album "${title}" uploaded successfully!`);
      } else {
        clearSessionStorage();
        // Redirect to album edit page to review and submit for approval
        navigate({ to: "/albums/$id/edit", params: { id: album.id } });
      }
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
      toast.error(msg);
      setUploadStates((prev) =>
        prev.map((it) =>
          it.stage === "uploading" || it.stage === "saving"
            ? { ...it, stage: "error", errorMsg: msg }
            : it,
        ),
      );
    } finally {
      setBusy(false);
      busyRef.current = false;
    }
  }

  if (done || featureInviteLink.length > 0 || labelInviteLink) {
    return (
      <div className="bg-card border border-border rounded-2xl p-8 text-center space-y-6">
        <p className="text-lg font-semibold">✓ {done || "Upload Complete!"}</p>

        {featureInviteLink.length > 0 && (
          <div className="rounded-xl border border-border bg-secondary/30 p-4 space-y-3">
            <p className="text-sm font-medium">
              🎤 Featured Artist Invitation{featureInviteLink.length > 1 ? "s" : ""}
            </p>
            <p className="text-xs text-muted-foreground">
              Copy{" "}
              {featureInviteLink.length > 1 ? "these registration links" : "this registration link"}{" "}
              and send {featureInviteLink.length > 1 ? "them" : "it"} to the featured artist via
              email or messaging app.
            </p>
            {featureInviteLink.map((link) => (
              <div key={link} className="flex gap-2">
                <input
                  type="text"
                  readOnly
                  value={link}
                  className="flex-1 px-3 py-2 rounded-lg bg-secondary border border-border text-sm"
                />
                <button
                  onClick={async () => {
                    if (await copyTextToClipboard(link)) {
                      toast.success("Link copied to clipboard!");
                    } else {
                      toast.error("Copy isn't available on this device");
                    }
                  }}
                  className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-semibold cursor-pointer hover:brightness-110 transition flex items-center gap-2"
                >
                  <Copy className="size-4" /> Copy
                </button>
              </div>
            ))}
          </div>
        )}

        {labelInviteLink && (
          <div className="rounded-xl border border-border bg-secondary/30 p-4 space-y-3">
            <p className="text-sm font-medium">🏷️ Label Invitation</p>
            <p className="text-xs text-muted-foreground">
              Copy this registration link and send it to the label via email or messaging app.
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                value={labelInviteLink}
                className="flex-1 px-3 py-2 rounded-lg bg-secondary border border-border text-sm"
              />
              <button
                onClick={async () => {
                  if (await copyTextToClipboard(labelInviteLink)) {
                    toast.success("Link copied to clipboard!");
                  } else {
                    toast.error("Copy isn't available on this device");
                  }
                }}
                className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-semibold cursor-pointer hover:brightness-110 transition flex items-center gap-2"
              >
                <Copy className="size-4" /> Copy
              </button>
            </div>
          </div>
        )}

        <div className="flex justify-center gap-3">
          <button
            onClick={() => navigate({ to: "/artist-dashboard" })}
            className="px-4 py-2 rounded-full bg-primary text-primary-foreground text-sm font-semibold cursor-pointer"
          >
            Go to Artist Portal
          </button>
          <button
            onClick={() => {
              setDone(null);
              setFeatureInviteLink([]);
              setLabelInviteLink(null);
              clearSessionStorage();
              setStep(1);
              setTitle("");
              setDescription("");
              setGenre("");
              setReleaseDate("");
              setHasFeature(false);
              setHasLabel(false);
              setFeatureEmail("");
              setFeatureNameInput("");
              setLabelEmailInput("");
              setLabelNameInput("");
              setCoverSync(null);
              setTracks([]);
              setTier("paid");
              setPrice(SINGLE_MIN);
              setFeeAgreed(false);
              setBusy(false);
              setError(null);
              setUploadStates([]);
              setOverallProgress(0);
              setCurrentStageText("");
              dragSrcIndex.current = null;
              setArtistSearch("");
              setArtistResults([]);
              setPickedFeatureArtist(null);
              setFeatureSplit(0);
              setLabelSearch("");
              setLabelResults([]);
              setPickedLabel(null);
              sessionStorage.removeItem("upload-wizard-featureEmail");
              sessionStorage.removeItem("upload-wizard-featureName");
              sessionStorage.removeItem("upload-wizard-featureArtistId");
              sessionStorage.removeItem("upload-wizard-featureSplit");
              sessionStorage.removeItem("upload-wizard-labelEmail");
              sessionStorage.removeItem("upload-wizard-labelName");
              sessionStorage.removeItem("upload-wizard-labelId");
            }}
            className="px-4 py-2 rounded-full bg-secondary border border-border text-sm font-semibold cursor-pointer"
          >
            Upload another
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (step === 1) {
          setStep(2);
          return;
        }
        if (step === 2) {
          if (!title.trim()) {
            setError(`${mode === "album" ? "Album" : "Song"} title is required`);
            return;
          }
          if (tracks.length === 0) {
            setError("Please choose at least one audio file");
            return;
          }
          setError(null);
          setStep(3);
          return;
        }
        void submit();
      }}
    >
      {/* Stepper */}
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {[1, 2, 3].map((n) => (
          <div key={n} className="flex items-center gap-2">
            <span
              className={`size-6 rounded-full inline-flex items-center justify-center text-xs font-semibold ${
                step >= n ? "bg-primary text-primary-foreground" : "bg-muted"
              }`}
            >
              {n}
            </span>
            <span className={step === n ? "text-foreground font-medium" : ""}>
              {n === 1 ? "Type" : n === 2 ? "Files" : "Pricing"}
            </span>
            {n < 3 && <span className="mx-2">→</span>}
          </div>
        ))}
      </div>

      {/* Step 1: pick type */}
      {step === 1 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {(["single", "album"] as UploadMode[]).map((m) => (
            <button
              type="button"
              key={m}
              onClick={() => switchMode(m)}
              className={`text-left p-6 rounded-2xl border-2 transition-colors ${
                mode === m
                  ? "border-primary bg-primary/5"
                  : "border-border bg-card hover:border-primary/50"
              }`}
            >
              <div className="flex items-center gap-3 mb-2">
                {m === "single" ? <Upload className="size-5" /> : <FolderPlus className="size-5" />}
                <h3 className="font-semibold">{m === "single" ? "Single Song" : "Album"}</h3>
              </div>
              <p className="text-xs text-muted-foreground">
                {m === "single"
                  ? `One track. Free (K${FREE_SONG_FEE} fee) or K${SINGLE_MIN}–K${SINGLE_MAX}.`
                  : `Multi-track release. Priced K${ALBUM_MIN}–K${ALBUM_MAX}.`}
              </p>
            </button>
          ))}
          <div className="sm:col-span-2 flex justify-end">
            <button
              type="submit"
              className="px-4 py-2 rounded-full bg-primary text-primary-foreground text-sm font-semibold"
            >
              Next →
            </button>
          </div>
        </div>
      )}

      {/* Step 2: files + metadata */}
      {step === 2 && (
        <div className="bg-card border border-border rounded-2xl p-6 space-y-4">
          <label className="block text-sm font-medium" htmlFor="upload-title">
            {mode === "album" ? "Album title" : "Song title"}
            <input
              id="upload-title"
              required
              placeholder={mode === "album" ? "Enter your album title" : "Enter your song title"}
              className="mt-1 w-full px-3 py-2 rounded-lg bg-secondary border border-border"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm font-medium">
              Genre <span className="font-normal text-muted-foreground">(optional)</span>
              <GenreSelect value={genre} onChange={(v) => setGenre(v)} />
            </label>
            <label className="block text-sm font-medium">
              Release Date <span className="font-normal text-muted-foreground">(optional)</span>
              <input
                type="date"
                className="mt-1 w-full px-3 py-2 rounded-lg bg-secondary border border-border text-sm"
                value={releaseDate}
                onChange={(e) => setReleaseDate(e.target.value)}
              />
            </label>
            {mode === "album" && (
              <label className="block text-sm font-medium col-span-2">
                Description <span className="font-normal text-muted-foreground">(optional)</span>
                <input
                  placeholder="Tell listeners about this album"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-secondary border border-border text-sm"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
            )}
          </div>

          {/* Feature and Label */}
          <div className="grid grid-cols-2 gap-3">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={hasFeature}
                onChange={(e) => setHasFeature(e.target.checked)}
                className="rounded border-border"
              />
              <span>Has Feature</span>
            </label>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={hasLabel}
                onChange={(e) => setHasLabel(e.target.checked)}
                className="rounded border-border"
              />
              <span>Has Label</span>
            </label>
          </div>

          {hasFeature && (
            <div className="rounded-xl border border-border bg-secondary/30 p-4 space-y-3">
              <p className="text-sm font-medium">Feature Artist Details</p>
              <p className="text-xs text-muted-foreground">
                Already on Wesu? Search and add them directly — no email needed. They confirm the
                split in their Collabs inbox.
              </p>
              {pickedFeatureArtist ? (
                <div className="flex items-center justify-between gap-2 rounded-lg bg-primary/10 border border-primary/20 px-3 py-2">
                  <span className="text-sm font-medium truncate">{pickedFeatureArtist.name}</span>
                  <button
                    type="button"
                    onClick={clearPickedFeatureArtist}
                    className="text-xs text-muted-foreground hover:text-foreground shrink-0"
                  >
                    Change
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Search registered artist by name"
                      className="flex-1 px-3 py-2 rounded-lg bg-secondary border border-border text-sm"
                      value={artistSearch}
                      onChange={(e) => setArtistSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void searchRegisteredArtists();
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => void searchRegisteredArtists()}
                      className="px-4 py-2 rounded-full bg-secondary border border-border text-sm"
                    >
                      Search
                    </button>
                  </div>
                  {artistResults.length > 0 && (
                    <ul className="space-y-1">
                      {artistResults.map((a) => (
                        <li
                          key={a.id}
                          className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 hover:bg-white/5 text-sm"
                        >
                          <span className="truncate">{a.name}</span>
                          <button
                            type="button"
                            onClick={() => pickFeatureArtist(a)}
                            className="text-xs px-3 py-1 rounded-full bg-primary text-primary-foreground shrink-0"
                          >
                            Add
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
              <div>
                <label className="block text-xs text-muted-foreground mb-1">
                  Their payment share (% of this song)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  placeholder="0"
                  className="w-full px-3 py-2 rounded-lg bg-secondary border border-border text-sm"
                  value={featureSplit}
                  onChange={(e) => {
                    const v = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                    setFeatureSplit(v);
                    sessionStorage.setItem("upload-wizard-featureSplit", String(v));
                  }}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                If the featured artist is not yet registered on Wesu, enter their email to send them
                a registration link instead.
              </p>
              <input
                type="email"
                placeholder="Featured artist's email (if not registered)"
                className="w-full px-3 py-2 rounded-lg bg-secondary border border-border text-sm"
                value={featureEmail}
                onChange={(e) => {
                  setFeatureEmail(e.target.value);
                  sessionStorage.setItem("upload-wizard-featureEmail", e.target.value);
                }}
              />
              <input
                type="text"
                placeholder="Featured artist's name (optional)"
                className="w-full px-3 py-2 rounded-lg bg-secondary border border-border text-sm"
                value={featureNameInput}
                onChange={(e) => {
                  setFeatureNameInput(e.target.value);
                  sessionStorage.setItem("upload-wizard-featureName", e.target.value);
                }}
              />
            </div>
          )}

          {hasLabel && (
            <div className="rounded-xl border border-border bg-secondary/30 p-4 space-y-3">
              <p className="text-sm font-medium">Label Details</p>
              <p className="text-xs text-muted-foreground">
                Already on Wesu? Search and pick the label — they approve the release in their
                dashboard (money only routes after their approval).
              </p>
              {pickedLabel ? (
                <div className="flex items-center justify-between gap-2 rounded-lg bg-primary/10 border border-primary/20 px-3 py-2">
                  <span className="text-sm font-medium truncate">{pickedLabel.name}</span>
                  <button
                    type="button"
                    onClick={clearPickedLabel}
                    className="text-xs text-muted-foreground hover:text-foreground shrink-0"
                  >
                    Change
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Search registered label by name"
                      className="flex-1 px-3 py-2 rounded-lg bg-secondary border border-border text-sm"
                      value={labelSearch}
                      onChange={(e) => setLabelSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void searchRegisteredLabels();
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => void searchRegisteredLabels()}
                      className="px-4 py-2 rounded-full bg-secondary border border-border text-sm"
                    >
                      Search
                    </button>
                  </div>
                  {labelResults.length > 0 && (
                    <ul className="space-y-1">
                      {labelResults.map((l) => (
                        <li
                          key={l.id}
                          className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 hover:bg-white/5 text-sm"
                        >
                          <span className="truncate">{l.name}</span>
                          <button
                            type="button"
                            onClick={() => pickLabel(l)}
                            className="text-xs px-3 py-1 rounded-full bg-primary text-primary-foreground shrink-0"
                          >
                            Add
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
              <p className="text-xs text-muted-foreground">
                If the label is not yet registered on Wesu, enter their email to send them a
                registration link instead.
              </p>
              <input
                type="email"
                placeholder="Label's email (if not registered)"
                className="w-full px-3 py-2 rounded-lg bg-secondary border border-border text-sm"
                value={labelEmailInput}
                onChange={(e) => {
                  setLabelEmailInput(e.target.value);
                  sessionStorage.setItem("upload-wizard-labelEmail", e.target.value);
                }}
              />
              <input
                type="text"
                placeholder="Label's name (optional)"
                className="w-full px-3 py-2 rounded-lg bg-secondary border border-border text-sm"
                value={labelNameInput}
                onChange={(e) => {
                  setLabelNameInput(e.target.value);
                  sessionStorage.setItem("upload-wizard-labelName", e.target.value);
                }}
              />
            </div>
          )}

          <div className="rounded-xl border border-border bg-secondary/30 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold">
                  Cover art{" "}
                  <span className="font-normal text-primary">
                    (required {mode === "album" ? "for the album" : "for the release"})
                  </span>
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  JPG, PNG, or WEBP · max 10MB · shown on every shelf and player screen
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label
                  htmlFor="upload-cover"
                  className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground cursor-pointer hover:brightness-110 transition"
                >
                  <ImagePlus className="size-4" />
                  {cover ? "Change cover art" : "Upload cover art"}
                </label>
                {cover && (
                  <button
                    type="button"
                    onClick={() => {
                      setCoverSync(null);
                      if (coverInputRef.current) coverInputRef.current.value = "";
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-accent transition"
                  >
                    <X className="size-3.5" /> Remove
                  </button>
                )}
              </div>
            </div>
            <input
              id="upload-cover"
              ref={coverInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(e) => {
                setCoverFile(e.target.files?.[0]);
                // Allow re-selecting the same file (e.g. after Remove).
                e.target.value = "";
              }}
            />
            {cover && <p className="mt-3 truncate text-xs text-primary">Selected: {cover.name}</p>}
          </div>

          {/* ── Audio file area ── */}
          {mode === "single" ? (
            /* Single-song: plain drop zone */
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                addAudioFiles(e.dataTransfer.files, true);
              }}
              className="border-2 border-dashed border-border rounded-xl p-8 text-center bg-secondary/30 hover:border-primary/60 hover:bg-primary/5 transition"
            >
              <FileAudio className="size-8 mx-auto mb-2 text-primary" />
              <p className="text-sm font-semibold">
                {tracks.length > 0 ? tracks[0].file.name : "Choose audio file"}
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                Drop an audio file here, or use the button below
              </p>
              <button
                type="button"
                onClick={() => audioInputRef.current?.click()}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:brightness-110 transition"
              >
                <Upload className="size-4" />
                {tracks.length > 0 ? "Change file" : "Browse audio files"}
              </button>
              <input
                id="upload-audio"
                ref={audioInputRef}
                type="file"
                accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/aac,audio/flac,audio/ogg,audio/opus"
                className="sr-only"
                onChange={(e) => {
                  addAudioFiles(e.target.files ?? [], true);
                  // Allow re-selecting the same file(s).
                  e.target.value = "";
                }}
              />
            </div>
          ) : (
            /* Album: add one-at-a-time OR bulk + drag-to-reorder list */
            <div className="space-y-3">
              {/* Add buttons */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold flex items-center gap-1.5">
                    <ListOrdered className="size-4 text-primary" />
                    Tracklist Order
                    {tracks.length > 0
                      ? ` (${tracks.length} song${tracks.length > 1 ? "s" : ""})`
                      : ""}
                  </p>
                </div>
                {/* Single add */}
                <button
                  type="button"
                  onClick={() => singleAudioInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-medium hover:bg-accent transition cursor-pointer"
                >
                  <Plus className="size-3.5" /> Add song
                </button>
                {/* Bulk add */}
                <button
                  type="button"
                  onClick={() => audioInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary text-primary-foreground px-3 py-1.5 text-xs font-semibold hover:brightness-110 transition cursor-pointer"
                >
                  <Upload className="size-3.5" /> Add multiple
                </button>
                {/* hidden inputs */}
                <input
                  ref={singleAudioInputRef}
                  type="file"
                  accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/aac,audio/flac,audio/ogg,audio/opus"
                  className="sr-only"
                  onChange={(e) => {
                    addAudioFiles(e.target.files ?? []);
                    e.target.value = "";
                  }}
                />
                <input
                  id="upload-audio"
                  ref={audioInputRef}
                  type="file"
                  accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/aac,audio/flac,audio/ogg,audio/opus"
                  multiple
                  className="sr-only"
                  onChange={(e) => {
                    addAudioFiles(e.target.files ?? []);
                    e.target.value = "";
                  }}
                />
              </div>

              {tracks.length > 0 && (
                <div className="text-xs text-muted-foreground bg-secondary/40 border border-border/60 rounded-xl px-3.5 py-2.5 flex items-center gap-2">
                  <span className="text-primary font-bold">ℹ</span>
                  <span>
                    Tracks will appear on your album in this exact sequence. Use the{" "}
                    <strong>↑</strong> and <strong>↓</strong> arrow buttons or drag to arrange your
                    track order.
                  </span>
                </div>
              )}

              {tracks.length === 0 ? (
                /* Drop zone shown when empty */
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    addAudioFiles(e.dataTransfer.files);
                  }}
                  className="border-2 border-dashed border-border rounded-xl p-8 text-center bg-secondary/30 hover:border-primary/60 hover:bg-primary/5 transition"
                >
                  <FileAudio className="size-8 mx-auto mb-2 text-muted-foreground" />
                  <p className="text-sm text-muted-foreground">
                    Drop audio files here, or use the buttons above
                  </p>
                </div>
              ) : (
                /* Drag-to-reorder tracklist with Up/Down buttons */
                <ul className="space-y-2">
                  {tracks.map((entry, i) => (
                    <li
                      key={entry.id}
                      draggable
                      onDragStart={() => handleDragStart(i)}
                      onDragOver={(e) => handleDragOver(e, i)}
                      onDragEnd={handleDragEnd}
                      className="flex items-center gap-2 rounded-xl border border-border bg-secondary/40 p-2.5 group hover:border-primary/40 transition shadow-sm"
                    >
                      {/* Drag handle */}
                      <div
                        className="shrink-0 p-1 cursor-grab active:cursor-grabbing text-muted-foreground hover:text-foreground"
                        title="Drag to reorder"
                      >
                        <GripVertical className="size-4" />
                      </div>

                      {/* Track number badge */}
                      <span className="shrink-0 size-7 rounded-lg bg-secondary border border-border/80 flex items-center justify-center text-xs font-bold font-mono text-muted-foreground select-none">
                        #{i + 1}
                      </span>

                      {/* Move Up / Down controls */}
                      <div className="flex flex-col gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => moveTrack(i, -1)}
                          disabled={i === 0}
                          title="Move track up"
                          aria-label="Move track up"
                          className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-20 disabled:cursor-not-allowed transition cursor-pointer"
                        >
                          <ChevronUp className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveTrack(i, 1)}
                          disabled={i === tracks.length - 1}
                          title="Move track down"
                          aria-label="Move track down"
                          className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-20 disabled:cursor-not-allowed transition cursor-pointer"
                        >
                          <ChevronDown className="size-3.5" />
                        </button>
                      </div>

                      {/* Editable title */}
                      <input
                        type="text"
                        value={entry.title}
                        onChange={(e) =>
                          setTracks((prev) =>
                            prev.map((t, j) => (j === i ? { ...t, title: e.target.value } : t)),
                          )
                        }
                        onClick={(e) => e.stopPropagation()}
                        onDragStart={(e) => e.stopPropagation()}
                        placeholder="Track title"
                        className="flex-1 min-w-0 bg-background/60 border border-border/80 rounded-lg px-3 py-1.5 text-sm font-medium outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-colors"
                      />

                      {/* Filename & size hint */}
                      <span
                        className="hidden sm:block shrink-0 max-w-[130px] truncate text-xs text-muted-foreground font-mono"
                        title={`${entry.file.name} (${(entry.file.size / (1024 * 1024)).toFixed(1)} MB)`}
                      >
                        {(entry.file.size / (1024 * 1024)).toFixed(1)} MB
                      </span>

                      {/* Remove */}
                      <button
                        type="button"
                        onClick={() => setTracks((prev) => prev.filter((_, j) => j !== i))}
                        className="shrink-0 p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition cursor-pointer"
                        aria-label="Remove track"
                        title="Remove track"
                      >
                        <X className="size-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {/* Drop-on-existing-list */}
              {tracks.length > 0 && (
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    addAudioFiles(e.dataTransfer.files);
                  }}
                  className="rounded-lg border-2 border-dashed border-border py-3 text-center text-xs text-muted-foreground hover:border-primary/50 transition"
                >
                  Drop more files here to append
                </div>
              )}
            </div>
          )}

          {error && <p className="text-sm text-destructive">{error}</p>}

          <div className="flex justify-between">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="px-4 py-2 rounded-full bg-secondary border border-border text-sm"
            >
              ← Back
            </button>
            <button
              type="submit"
              disabled={!title.trim() || tracks.length === 0}
              className="px-5 py-2 rounded-full bg-primary text-primary-foreground text-sm font-semibold disabled:opacity-40"
            >
              Next →
            </button>
          </div>
        </div>
      )}

      {/* Step 3: pricing */}
      {step === 3 && (
        <div className="bg-card border border-border rounded-2xl p-6 space-y-4">
          {mode === "single" ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setTier("free")}
                  className={`p-4 rounded-xl border-2 text-left ${
                    tier === "free" ? "border-primary bg-primary/5" : "border-border"
                  }`}
                >
                  <p className="font-semibold text-sm">Free</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Listeners play free. You pay a K{FREE_SONG_FEE} maintenance fee on approval.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setTier("paid")}
                  className={`p-4 rounded-xl border-2 text-left ${
                    tier === "paid" ? "border-primary bg-primary/5" : "border-border"
                  }`}
                >
                  <p className="font-semibold text-sm">Paid</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    K{SINGLE_MIN}–K{SINGLE_MAX} per song. You earn on every purchase.
                  </p>
                </button>
              </div>
              {tier === "paid" && (
                <label className="block text-sm">
                  Price (ZMW)
                  <input
                    type="number"
                    min={SINGLE_MIN}
                    max={SINGLE_MAX}
                    step="1"
                    className="mt-1 w-full px-3 py-2 rounded-lg bg-secondary border border-border"
                    value={price}
                    onChange={(e) => setPrice(Number(e.target.value))}
                  />
                  <span className="text-xs text-muted-foreground">
                    Must be K{SINGLE_MIN}–K{SINGLE_MAX}
                  </span>
                </label>
              )}
              {tier === "free" && (
                <label className="flex items-start gap-2 text-sm bg-amber-500/10 border border-amber-500/30 rounded-lg p-3">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={feeAgreed}
                    onChange={(e) => setFeeAgreed(e.target.checked)}
                  />
                  <span>
                    I agree to pay the <strong>K{FREE_SONG_FEE}</strong> maintenance fee when this
                    free song is approved. You'll be billed via the Payouts tab.
                  </span>
                </label>
              )}
            </>
          ) : (
            <>
              <label className="block text-sm">
                Album price (ZMW)
                <input
                  type="number"
                  min={0}
                  max={ALBUM_MAX}
                  step="1"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-secondary border border-border"
                  value={price}
                  onChange={(e) => setPrice(Number(e.target.value))}
                />
                <span className="text-xs text-muted-foreground">
                  0 for free, or K{ALBUM_MIN}–K{ALBUM_MAX} for the whole album. Buyers who take a
                  single track off it pay an even share of this, between K{SINGLE_MIN} and K
                  {SINGLE_MAX}.
                </span>
              </label>
              {price === 0 && (
                <label className="flex items-start gap-2 text-sm bg-amber-500/10 border border-amber-500/30 rounded-lg p-3">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={feeAgreed}
                    onChange={(e) => setFeeAgreed(e.target.checked)}
                  />
                  <span>
                    I agree to pay the <strong>K{FREE_SONG_FEE}</strong> maintenance fee per track
                    when this free album is approved. You'll be billed via the Payouts tab.
                  </span>
                </label>
              )}
            </>
          )}

          {/* Active Upload Progress Panel */}
          {(busy || uploadStates.length > 0) && (
            <div className="bg-secondary/30 border border-primary/30 rounded-2xl p-5 space-y-4 shadow-md">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="size-9 rounded-full bg-primary/10 flex items-center justify-center text-primary shrink-0">
                    {busy ? (
                      <Loader2 className="size-5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="size-5 text-primary" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-semibold text-sm sm:text-base text-foreground truncate">
                      {mode === "album" ? "Uploading Album & Songs" : "Uploading Song"}
                    </h3>
                    <p className="text-xs text-muted-foreground truncate mt-0.5">
                      {currentStageText || "Please keep this tab open until all uploads complete."}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className="text-xl font-bold font-mono text-primary">
                    {overallProgress}%
                  </span>
                  <p className="text-[10px] text-muted-foreground uppercase tracking-wider font-semibold">
                    Total Progress
                  </p>
                </div>
              </div>

              {/* Overall Progress Bar */}
              <div className="w-full bg-secondary rounded-full h-2.5 overflow-hidden">
                <div
                  className="bg-primary h-2.5 rounded-full transition-all duration-300 ease-out"
                  style={{ width: `${overallProgress}%` }}
                />
              </div>

              {/* Itemized list of files / tracks */}
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {uploadStates.map((item) => (
                  <div
                    key={item.id}
                    className={`flex items-center justify-between p-3 rounded-xl border text-xs sm:text-sm transition-all ${
                      item.stage === "uploading"
                        ? "border-primary/50 bg-primary/5"
                        : item.stage === "done"
                          ? "border-border/60 bg-card/60 text-muted-foreground"
                          : item.stage === "error"
                            ? "border-destructive/50 bg-destructive/5 text-destructive"
                            : "border-border/40 bg-secondary/20 text-muted-foreground"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-3">
                      <div className="shrink-0">
                        {item.stage === "done" ? (
                          <CheckCircle2 className="size-4 text-primary" />
                        ) : item.stage === "uploading" ? (
                          <Loader2 className="size-4 text-primary animate-spin" />
                        ) : item.stage === "saving" ? (
                          <Loader2 className="size-4 text-primary animate-spin" />
                        ) : item.stage === "error" ? (
                          <AlertCircle className="size-4 text-destructive" />
                        ) : (
                          <Clock className="size-4 text-muted-foreground/60" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p
                          className={`truncate font-medium ${item.stage === "uploading" ? "text-foreground font-semibold" : ""}`}
                        >
                          {item.name}
                        </p>
                        {item.stage === "uploading" && (
                          <div className="w-full bg-secondary rounded-full h-1.5 mt-1.5 overflow-hidden">
                            <div
                              className="bg-primary h-1.5 rounded-full transition-all duration-150"
                              style={{ width: `${item.percent}%` }}
                            />
                          </div>
                        )}
                        {item.stage === "error" && item.errorMsg && (
                          <p className="text-xs text-destructive mt-0.5">{item.errorMsg}</p>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 text-right font-medium">
                      {item.stage === "done" && (
                        <span className="text-xs font-semibold text-primary px-2 py-0.5 rounded-full bg-primary/10">
                          Uploaded ✓
                        </span>
                      )}
                      {item.stage === "uploading" && (
                        <span className="text-xs font-mono font-bold text-primary">
                          {item.percent}%
                        </span>
                      )}
                      {item.stage === "saving" && (
                        <span className="text-xs text-muted-foreground animate-pulse">Saving…</span>
                      )}
                      {item.stage === "waiting" && (
                        <span className="text-xs text-muted-foreground">In queue</span>
                      )}
                      {item.stage === "error" && (
                        <span className="text-xs font-semibold text-destructive">Failed</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {error && <p className="text-sm text-destructive">{error}</p>}

          <div className="flex justify-between">
            <button
              type="button"
              disabled={busy}
              onClick={() => setStep(2)}
              className="px-4 py-2 rounded-full bg-secondary border border-border text-sm disabled:opacity-40"
            >
              ← Back
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2.5 rounded-full bg-primary text-primary-foreground font-semibold disabled:opacity-40 cursor-pointer"
            >
              {busy ? "Uploading…" : mode === "album" ? "Submit album" : "Submit song"}
            </button>
          </div>
        </div>
      )}
    </form>
  );
}

function PayoutTab() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const overviewFn = useServerFn(getMyArtistOverview);
  const requestFn = useServerFn(requestPayout);
  const listFn = useServerFn(listMyPayouts);
  const withdrawalFn = useServerFn(getWithdrawalConfig);
  const { data: overview } = useQuery({
    queryKey: ["artist-overview"],
    queryFn: () => overviewFn(),
    retry: false,
    enabled: !!user,
  });
  const { data: payouts } = useQuery({
    queryKey: ["my-payouts"],
    queryFn: () => listFn(),
    retry: false,
    enabled: !!user,
  });
  const { data: withdrawalConfig } = useQuery({
    queryKey: ["withdrawal-config"],
    queryFn: () => withdrawalFn(),
    retry: false,
  });
  const m = useMutation({
    mutationFn: requestFn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-payouts"] });
      toast.success("Payout request submitted successfully");
    },
    onError: (error) => {
      toast.error(`Failed to request payout: ${error.message}`);
    },
  });
  // Authoritative balance from the server ledger (after commission + label
  // royalty). Recomputing it here from gross revenue disagreed with the value
  // requestPayout validates against, so the panel promised withdrawals the
  // server then refused.
  const balanceFn = useServerFn(getArtistAvailableBalanceFn);
  const { data: balanceData } = useQuery({
    queryKey: ["artist-available-balance"],
    queryFn: () => balanceFn(),
    retry: false,
    enabled: !!user,
  });
  const availableBalance = balanceData?.available ?? 0;
  const minWithdrawal = withdrawalConfig?.min_amount ?? 500;
  // Strictly over, matching requestPayout's own gate (`available <=
  // minWithdrawal` rejects). An exact-minimum balance must read as NOT
  // eligible here, otherwise the panel promises what the server refuses.
  const eligible = availableBalance > minWithdrawal;
  // Pre-fill once the real minimum is known (initialising from the 500
  // fallback froze a wrong figure into the form).
  const [form, setForm] = useState({
    amount: 0,
    method_code: "MTN_MOMO",
    destination: "",
  });
  useEffect(() => {
    if (withdrawalConfig?.min_amount && form.amount === 0) {
      setForm((f) => ({ ...f, amount: withdrawalConfig.min_amount }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [withdrawalConfig?.min_amount]);

  return (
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
          // Same shape check as the server: a typo'd MoMo number is money
          // sent nowhere. Bank details stay free-form.
          const mu = form.method_code.toUpperCase();
          const needsPhone = mu.includes("MOMO") || mu.includes("MONEY") || mu.includes("KWACHA");
          if (needsPhone) {
            const digits = form.destination.replace(/[^\d]/g, "");
            const normalized = digits.startsWith("260")
              ? digits
              : digits.startsWith("0")
                ? `260${digits.slice(1)}`
                : digits.length === 9
                  ? `260${digits}`
                  : digits;
            if (!/^260[579]\d{8}$/.test(normalized)) {
              toast.error("Enter a valid 10-digit Zambian mobile number");
              return;
            }
          }
          m.mutate({ data: form });
        }}
        className="bg-card border border-border rounded-2xl p-6 space-y-3"
      >
        <h3 className="font-semibold">Request payout</h3>
        <label className="block text-xs text-muted-foreground">
          Withdrawal amount (Minimum K{minWithdrawal})
          <input
            required
            type="number"
            min={minWithdrawal}
            step="1"
            placeholder={`Amount (min ${minWithdrawal})`}
            className="w-full px-3 py-2 mt-1 rounded-lg bg-secondary border border-border text-foreground"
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
          placeholder="Destination (phone / account number)"
          className="w-full px-3 py-2 rounded-lg bg-secondary border border-border"
          value={form.destination}
          onChange={(e) => setForm({ ...form, destination: e.target.value })}
        />
        {m.error ? <p className="text-sm text-destructive">{(m.error as Error).message}</p> : null}
        <button
          disabled={m.isPending || !eligible || form.amount < minWithdrawal}
          className="px-4 py-2 rounded-full bg-primary text-primary-foreground text-sm font-semibold disabled:opacity-40 cursor-pointer"
        >
          {m.isPending ? "Submitting..." : "Request Withdrawal"}
        </button>
      </form>
      <div className="bg-card border border-border rounded-2xl p-4">
        <h3 className="font-semibold mb-3">History</h3>
        {(payouts ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No requests yet.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {(payouts ?? []).map((p: any) => {
              const code = (p.method_code || "").toUpperCase();
              const label = code.includes("MTN")
                ? "MTN Mobile Money"
                : code.includes("AIRTEL")
                  ? "Airtel Money"
                  : code.includes("ZAMTEL")
                    ? "Zamtel Kwacha"
                    : code.includes("BANK")
                      ? "Bank Transfer"
                      : "Wesu+ Payment";
              return (
                <li key={p.id} className="flex justify-between items-center py-1">
                  <div>
                    <span className="font-medium text-foreground">
                      ZMW {Number(p.amount).toFixed(2)}
                    </span>
                    <span className="text-xs text-muted-foreground ml-2">• {label}</span>
                  </div>
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full capitalize ${
                      ["approved", "paid", "completed"].includes(p.status)
                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                        : p.status === "rejected"
                          ? "bg-destructive/15 text-destructive"
                          : "bg-yellow-500/15 text-yellow-600 dark:text-yellow-400"
                    }`}
                  >
                    {p.status}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
