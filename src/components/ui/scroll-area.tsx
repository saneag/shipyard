"use client";

import { useEffect, useRef, type ComponentProps } from "react";
import { cn } from "@/lib/utils";

const HIDE_AFTER_MS = 900;

// Overlay-style scrollbar: only visible while the user scrolls.
export function ScrollArea({ className, onScroll, ...props }: ComponentProps<"div">) {
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <div
      ref={ref}
      className={cn("scroll-overlay overflow-y-auto", className)}
      onScroll={(e) => {
        const el = ref.current;
        if (el) {
          el.dataset.scrolling = "true";
          clearTimeout(timer.current);
          timer.current = setTimeout(() => {
            el.dataset.scrolling = "false";
          }, HIDE_AFTER_MS);
        }
        onScroll?.(e);
      }}
      {...props}
    />
  );
}
