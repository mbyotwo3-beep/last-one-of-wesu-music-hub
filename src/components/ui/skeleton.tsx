import { cn } from "@/lib/utils";

/** Decorative placeholder: hidden from AT; the page announces loading. */
function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div aria-hidden="true" className={cn("wesu-shimmer rounded-md bg-muted/30", className)} {...props} />
  );
}

export { Skeleton };
