import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

// A real named component: hooks must live in a function the linter recognises
// as a component (this file tripped rules-of-hooks as an inline arrow).
function SongsIndex() {
  return <Outlet />;
}

export const Route = createFileRoute("/songs")({
  head: () => ({ meta: [{ title: "Songs — Wesu+" }] }),
  // The bare /songs path redirects to Browse. This used to be a useEffect
  // navigate after mount: the server answered 200 with an empty shell, then
  // Browse's shelves loaded client-side behind a "Loading music…" screen for
  // seconds (route sweep: still loading at 4s, direct /browse is SSR-instant).
  // beforeLoad redirects on the server instead. Scoped to the exact path so
  // child routes like /songs/$id are unaffected.
  beforeLoad: ({ location }) => {
    if (location.pathname === "/songs" || location.pathname === "/songs/") {
      throw redirect({ to: "/browse", replace: true });
    }
  },
  // Render <Outlet /> so nested routes like /songs/$id are displayed.
  component: SongsIndex,
});
