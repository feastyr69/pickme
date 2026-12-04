export function initialReadSignal(signal: AbortSignal): AbortSignal {
  return AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
}

export function initialReadError(error: unknown, fallback: string): string {
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return "The server took too long to respond.";
  }
  return error instanceof Error ? error.message : fallback;
}
