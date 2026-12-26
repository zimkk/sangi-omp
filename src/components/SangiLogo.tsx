import React from "react";

interface VoxelSpec {
  gx: number;
  gy: number;
  gz: number;
  accent?: boolean;
  animClass?: string;
}

/**
 * Exact 30-degree isometric cube helper.
 * Center of cube top-center is projected from (gx, gy, gz).
 */
function renderIsoCube(
  v: VoxelSpec,
  cx: number,
  cy: number,
  u: number,
  key: string,
  monochrome = false
) {
  const dx = 0.8660254 * u;
  const dy = 0.5 * u;
  const x = cx + (v.gx - v.gy) * dx;
  const y = cy + (v.gx + v.gy) * dy - v.gz * u;

  // 6 outer vertices + center vertex of isometric cube
  const top = `${x},${y - u}`;
  const topRight = `${x + dx},${y - dy}`;
  const center = `${x},${y}`;
  const topLeft = `${x - dx},${y - dy}`;
  const bottomRight = `${x + dx},${y + dy}`;
  const bottom = `${x},${y + u}`;
  const bottomLeft = `${x - dx},${y + dy}`;

  const topFill = monochrome
    ? "currentColor"
    : v.accent
      ? "var(--brand-voxel-top)"
      : "var(--voxel-top)";
  const leftFill = monochrome
    ? "currentColor"
    : v.accent
      ? "var(--brand-voxel-left)"
      : "var(--voxel-left)";
  const rightFill = monochrome
    ? "currentColor"
    : v.accent
      ? "var(--brand-voxel-right)"
      : "var(--voxel-right)";

  return (
    <g key={key} className={v.animClass}>
      {/* Top face */}
      <polygon
        points={`${top} ${topRight} ${center} ${topLeft}`}
        fill={topFill}
        fillOpacity={monochrome ? 0.92 : 1}
        stroke="var(--voxel-stroke)"
        strokeWidth={u * 0.045}
        strokeLinejoin="round"
      />
      {/* Left face */}
      <polygon
        points={`${topLeft} ${center} ${bottom} ${bottomLeft}`}
        fill={leftFill}
        fillOpacity={monochrome ? 0.62 : 1}
        stroke="var(--voxel-stroke)"
        strokeWidth={u * 0.045}
        strokeLinejoin="round"
      />
      {/* Right face */}
      <polygon
        points={`${center} ${topRight} ${bottomRight} ${bottom}`}
        fill={rightFill}
        fillOpacity={monochrome ? 0.38 : 1}
        stroke="var(--voxel-stroke)"
        strokeWidth={u * 0.045}
        strokeLinejoin="round"
      />
    </g>
  );
}

// Painter's algorithm sorted back-to-front (gx + gy ascending, then gz ascending)
const LOGO_VOXELS: VoxelSpec[] = [
  { gx: 0, gy: 0, gz: 0, animClass: "sangi-vx-a" },
  { gx: 1, gy: 0, gz: 0, animClass: "sangi-vx-b" },
  { gx: 0, gy: 1, gz: 0, animClass: "sangi-vx-c" },
  { gx: 0, gy: 0, gz: 1, animClass: "sangi-vx-b" },
  { gx: 1, gy: 1, gz: 0, animClass: "sangi-vx-a" },
  { gx: 1, gy: 0, gz: 1, accent: true, animClass: "sangi-vx-core" },
  { gx: 0, gy: 1, gz: 1, animClass: "sangi-vx-c" },
];

export function SangiVoxelLogo({
  className = "h-5 w-5",
  animated = false,
  working = false,
}: {
  className?: string;
  /** Drifts gently. */
  animated?: boolean;
  /** Its blocks hop one after the other: something is going on. */
  working?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      className={`${className} ${working ? "sangi-voxel-working" : animated ? "sangi-voxel-animated" : ""}`}
      aria-hidden="true"
    >
      {LOGO_VOXELS.map((v, i) =>
        renderIsoCube(
          working
            ? { ...v, animClass: `sangi-hop sangi-hop-${i}` }
            : animated
              ? v
              : { ...v, animClass: undefined },
          32,
          36,
          12.5,
          `logo-v-${i}`
        )
      )}
    </svg>
  );
}

// Expanded isometric voxel lattice for the subtle looping chat watermark
const WATERMARK_VOXELS: VoxelSpec[] = [
  { gx: -1, gy: -1, gz: 0, animClass: "sangi-wm-a" },
  { gx: 0, gy: -1, gz: 0, animClass: "sangi-wm-b" },
  { gx: -1, gy: 0, gz: 0, animClass: "sangi-wm-c" },
  { gx: 0, gy: 0, gz: 0, animClass: "sangi-wm-a" },
  { gx: 1, gy: -1, gz: 0, animClass: "sangi-wm-c" },
  { gx: -1, gy: 1, gz: 0, animClass: "sangi-wm-b" },
  { gx: 1, gy: 0, gz: 0, animClass: "sangi-wm-b" },
  { gx: 0, gy: 1, gz: 0, animClass: "sangi-wm-c" },
  { gx: 0, gy: 0, gz: 1, animClass: "sangi-wm-b" },
  { gx: 1, gy: 1, gz: 0, animClass: "sangi-wm-a" },
  { gx: 1, gy: 0, gz: 1, accent: true, animClass: "sangi-wm-core" },
  { gx: 0, gy: 1, gz: 1, animClass: "sangi-wm-c" },
  { gx: 0, gy: 0, gz: 2, accent: true, animClass: "sangi-wm-peak" },
];

export function VoxelWatermark({
  isStreaming = false,
  enabled = true,
  animated = true,
  intensity = "balanced",
}: {
  isStreaming?: boolean;
  enabled?: boolean;
  animated?: boolean;
  intensity?: "subtle" | "balanced" | "vivid";
}) {
  if (!enabled) return null;

  const baseOpacity =
    intensity === "subtle"
      ? isStreaming
        ? "opacity-[0.055]"
        : "opacity-[0.03]"
      : intensity === "vivid"
        ? isStreaming
          ? "opacity-[0.14]"
          : "opacity-[0.09]"
        : isStreaming
          ? "opacity-[0.095]"
          : "opacity-[0.055]";

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center overflow-hidden select-none"
    >
      {/* Ultra-subtle radial brand ambience */}
      <div
        className={`sangi-wm-aura absolute h-[420px] w-[420px] rounded-full transition-opacity duration-700 ${
          isStreaming ? "opacity-100" : intensity === "subtle" ? "opacity-30" : "opacity-55"
        }`}
        style={animated ? undefined : { animation: "none" }}
      />

      {/* Looping isometric voxel cluster watermark */}
      <svg
        viewBox="0 0 320 320"
        fill="none"
        className={`h-[340px] w-[340px] transition-all duration-700 ${baseOpacity} ${
          isStreaming && animated ? "sangi-wm-streaming" : ""
        }`}
      >
        {/* Subtle isometric ground blueprint lines */}
        <g stroke="currentColor" strokeOpacity="0.16" strokeWidth="0.75">
          <line x1="160" y1="62" x2="262" y2="121" />
          <line x1="160" y1="62" x2="58" y2="121" />
          <line x1="160" y1="268" x2="262" y2="209" />
          <line x1="160" y1="268" x2="58" y2="209" />
        </g>

        <g className="sangi-wm-orbit">
          {WATERMARK_VOXELS.map((v, i) =>
            renderIsoCube(
              animated ? v : { ...v, animClass: undefined },
              160,
              184,
              34,
              `wm-v-${i}`
            )
          )}
        </g>
      </svg>
    </div>
  );
}
