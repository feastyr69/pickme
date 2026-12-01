export type ToastKind = "success" | "error";
export type UploadSummary = { queued: number; uploading: number; processing: number };

export function showToast(message: string, kind: ToastKind = "success") {
  if (typeof window === "undefined" || !message) return;
  window.dispatchEvent(new CustomEvent("pickme:toast", { detail: { message, kind } }));
}

export function updateUploadSummary(summary: UploadSummary | null) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("pickme:upload-summary", { detail: summary }));
}
