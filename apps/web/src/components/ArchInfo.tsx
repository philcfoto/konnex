"use client";
import { useEffect } from "react";

export type PageArch = { route: string; mode: "static" | "isr" | "dynamic" | "client"; data: string; cache: string; why: string };

/** Tells the architect view how the current page is built and served. */
export function ArchInfo(info: PageArch) {
  const key = JSON.stringify(info);
  useEffect(() => {
    (window as unknown as { __kxPage?: PageArch }).__kxPage = JSON.parse(key);
    window.dispatchEvent(new CustomEvent("kx:page", { detail: JSON.parse(key) }));
  }, [key]);
  return null;
}
