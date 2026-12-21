import { createFileRoute } from "@tanstack/react-router";
import { canonicalLink } from "@/lib/seo";
import { Navigate } from "@tanstack/react-router";

export const Route = createFileRoute("/recently-added")({
  head: () => ({ links: [canonicalLink("/new-music")], meta: [{ title: "Recently Added — Wesu+" }] }),
  component: () => <Navigate to="/new-music" replace />,
});
