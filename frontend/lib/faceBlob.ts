const faceBlobClipPaths = [
  "inset(0 round 34% 25% 39% 29% / 28% 37% 25% 36%)",
  "inset(0 round 27% 38% 29% 36% / 36% 27% 38% 25%)",
  "inset(0 round 39% 29% 32% 24% / 26% 38% 29% 36%)",
  "inset(0 round 30% 39% 25% 35% / 38% 28% 36% 26%)",
  "inset(0 round 37% 28% 35% 25% / 31% 39% 26% 34%)",
  "inset(0 round 25% 35% 38% 30% / 39% 26% 34% 28%)",
];

export function getFaceBlobClipPath(id: string): string {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index++) {
    hash = Math.imul(hash ^ id.charCodeAt(index), 16777619);
  }
  return faceBlobClipPaths[(hash >>> 0) % faceBlobClipPaths.length];
}
