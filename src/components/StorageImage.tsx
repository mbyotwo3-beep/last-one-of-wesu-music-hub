import { useEffect, useRef, useState } from "react";
import { currentConnection, effectiveImageLoading } from "@/lib/network-conditions";
import { Music2 } from "lucide-react";
import {
  resolveImageUrl,
  peekImageUrl,
  invalidateImageUrl,
  type ImageBucket,
} from "@/lib/storage-url";
import { variantPath } from "@/lib/image-variants";

/** Run after first paint settles; never compete with LCP/signer batch. */
function deferIdle(fn: () => void) {
  if (typeof window !== "undefined" && "requestIdleCallback" in window) {
    (window as any).requestIdleCallback(fn, { timeout: 3000 });
  } else {
    setTimeout(fn, 1500);
  }
}

interface Props {
  bucket: ImageBucket;
  path?: string | null;
  alt: string;
  className?: string;
  loading?: "eager" | "lazy";
  onClick?: () => void;
  /**
   * Fade the picture in once it has decoded, instead of popping it into a
   * frame. Only meaningful inside CoverArt, which owns the surface the cover
   * fades in OVER — used bare it would push the fade against nothing.
   */
  fade?: boolean;
  width?: number;
  height?: number;
  sizes?: string;
}

/**
 * Renders an image stored in a private Supabase bucket by lazily signing the
 * URL on mount. On error (expired/invalid signed URL) it invalidates the
 * cache and re-signs once before falling back to the placeholder.
 */
export function StorageImage({ bucket, path, alt, className, loading: requestedLoading = "lazy", onClick, fade = false, width = 512, height = 512, sizes = "(max-width: 640px) 45vw, 220px" }: Props) {
  const loading = effectiveImageLoading(requestedLoading, currentConnection());
  const isAbsolute = !!path && /^(https?:|data:|blob:)/i.test(path);
  const path400 = path && !isAbsolute ? variantPath(path, 400) : path;
  const path800 = path && !isAbsolute ? variantPath(path, 800) : path;
  const cachedUrl = peekImageUrl(bucket, path400);
  const [url, setUrl] = useState<string | null>(cachedUrl);
  const [srcSet, setSrcSet] = useState<string | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [retried, setRetried] = useState(false);
  const [isLoading, setIsLoading] = useState(() => !cachedUrl && Boolean(path));
  // Fades only after the element reports a load. Seeded true when a cached URL
  // is already decoded-equivalent is NOT correct: setting 1 at once would pop.
  const [painted, setPainted] = useState(false);
  const identity = `${bucket}:${path ?? ""}`;
  const [seenIdentity, setSeenIdentity] = useState(identity);
  const generation = useRef(0);
  if (seenIdentity !== identity) {
    // Synchronous reset: never paint previous track cover under new title.
    setSeenIdentity(identity);
    setUrl(cachedUrl);
    setSrcSet(undefined);
    setFailed(false);
    setRetried(false);
    setPainted(false);
    setIsLoading(!cachedUrl && Boolean(path));
    generation.current += 1;
  }

  useEffect(() => {
    let cancel = false;
    setFailed(false);
    setRetried(false);

    if (!path) {
      setUrl(null);
      setIsLoading(false);
      return;
    }

    const cached = peekImageUrl(bucket, path400);
    if (cached) {
      setUrl(cached);
      setIsLoading(false);
      // 800w candidate for retina/large tiles, at idle only: resolving it
      // immediately doubled signer batch size and competed with LCP.
      if (path800 && path800 !== path400 && (requestedLoading === "eager" || sizes.includes("100vw"))) {
        deferIdle(() => {
          if (cancel) return;
          resolveImageUrl(bucket, path800).then((u800) => {
            if (!cancel && u800 && u800 !== cached) setSrcSet(`${cached} 400w, ${u800} 800w`);
          }).catch(() => {});
        });
      }
      return;
    }

    setIsLoading(true);
    // Paint on the w400 resolve alone. Gating first paint on BOTH variants
    // (Promise.all) made every cover wait for the slowest signer call and
    // doubled batch size (43 covers = 86 signs, overflowing the 100 cap
    // into a second serial batch). w800 upgrades srcSet in the background.
    resolveImageUrl(bucket, path400 as string)
      .then((u) => {
        if (cancel) return;
        setUrl(u);
        setIsLoading(false);
        if (u && path800 && path800 !== path400 && (requestedLoading === "eager" || sizes.includes("100vw"))) {
          deferIdle(() => {
            if (cancel) return;
            resolveImageUrl(bucket, path800)
              .then((u800) => {
                if (!cancel && u800 && u800 !== u) setSrcSet(`${u} 400w, ${u800} 800w`);
              })
              .catch(() => {});
          });
        }
      })
      .catch(() => {
        if (!cancel) {
          setUrl(null);
          setIsLoading(false);
        }
      });
    return () => {
      cancel = true;
    };
  }, [bucket, path, path400, path800]);

  const handleError = () => {
    if (retried || !path) {
      setFailed(true);
      setIsLoading(false);
      return;
    }
    setRetried(true);
    const gen = generation.current;
    const forIdentity = identity;
    invalidateImageUrl(bucket, path400);
    invalidateImageUrl(bucket, path800);
    setSrcSet(undefined);
    // Fall back to the original object: a variant must never blank a cover.
    resolveImageUrl(bucket, path)
      // Re-sign only — never append cache-busters, they invalidate the
      // R2 signature and guarantee a second failure.
      .then((u) => {
        if (generation.current !== gen || forIdentity !== `${bucket}:${path ?? ""}`) return;
        setUrl(u);
        if (!u) setFailed(true);
      })
      .catch(() => {
        if (generation.current !== gen) return;
        setFailed(true);
        setIsLoading(false);
      });
  };

  const handleLoad = () => {
    setIsLoading(false);
    setPainted(true);
  };

  if (isLoading) {
    return (
      <div
        className={`flex items-center justify-center bg-card animate-pulse ${className ?? ""}`}
        onClick={onClick}
      >
        <Music2 className="size-4 text-muted-foreground opacity-50" />
      </div>
    );
  }

  if (!url || failed) {
    // Graceful cover fallback: the title's initial on a flat surface
    // reads as intentional catalogue art, not a broken image.
    const initial = (alt || "").trim().charAt(0).toUpperCase();
    return (
      <div
        className={`flex items-center justify-center bg-secondary ${className ?? ""}`}
        onClick={onClick}
        aria-label={alt}
        role="img"
      >
        {initial ? (
          <span className="text-lg font-bold text-muted-foreground select-none">{initial}</span>
        ) : (
          <Music2 className="size-4 text-muted-foreground" />
        )}
      </div>
    );
  }
  return (
    <img
      src={url}
      srcSet={srcSet}
      sizes={srcSet ? sizes : undefined}
      alt={alt}
      className={`${className ?? ""} transition-opacity duration-300 ease-out`}
      style={fade ? { opacity: painted ? 1 : 0 } : undefined}
      loading={loading}
      width={width}
      height={height}
      decoding="async"
      fetchPriority={loading === "eager" ? "high" : "low"}
      onClick={onClick}
      onError={handleError}
      onLoad={handleLoad}
    />
  );
}
