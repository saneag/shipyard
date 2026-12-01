"use client";

import { useEffect } from "react";

const HIDE_AFTER_MS = 900;

// Marks whichever element is scrolling so its overlay scrollbar shows briefly.
export function ScrollbarController() {
  useEffect(() => {
    const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();
    const onScroll = (e: Event) => {
      const el = e.target instanceof Element ? e.target : document.documentElement;
      el.setAttribute("data-scrolling", "true");
      clearTimeout(timers.get(el));
      timers.set(
        el,
        setTimeout(() => el.setAttribute("data-scrolling", "false"), HIDE_AFTER_MS),
      );
    };
    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  }, []);
  return null;
}
