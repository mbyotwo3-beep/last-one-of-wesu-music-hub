import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { NOINDEX_META } from "@/lib/seo";
import { routeErrorComponent } from "@/components/RouteError";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Bell, Check, Heart, User, Music } from "lucide-react";
import { RoleGate } from "@/components/RoleGate";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "sonner";
import { openExternalUrl, sameOriginAppPath } from "@/lib/external-url";
import { useEffect } from "react";
import { friendlyError } from "@/lib/friendly-error";

export const Route = createFileRoute("/notifications")({
  head: () => ({ meta: [NOINDEX_META, { title: "Notifications — Wesu+" }] }),
  component: () => (
    <RoleGate require="user">
      <Page />
    </RoleGate>
  ),
  errorComponent: routeErrorComponent(),
  notFoundComponent: () => <div className="p-12 text-center">Not found</div>,
});

function Page() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const {
    data: rows,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ["notifications", user?.id],
    queryFn: async () => {
      if (!user) return [];
      const { data } = await supabase
        .from("notifications")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(100);
      return data ?? [];
    },
    enabled: !!user,
    staleTime: 30_000,
  });

  const markRead = useMutation({
    mutationFn: async (id: string) => {
      if (!user) throw new Error("Sign in to manage notifications");
      const { error } = await supabase
        .from("notifications")
        .update({ read_at: new Date().toISOString() } as any)
        .eq("id", id)
        .eq("user_id", user.id);
      // Throw so failures roll back the optimistic update + toast instead
      // of silently looking successful.
      if (error) throw new Error(error.message);
    },
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ["notifications", user?.id] });
      const prev = qc.getQueryData<any[]>(["notifications", user?.id]) ?? [];
      const next = prev.map((n) => (n.id === id ? { ...n, read_at: new Date().toISOString() } : n));
      qc.setQueryData(["notifications", user?.id], next);
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(["notifications", user?.id], ctx.prev);
      toast.error("Failed to mark as read");
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["notifications", user?.id] });
    },
  });

  const markAllRead = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Sign in to manage notifications");
      const unreadIds = rows?.filter((n: any) => !n.read_at).map((n: any) => n.id) || [];
      if (unreadIds.length === 0) return;
      const { error } = await supabase
        .from("notifications")
        .update({ read_at: new Date().toISOString() } as any)
        .in("id", unreadIds)
        .eq("user_id", user.id);
      if (error) throw new Error(error.message);
    },
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: ["notifications", user?.id] });
      const prev = qc.getQueryData<any[]>(["notifications", user?.id]) ?? [];
      const next = prev.map((n) => ({ ...n, read_at: n.read_at || new Date().toISOString() }));
      qc.setQueryData(["notifications", user?.id], next);
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(["notifications", user?.id], ctx.prev);
      toast.error("Failed to mark all as read");
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["notifications", user?.id] });
      toast.success("All notifications marked as read");
    },
  });

  const getNotificationIcon = (type: string) => {
    switch (type) {
      case "like":
        return <Heart className="size-5 text-red-500 fill-red-500" />;
      case "follow":
        return <User className="size-5 text-primary" />;
      case "music":
        return <Music className="size-5 text-primary" />;
      default:
        return <Bell className="size-5 text-primary" />;
    }
  };

  // Allowlist for notification deep links: songs, albums, artists,
  // playlists. Anything else shows a toast instead of throwing or
  // landing on a blank route.
  const LINK_RE = /^\/(songs|albums|artists|playlists)(\/|$)/;

  const handleNotificationClick = (n: any) => {
    if (!n.read_at) {
      markRead.mutate(n.id);
    }
    if (n.link) {
      // SPA navigation for internal links — avoids full document reload
      // which wipes player queue / upload state. An absolute URL to the
      // app's own site is ALSO internal (link generators store the full
      // share URL); it resolves to its path, never to the browser.
      try {
        const selfPath = sameOriginAppPath(n.link);
        if (selfPath) {
          navigate({ to: selfPath as any });
        } else if (typeof n.link === "string" && LINK_RE.test(n.link)) {
          navigate({ to: n.link as any });
        } else if (typeof n.link === "string" && n.link.startsWith("http")) {
          void openExternalUrl(n.link);
        } else {
          toast.info("That item is no longer available");
        }
      } catch {
        toast.info("That item is no longer available");
      }
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-6 py-10">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <Bell className="size-6 text-primary" />
          <h1 className="text-3xl font-bold">Notifications</h1>
        </div>
        {rows && rows.some((n: any) => !n.read_at) && (
          <button
            onClick={() => markAllRead.mutate()}
            disabled={markAllRead.isPending}
            className="text-sm text-primary hover:underline disabled:opacity-50"
          >
            {markAllRead.isPending ? "Marking…" : "Mark all as read"}
          </button>
        )}
      </div>
      {isLoading ? (
        <p className="text-muted-foreground">Loading…</p>
      ) : isError ? (
        <div className="text-center py-16">
          <Bell className="size-12 mx-auto mb-4 opacity-40" />
          <p className="text-destructive mb-2">
            Couldn't load notifications
            {/* Was the raw error message, which leaked server internals. */}
            {friendlyError(error, "We couldn't load your notifications right now.")}
          </p>
          <button
            onClick={() => refetch()}
            className="px-5 py-2 rounded-full bg-primary text-primary-foreground text-sm font-semibold"
          >
            Try again
          </button>
        </div>
      ) : !rows || rows.length === 0 ? (
        <div className="text-center py-16 text-muted-foreground">
          <Bell className="size-12 mx-auto mb-4 opacity-40" />
          <p>You're all caught up.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {rows.map((n: any) => (
            <li
              key={n.id}
              onClick={() => handleNotificationClick(n)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  handleNotificationClick(n);
                }
              }}
              role="button"
              tabIndex={0}
              className={`p-4 rounded-xl border cursor-pointer transition-all hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-primary ${
                n.read_at ? "bg-card border-border" : "bg-primary/10 border-primary/20"
              }`}
            >
              <div className="flex items-start gap-4">
                <div className="shrink-0 mt-1">{getNotificationIcon(n.type)}</div>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-foreground">{n.title}</div>
                  {n.body && <p className="text-sm text-muted-foreground mt-1">{n.body}</p>}
                  <p className="text-xs text-muted-foreground mt-2">
                    {formatTimeAgo(new Date(n.created_at))}
                  </p>
                </div>
                {!n.read_at && (
                  <div className="shrink-0">
                    <div className="size-2 rounded-full bg-primary mt-2" />
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function formatTimeAgo(date: Date): string {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return "Just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString();
}
