"use client";
import { useEffect, useState, type RefObject } from "react";
export function useSvgWidth(ref: RefObject<SVGSVGElement | null>, fallback: number) {
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([entry]) => { if (entry.contentRect.width) setWidth(entry.contentRect.width); });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
