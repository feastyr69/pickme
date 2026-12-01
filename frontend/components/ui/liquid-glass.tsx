"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type HTMLAttributes } from "react";

export type LiquidGlassProps = HTMLAttributes<HTMLDivElement> & {
  contentClassName?: string;
  radius?: number;
  bevelDepth?: number;
  scale?: number;
  aberration?: number;
  frost?: number;
  tint?: number;
};

type FilterState = { id: string; svg: string };

export function LiquidGlass({
  children,
  className = "",
  contentClassName,
  radius = 999,
  bevelDepth = 14,
  scale = 48,
  aberration = 4,
  frost = 0.4,
  tint = 0.12,
  style,
  ...rest
}: LiquidGlassProps) {
  const reactId = useId().replace(/:/g, "");
  const rootRef = useRef<HTMLDivElement>(null);
  const blobRef = useRef<string | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [filter, setFilter] = useState<FilterState | null>(null);
  const [mode, setMode] = useState<"pending" | "simple" | "opaque">("pending");

  useEffect(() => {
    if (prefersReducedTransparency()) setMode("opaque");
    else if (isSafariLike() || !supportsUrlBackdropFilter()) setMode("simple");
  }, []);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || mode !== "pending") return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const box = entry.borderBoxSize?.[0];
      setSize({
        w: Math.max(1, Math.round(box?.inlineSize ?? entry.contentRect.width)),
        h: Math.max(1, Math.round(box?.blockSize ?? entry.contentRect.height)),
      });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [mode]);

  useEffect(() => {
    if (mode !== "pending" || size.w <= 1 || size.h <= 1) return;
    let cancelled = false;
    let nextUrl: string | null = null;
    void createDisplacementMap({
      width: size.w,
      height: size.h,
      radius: Math.min(radius, size.w / 2, size.h / 2),
      bevelDepth: Math.min(bevelDepth, Math.min(size.w, size.h) / 2),
      dpr: Math.min(window.devicePixelRatio || 1, 2),
    }).then(async (url) => {
      nextUrl = url;
      await decodeImage(url);
      if (cancelled) {
        URL.revokeObjectURL(url);
        return;
      }
      if (blobRef.current) URL.revokeObjectURL(blobRef.current);
      blobRef.current = url;
      const id = `lg-${reactId}-${size.w}x${size.h}-${Date.now().toString(36)}`;
      setFilter({ id, svg: buildFilterSvg({ id, mapUrl: url, width: size.w, height: size.h, scale, aberration, frost }) });
    }).catch(() => setMode("simple"));
    return () => {
      cancelled = true;
      if (nextUrl && blobRef.current !== nextUrl) URL.revokeObjectURL(nextUrl);
    };
  }, [mode, size.w, size.h, radius, bevelDepth, scale, aberration, frost, reactId]);

  useEffect(() => () => {
    if (blobRef.current) URL.revokeObjectURL(blobRef.current);
  }, []);

  const backdrop = mode === "opaque" ? "none" : mode === "simple"
    ? "blur(20px) saturate(1.4)"
    : filter ? `url(#${filter.id}) blur(0.5px) saturate(1.85) brightness(1.02)` : "blur(10px) saturate(1.6) brightness(1.04)";

  return (
    <div
      ref={rootRef}
      data-refract={mode === "pending" && filter ? "true" : "false"}
      data-glass-mode={mode}
      className={`relative isolate overflow-hidden ${className}`}
      style={{
        borderRadius: radius,
        backgroundColor:
          mode === "pending"
            ? `rgb(255 255 255 / ${tint})`
            : mode === "simple"
              ? "rgb(255 255 255 / 0.38)"
              : "rgb(255 255 255 / 0.96)",
        backdropFilter: backdrop,
        WebkitBackdropFilter: backdrop,
        ...style,
      } as CSSProperties}
      {...rest}
    >
      {filter && <span key={filter.id} aria-hidden className="pointer-events-none absolute size-0 overflow-hidden" dangerouslySetInnerHTML={{ __html: filter.svg }} />}
      <div className="relative z-[1]">
        {contentClassName ? <div className={contentClassName}>{children}</div> : children}
      </div>
    </div>
  );
}

function prefersReducedTransparency() {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-transparency: reduce)").matches;
}
function isSafariLike() {
  if (typeof navigator === "undefined") return false;
  return /Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Edg|OPR/.test(navigator.userAgent);
}
function supportsUrlBackdropFilter() {
  return typeof CSS !== "undefined" && !!CSS.supports && (CSS.supports("backdrop-filter", "url(#x)") || CSS.supports("-webkit-backdrop-filter", "url(#x)"));
}

type MapOptions = { width: number; height: number; radius: number; bevelDepth: number; dpr: number };
function roundedBoxDistance(x: number, y: number, halfW: number, halfH: number, radius: number) {
  const qx = Math.abs(x) - halfW + radius;
  const qy = Math.abs(y) - halfH + radius;
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - radius;
}
function bend(depth: number) {
  const u = 1 - Math.max(0, Math.min(1, depth));
  const denominator = (1 - u ** 4) ** 0.75;
  if (denominator < 1e-6) return 0;
  const theta = Math.atan(Math.min(u ** 3 / denominator, 8));
  const transmitted = Math.sin(theta) / 1.5;
  return transmitted >= 1 ? Math.sin(theta) : Math.sin(theta - Math.asin(transmitted));
}
async function createDisplacementMap(options: MapOptions) {
  const { width, height, radius, bevelDepth, dpr } = options;
  const w = Math.max(1, Math.round(width * dpr));
  const h = Math.max(1, Math.round(height * dpr));
  const halfW = w / 2;
  const halfH = h / 2;
  const r = Math.min(radius * dpr, halfW, halfH);
  const bevel = Math.max(1, bevelDepth * dpr);
  const tableSize = Math.max(1, Math.ceil(bevel));
  const phi = new Float32Array(tableSize + 1);
  for (let i = 1; i <= tableSize; i++) phi[i] = phi[i - 1] + bend(i / tableSize);
  const field = new Float32Array(w * h);
  const getPhi = (distance: number) => {
    const d = Math.max(0, Math.min(tableSize, distance));
    const i = Math.floor(d);
    return phi[i] * (1 - (d - i)) + phi[Math.min(tableSize, i + 1)] * (d - i);
  };
  const distanceAt = (x: number, y: number) => roundedBoxDistance(x - halfW + 0.5, y - halfH + 0.5, halfW, halfH, r);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = distanceAt(x, y);
    if (d <= 0) field[y * w + x] = getPhi(Math.min(bevel, -d));
  }
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const d = distanceAt(x, y);
    if (d > 0) { data[i] = data[i + 1] = data[i + 2] = 128; data[i + 3] = 0; continue; }
    const x0 = Math.max(0, x - 1), x1 = Math.min(w - 1, x + 1);
    const y0 = Math.max(0, y - 1), y1 = Math.min(h - 1, y + 1);
    const dx = (field[y * w + x1] - field[y * w + x0]) / Math.max(1, x1 - x0);
    const dy = (field[y1 * w + x] - field[y0 * w + x]) / Math.max(1, y1 - y0);
    data[i] = 128 + Math.max(-1, Math.min(1, dx * 1.35)) * 127;
    data[i + 1] = 128 + Math.max(-1, Math.min(1, dy * 1.35)) * 127;
    const gx = distanceAt(x + 1, y) - distanceAt(x - 1, y);
    const gy = distanceAt(x, y + 1) - distanceAt(x, y - 1);
    const len = Math.hypot(gx, gy) || 1;
    const dot = (gx / len) * -0.543 - (gy / len) * 0.84;
    data[i + 2] = Math.round((d >= -bevel ? (Math.max(0, dot) + Math.max(0, -dot) * 0.35) * (1 - Math.min(1, -d / bevel)) : 0) * 255);
    data[i + 3] = 255;
  }
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("2d context unavailable");
  context.putImageData(new ImageData(data, w, h), 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not encode displacement map");
  return URL.createObjectURL(blob);
}
function decodeImage(src: string) {
  return new Promise<void>((resolve) => { const image = new Image(); image.onload = image.onerror = () => resolve(); image.src = src; });
}
function buildFilterSvg({ id, mapUrl, width, height, scale, aberration, frost }: { id: string; mapUrl: string; width: number; height: number; scale: number; aberration: number; frost: number }) {
  const pad = Math.ceil(scale + aberration + 4);
  const px = (pad / width) * 100, py = (pad / height) * 100;
  const region = `x="-${px.toFixed(3)}%" y="-${py.toFixed(3)}%" width="${(100 + 2 * px).toFixed(3)}%" height="${(100 + 2 * py).toFixed(3)}%"`;
  const map = `<feImage href="${mapUrl}" xlink:href="${mapUrl}" x="0" y="0" width="${width}" height="${height}" result="map" preserveAspectRatio="none"/>`;
  const displace = (amount: number, result: string) => `<feDisplacementMap in="SourceGraphic" in2="map" scale="${amount}" xChannelSelector="R" yChannelSelector="G" result="${result}"/>`;
  const body = aberration <= 0 ? displace(scale, "rgb") : `${displace(scale + aberration, "redInput")}<feColorMatrix in="redInput" type="matrix" values="1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0" result="red"/>${displace(scale, "greenInput")}<feColorMatrix in="greenInput" type="matrix" values="0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0" result="green"/>${displace(Math.max(0, scale - aberration), "blueInput")}<feColorMatrix in="blueInput" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0" result="blue"/><feBlend in="red" in2="green" mode="screen" result="rg"/><feBlend in="rg" in2="blue" mode="screen" result="rgb"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="0" height="0" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden"><filter id="${id}" color-interpolation-filters="sRGB" ${region}>${map}${body}<feGaussianBlur in="rgb" stdDeviation="${frost}"/></filter></svg>`;
}
