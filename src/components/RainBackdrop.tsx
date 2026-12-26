"use client";

import React from "react";

/** Deterministic raindrop specs so SSR and client hydration match cleanly (zero Math.random). */
const DROPS = Array.from({ length: 28 }, (_, i) => ({
  id: i,
  left: `${(i * 3.7 + 1.2) % 100}%`,
  height: `${18 + (i % 4) * 7}px`,
  duration: `${1.35 + (i % 5) * 0.28}s`,
  delay: `${-((i * 0.37) % 2.2).toFixed(2)}s`,
  opacity: 0.22 + (i % 3) * 0.14,
}));

export function RainBackdrop({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {DROPS.map((d) => (
        <span
          key={d.id}
          className="rain-drop"
          style={{
            left: d.left,
            height: d.height,
            animationDuration: d.duration,
            animationDelay: d.delay,
            opacity: d.opacity,
          }}
        />
      ))}
    </div>
  );
}
