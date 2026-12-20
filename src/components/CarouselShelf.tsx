import { useRef } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Music2 } from "lucide-react";
import { isNativeShell, openExternalUrl, sameOriginAppPath } from "@/lib/external-url";
import type { Carousel } from "@/lib/carousel.functions";

// CMS links are free text: internal paths ("/albums/...") must use SPA Link
// (a full <a> reload wipes player queue + upload state), external URLs use <a>.
// Unknown / malformed internal paths render as plain cards — passing them to
// <Link> would throw inside the router and crash the shelf. Absolute URLs to
// the app's own site count as internal too (admins paste the full share
// link) — they resolve to their path and navigate in the app.
const KNOWN_ROUTES = [
  "/albums/",
  "/artists/",
  "/songs/",
  "/playlists/",
  "/labels/",
  "/browse",
  "/search",
  "/library",
  "/liked-songs",
  "/hot-tracks",
  "/recently-added",
  "/",
];
function internalPath(url: string): string | null {
  const selfPath = sameOriginAppPath(url);
  if (selfPath) return selfPath;
  if (!url || !url.startsWith("/") || url.startsWith("//")) return null;
  return KNOWN_ROUTES.some((r) => (r === "/" ? url === "/" : url.startsWith(r))) ? url : null;
}

interface Props {
  carousel: Carousel;
}

/**
 * CarouselShelf — horizontal swipeable card row rendered on the homepage.
 * Section rows with image cards + title + link.
 */
export function CarouselShelf({ carousel }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);

  function scroll(dir: "left" | "right") {
    if (!scrollRef.current) return;
    const amount = scrollRef.current.clientWidth * 0.75;
    scrollRef.current.scrollBy({ left: dir === "left" ? -amount : amount, behavior: "smooth" });
  }

  if (!carousel.items || carousel.items.length === 0) return null;

  const seeAllPath = carousel.show_all_link ? internalPath(carousel.show_all_link) : null;

  return (
    <section className="mb-10">
      {/* Header row */}
      <div className="flex items-center justify-between mb-4 px-2">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">{carousel.title}</h2>
          {carousel.subtitle && (
            <p className="text-sm text-muted-foreground mt-0.5">{carousel.subtitle}</p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {/* Arrow buttons (desktop only) */}
          <button
            onClick={() => scroll("left")}
            aria-label="Scroll left"
            className="hidden md:flex size-11 items-center justify-center rounded-full bg-card border border-border text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            onClick={() => scroll("right")}
            aria-label="Scroll right"
            className="hidden md:flex size-11 items-center justify-center rounded-full bg-card border border-border text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
          >
            <ChevronRight className="size-4" />
          </button>
          {carousel.show_all_link &&
            (seeAllPath ? (
              <Link
                to={seeAllPath as any}
                className="text-sm text-primary hover:text-primary/80 font-medium transition-colors"
              >
                See All
              </Link>
            ) : (
              <a
                href={carousel.show_all_link}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  if (isNativeShell()) {
                    e.preventDefault();
                    void openExternalUrl(carousel.show_all_link!);
                  }
                }}
                className="text-sm text-primary hover:text-primary/80 font-medium transition-colors"
              >
                See All
              </a>
            ))}
        </div>
      </div>

      {/* Scrollable card row */}
      <div
        ref={scrollRef}
        className="flex gap-4 overflow-x-auto pb-3 px-2 scrollbar-hide snap-x snap-mandatory"
        style={{ scrollSnapType: "x mandatory" }}
      >
        {carousel.items.map((item) => {
          const href = item.link_url ?? "";
          const external = /^https?:\/\//i.test(href);
          const cardClass = "group flex-none w-36 md:w-44 snap-start cursor-pointer";
          const internal = internalPath(href);
          if (internal) {
            return (
              <Link key={item.id} to={internal as any} className={cardClass} aria-label={item.title}>
                <CarouselCard item={item} />
              </Link>
            );
          }
          if (external) {
            return (
              <a
                key={item.id}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  if (isNativeShell()) {
                    e.preventDefault();
                    void openExternalUrl(href);
                  }
                }}
                className={cardClass}
                aria-label={item.title}
              >
                <CarouselCard item={item} />
              </a>
            );
          }
          // Malformed CMS link: render the card with no link rather than
          // crashing the router (<Link>) or reloading into a 404 (<a>).
          return (
            <div key={item.id} className={cardClass} aria-label={item.title}>
              <CarouselCard item={item} />
            </div>
          );
        })}
      </div>
    </section>
  );
}

function CarouselCard({ item }: { item: NonNullable<Carousel["items"]>[number] }) {
  // CMS image values are free text. An absolute URL renders directly; a raw
  // storage path never does anything useful in an <img> — it resolves against
  // the site root and 404s — so those get the placeholder, not a broken img.
  const isUsableImage =
    typeof item.image_url === "string" && /^(https?:|data:|blob:)/i.test(item.image_url);
  return (
    <>
      {/* Card image */}
      <div className="relative w-full aspect-square rounded-xl overflow-hidden bg-card ring-1 ring-white/5 mb-2.5 shadow-md group-hover:ring-primary/40 transition-all group-hover:scale-[1.03] duration-200">
        {isUsableImage ? (
          <img
            src={item.image_url}
            alt={item.title}
            className="w-full h-full object-cover"
            loading="lazy"
            onError={(e) => {
              // fallback gradient on broken image
              (e.target as HTMLImageElement).style.display = "none";
            }}
          />
        ) : (
          <div className="flex w-full h-full items-center justify-center">
            <Music2 className="size-5 text-muted-foreground opacity-70" />
          </div>
        )}
        {/* Play overlay on hover */}
        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
          <div className="w-10 h-10 rounded-full bg-primary flex items-center justify-center shadow-lg">
            <svg
              viewBox="0 0 24 24"
              fill="currentColor"
              className="w-5 h-5 text-primary-foreground ml-0.5"
            >
              <path d="M5 3l14 9-14 9V3z" />
            </svg>
          </div>
        </div>
      </div>

      {/* Card text */}
      <p className="text-sm font-semibold truncate group-hover:text-primary transition-colors">
        {item.title}
      </p>
      {item.subtitle && (
        <p className="text-xs text-muted-foreground truncate mt-0.5">{item.subtitle}</p>
      )}
    </>
  );
}
