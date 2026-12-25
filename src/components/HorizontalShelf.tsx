import { ReactNode } from "react";
import { Link, type FileRouteTypes } from "@tanstack/react-router";

type AppRoute = FileRouteTypes["to"];

interface HorizontalShelfProps {
  title: string;
  children: ReactNode;
  // Plain route path ("/hot-tracks"). For filtered destinations pass
  // showAllSearch instead — TanStack Link cannot parse "?genre=" strings.
  showAllLink?: AppRoute;
  showAllSearch?: Record<string, string>;
}

export function HorizontalShelf({
  title,
  children,
  showAllLink,
  showAllSearch,
}: HorizontalShelfProps) {
  return (
    <div className="mb-8 [content-visibility:auto] [contain-intrinsic-size:auto_320px]">
      <div className="flex items-center justify-between mb-4 px-2">
        <h2 className="text-2xl font-bold tracking-tight text-foreground">{title}</h2>
        {showAllLink && (
          <Link
            to={showAllLink}
            {...(showAllSearch ? { search: showAllSearch as any } : {})}
            className="inline-flex min-h-11 items-center px-2 text-sm text-primary hover:text-primary/80 font-medium transition-colors"
          >
            See All
          </Link>
        )}
      </div>
      <div
        className="flex gap-4 overflow-x-auto pb-4 px-2 scrollbar-hide"
        tabIndex={0}
        role="region"
        aria-label={`${title} — scroll horizontally for more`}
      >
        {children}
      </div>
    </div>
  );
}
