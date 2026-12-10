"use client";

import { showToast } from "../../../../../lib/toast";
import { CheckCheck } from "lucide-react";
import PhotoSkeleton from "./PhotoSkeleton";

import { initialReadError, initialReadSignal } from "../../../../../lib/initialRead";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { CollectionBackLink, collectionTitle } from "./CollectionNavigation";
import { useParams, useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import ActionConfirmation, { type ConfirmationAction } from "../../../../../components/ActionConfirmation";
import FaceNameDialog from "../../../../../components/FaceNameDialog";
import SelectionPanel from "../../../../../components/SelectionPanel";
import GroupPickerDrawer from "../../../../../components/GroupPickerDrawer";
import { LoadingLabel, Skeleton } from "../../../../../components/Loading";
import { useSlowServerStatus } from "../../../../../components/SlowServerNotice";
import { supabase } from "../../../../../lib/supabase";

type Photo = {
  id: string;
  group_id: string;
  thumb_url: string;
  preview_url: string;
  status: string;
  created_at: string;
};
type FaceGroup = { id: string; preview_url: string; bbox: number[]; name: string | null };

function faceImageStyle(bbox: number[], width: number, height: number): CSSProperties | undefined {
  if (bbox.length !== 4 || !bbox.every(Number.isFinite) || width <= 0 || height <= 0) return;
  const [x1Raw, y1Raw, x2Raw, y2Raw] = bbox;
  const x1 = Math.max(0, Math.min(width, x1Raw));
  const y1 = Math.max(0, Math.min(height, y1Raw));
  const x2 = Math.max(0, Math.min(width, x2Raw));
  const y2 = Math.max(0, Math.min(height, y2Raw));
  if (x2 <= x1 || y2 <= y1) return;
  const aspect = width / height;
  const baseW = Math.max(1, aspect) * 100;
  const baseH = Math.max(1, 1 / aspect) * 100;
  const zoom = Math.max(1, Math.min(4, Math.min(78 / (((x2 - x1) / width) * baseW), 78 / (((y2 - y1) / height) * baseH))));
  const renderedW = baseW * zoom;
  const renderedH = baseH * zoom;
  return {
    position: "absolute",
    width: `${renderedW}%`,
    height: `${renderedH}%`,
    left: `${Math.max(100 - renderedW, Math.min(0, 50 - (((x1 + x2) / 2 / width) * renderedW)))}%`,
    top: `${Math.max(100 - renderedH, Math.min(0, 50 - (((y1 + y2) / 2 / height) * renderedH)))}%`,
    objectFit: "fill",
  };
}

const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

export default function CollectionGalleryPage() {
  const { id: groupId, collectionId } = useParams<{ id: string; collectionId: string }>();
  return <CollectionGallery key={JSON.stringify([groupId, collectionId])} groupId={groupId} collectionId={collectionId} />;
}

function CollectionGallery({ groupId, collectionId }: { groupId: string; collectionId: string }) {
  const router = useRouter();
  const shouldReduceMotion = useReducedMotion();
  const title = collectionTitle(collectionId);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [facePreview, setFacePreview] = useState("");
  const [faceBounds, setFaceBounds] = useState<number[]>([]);
  const [faceDimensions, setFaceDimensions] = useState<[number, number]>([0, 0]);
  const [faceGroupFound, setFaceGroupFound] = useState(false);
  const [faceName, setFaceName] = useState<string | null>(null);
  const [nameDialogOpen, setNameDialogOpen] = useState(false);
  const [nameBusy, setNameBusy] = useState<"save" | "clear" | null>(null);
  const [nameError, setNameError] = useState("");
  // A ref, not state: two submits in the same frame both see the stale
  // nameBusy value, but the ref is set synchronously by the first one.
  const nameBusyRef = useRef(false);
  const nameButtonRef = useRef<HTMLButtonElement>(null);
  const [activePhoto, setActivePhoto] = useState<Photo | null>(null);
  const [readAttempt, setReadAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [downloadError, setDownloadError] = useState("");
  const [confirmation, setConfirmation] = useState<ConfirmationAction | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectionMenuOpen, setSelectionMenuOpen] = useState(false);
  const [selectedPhotoIDs, setSelectedPhotoIDs] = useState<Set<string>>(() => new Set());
  const selectionControlsRef = useRef<HTMLDivElement>(null);
  const selectionToggleRef = useRef<HTMLButtonElement>(null);
  const confirmationFallback = useCallback(() => closeButtonRef.current ?? selectionToggleRef.current, []);
  const downloadButtonRef = useRef<HTMLButtonElement>(null);
  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(
    async (signal: AbortSignal) => {
      if (!supabase) throw new Error("Supabase is not configured.");
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const token = data.session?.access_token;
      if (!token) {
        router.replace("/");
        return;
      }
      signal.throwIfAborted();
      const suffix =
        collectionId === "all"
          ? "photos"
          : collectionId === "no-faces"
            ? "no-face-photos"
            : collectionId === "unprocessed"
              ? "unprocessed-photos"
              : collectionId === "unsure"
                ? "unsure-photos"
                : `face-groups/${encodeURIComponent(collectionId)}/photos`;
      const response = await fetch(`${api}/api/groups/${encodeURIComponent(groupId)}/${suffix}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal,
      });
      if (!response.ok)
        throw new Error((await response.text()) || "Could not load this collection.");
      const results = (await response.json()) as Photo[];
      signal.throwIfAborted();
      setPhotos(results);
      if (!["all", "no-faces", "unprocessed", "unsure"].includes(collectionId)) {
        void fetch(
          `${api}/api/groups/${encodeURIComponent(groupId)}/face-groups`,
          { headers: { Authorization: `Bearer ${token}` }, signal },
        ).then(async (response) => {
          if (!response.ok) return;
          const faceGroups = (await response.json()) as { face_groups: FaceGroup[] };
          signal.throwIfAborted();
          const selectedFace = faceGroups.face_groups.find((face) => face.id === collectionId);
          setFacePreview(selectedFace?.preview_url ?? "");
          setFaceBounds(selectedFace?.bbox ?? []);
          setFaceGroupFound(Boolean(selectedFace));
          setFaceName(selectedFace?.name ?? null);
        }).catch(() => {
          // The preview is optional once photos and group access have loaded.
        });
      }
    },
    [collectionId, groupId, router],
  );

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setFacePreview("");
    setFaceBounds([]);
    setFaceDimensions([0, 0]);
    setFaceGroupFound(false);
    setFaceName(null);
    void load(initialReadSignal(controller.signal))
      .catch((loadError: unknown) => {
        if (!controller.signal.aborted)
          setError(
            initialReadError(loadError, "Could not load this collection."),
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [load, readAttempt]);

  useEffect(() => {
    if (!selectionMenuOpen) return;
    function closeOnOutsideClick(event: MouseEvent) {
      if (
        event.target instanceof Element &&
        !event.target.closest(".ios-photo-tile, .action-confirmation, .selection-bottom-bar") &&
        !selectionControlsRef.current?.contains(event.target)
      ) {
        stopPhotoSelection();
      }
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        stopPhotoSelection();
        selectionToggleRef.current?.focus();
      }
    }
    document.addEventListener("mousedown", closeOnOutsideClick);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [selectionMenuOpen]);

  useEffect(() => {
    if (!activePhoto) return;
    const previousFocus = document.activeElement;
    closeButtonRef.current?.focus();
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setActivePhoto(null);
      if (event.key === "Tab") {
        const buttons = [
          downloadButtonRef.current,
          deleteButtonRef.current,
          closeButtonRef.current,
        ].filter((button): button is HTMLButtonElement => button !== null && !button.disabled);
        const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (event.shiftKey && currentIndex <= 0) {
          event.preventDefault();
          buttons[buttons.length - 1]?.focus();
        } else if (!event.shiftKey && currentIndex === buttons.length - 1) {
          event.preventDefault();
          buttons[0]?.focus();
        }
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
  }, [activePhoto]);

  async function downloadOriginal(photo: Photo) {
    setDownloading(true);
    setDownloadError("");
    try {
      const { data, error: sessionError } = await supabase!.auth.getSession();
      if (sessionError) throw sessionError;
      const token = data.session?.access_token;
      if (!token) throw new Error("Sign in to download this photo.");
      const response = await fetch(`${api}/api/photos/${encodeURIComponent(photo.id)}/download`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok)
        throw new Error((await response.text()) || "Could not create a download link.");
      const { download_url: downloadURL } = (await response.json()) as { download_url: string };
      window.location.assign(downloadURL);
    } catch (downloadFailure) {
      setDownloadError(
        downloadFailure instanceof Error ? downloadFailure.message : "Could not download this photo.",
      );
    } finally {
      setDownloading(false);
    }
  }

  const selectedPhotos = photos.filter((photo) => selectedPhotoIDs.has(photo.id));
  const allSelected = photos.length > 0 && photos.every((item) => selectedPhotoIDs.has(item.id));
  const selectAllLabel = allSelected ? "Deselect all" : "Select all";

  function togglePhotoSelection(photoID: string) {
    setSelectedPhotoIDs((current) => {
      const next = new Set(current);
      if (next.has(photoID)) next.delete(photoID);
      else next.add(photoID);
      return next;
    });
  }

  function stopPhotoSelection() {
    setSelectionMode(false);
    setSelectionMenuOpen(false);
    setSelectedPhotoIDs(new Set());
  }

  async function downloadSelectedPhotos() {
    if (selectedPhotos.length === 1) {
      await downloadOriginal(selectedPhotos[0]);
      return;
    }
    if (selectedPhotos.length < 2) return;

    setDownloading(true);
    setDownloadError("");
    try {
      const { data, error: sessionError } = await supabase!.auth.getSession();
      if (sessionError) throw sessionError;
      const token = data.session?.access_token;
      if (!token) throw new Error("Sign in to download these photos.");
      const { downloadZip } = await import("client-zip");
      const controller = new AbortController();
      const photoIDs = selectedPhotos.map((photo) => photo.id);

      async function* fetchFiles() {
        for (let offset = 0; offset < photoIDs.length; offset += 4) {
          const response = await fetch(
            `${api}/api/groups/${encodeURIComponent(groupId)}/photos/download-links`,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ photo_ids: photoIDs.slice(offset, offset + 4) }),
              signal: controller.signal,
            },
          );
          if (!response.ok)
            throw new Error((await response.text()) || "Could not create photo download links.");

          const { files } = (await response.json()) as {
            files: { filename: string; download_url: string }[];
          };
          const entries = await Promise.all(
            files.map(async ({ filename, download_url }) => {
              try {
                const original = await fetch(download_url, {
                  credentials: "omit",
                  signal: controller.signal,
                });
                if (!original.ok) throw new Error("Original unavailable");
                return { name: filename, input: await original.blob() };
              } catch {
                throw new Error("Could not download a selected photo. Try again.");
              }
            }),
          );
          yield* entries;
        }
      }

      const archive = await downloadZip(fetchFiles()).blob().finally(() => controller.abort());
      const url = URL.createObjectURL(archive);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "pickme-photos.zip";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (downloadFailure) {
      setDownloadError(
        downloadFailure instanceof Error ? downloadFailure.message : "Could not download these photos.",
      );
    } finally {
      setDownloading(false);
    }
  }

  async function requestPhotoDeletion(targets: Photo[], fromSelection: boolean) {
    if (deleting || targets.length === 0) return;
    setDeleting(true);
    const ids = targets.map((photo) => photo.id);
    try {
      const { data, error: sessionError } = await supabase!.auth.getSession();
      if (sessionError) throw sessionError;
      const token = data.session?.access_token;
      if (!token) throw new Error("Sign in to delete photos.");

      const path = fromSelection
        ? `/api/groups/${encodeURIComponent(groupId)}/photos/delete`
        : `/api/photos/${encodeURIComponent(ids[0])}`;
      const response = await fetch(`${api}${path}`, {
        method: fromSelection ? "POST" : "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
          ...(fromSelection ? { "Content-Type": "application/json" } : {}),
        },
        body: fromSelection ? JSON.stringify({ photo_ids: ids }) : undefined,
      });
      if (!response.ok) {
        throw new Error(response.status === 404
          ? "One or more photos are no longer available."
          : (await response.text()).trim() || "Could not request photo deletion.");
      }

      const removed = new Set(ids);
      setPhotos((current) => current.filter((photo) => !removed.has(photo.id)));
      setActivePhoto((current) => current && removed.has(current.id) ? null : current);
      if (fromSelection) stopPhotoSelection();
      showToast(ids.length === 1 ? "Photo deleted successfully" : "Photos deleted successfully");
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "Could not request photo deletion.";
      showToast(message, "error");
    } finally {
      setDeleting(false);
    }
  }

  async function updateFaceName(name: string | null) {
    if (nameBusyRef.current) return;
    nameBusyRef.current = true;
    setNameBusy(name === null ? "clear" : "save");
    setNameError("");
    try {
      if (!supabase) throw new Error("Supabase is not configured.");
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const token = data.session?.access_token;
      if (!token) throw new Error("Sign in to name this person.");
      const path = `${api}/api/groups/${encodeURIComponent(groupId)}/face-groups/${encodeURIComponent(collectionId)}`;
      const response = await fetch(name === null ? `${path}/name` : path, {
        method: name === null ? "DELETE" : "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          ...(name === null ? {} : { "Content-Type": "application/json" }),
        },
        body: name === null ? undefined : JSON.stringify({ name }),
      });
      if (!response.ok) {
        throw new Error(
          response.status === 404
            ? "This face group is no longer available. It may have changed, or you may no longer have access."
            : (await response.text()).trim() || "Could not update this name.",
        );
      }
      const updated = (await response.json()) as { id: string; name: string | null };
      setFaceName(updated.name);
      setNameDialogOpen(false);
      showToast(updated.name ? "Name saved" : "Name removed");
    } catch (failure) {
      setNameError(failure instanceof Error ? failure.message : "Could not update this name.");
    } finally {
      nameBusyRef.current = false;
      setNameBusy(null);
    }
  }

  const displayTitle = faceName ?? title;
  const isAllPhotos = collectionId === "all";
  useSlowServerStatus(loading, `${groupId}:${collectionId}:${readAttempt}`);

  const photoCount = loading ? (
    <Skeleton className="mt-3 h-4 w-20 rounded-md" />
  ) : error ? null : (
    <p className="mt-3 text-[15px] font-medium text-[var(--color-muted)]">
      {photos.length} {photos.length === 1 ? "photo" : "photos"}
    </p>
  );

  return (
    <main className="ios-gallery-page min-h-screen bg-[var(--color-canvas)] text-[var(--color-ink)]">
      <section
        className="ios-gallery-content mx-auto w-full max-w-[1240px] px-5 pb-20 pt-4 sm:px-8 sm:pt-10 lg:px-12"
        aria-labelledby="gallery-title"
      >
        <div className="collection-navigation">
          <CollectionBackLink groupId={groupId} />
          <GroupPickerDrawer currentGroupID={groupId} />
        </div>
        <motion.div
          className={`ios-gallery-heading mb-4 mt-4 flex flex-col justify-between gap-5 sm:mb-9 sm:mt-10 sm:flex-row sm:items-end${isAllPhotos ? " is-all-photos" : ""}`}
          initial={shouldReduceMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: shouldReduceMotion ? 0 : 0.4, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="ios-gallery-heading-main">
            <p className="ios-gallery-eyebrow mb-2 text-[12px] font-semibold uppercase tracking-[0.14em] text-[var(--color-muted)]">
              Photo collection
            </p>
            <div className="ios-gallery-title-row">
              <h1
                id="gallery-title"
                className="min-w-0 flex-1 break-words text-[clamp(2.15rem,6.4vw,3.7rem)] font-bold leading-[1.04] tracking-[-0.065em]"
              >
                {error ? "Collection unavailable" : displayTitle}
              </h1>
              {facePreview && (
                <span className="ios-gallery-face-blob" role="img" aria-label="Selected face">
                  <img
                    src={facePreview}
                    alt=""
                    onLoad={(event) => setFaceDimensions([event.currentTarget.naturalWidth, event.currentTarget.naturalHeight])}
                    style={faceImageStyle(faceBounds, faceDimensions[0], faceDimensions[1])}
                  />
                </span>
              )}
            </div>
            {!error && faceGroupFound && (
              <button
                ref={nameButtonRef}
                className="ios-gallery-name-button"
                type="button"
                aria-label={faceName ? `Rename ${faceName}` : "Add a name for this person"}
                onClick={() => {
                  setNameError("");
                  setNameDialogOpen(true);
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z" />
                  <path d="m15 5 4 4" />
                </svg>
                <span>{faceName ? "Rename" : "Add name"}</span>
              </button>
            )}
            {!isAllPhotos && photoCount}
          </div>
        </motion.div>
        {(!isAllPhotos || photoCount) && (
          <div className={isAllPhotos ? "ios-all-photos-toolbar" : undefined}>
            {isAllPhotos && photoCount}
            {!loading && !error && photos.length > 0 && (
              <div className="ios-gallery-selection-controls" ref={selectionControlsRef}>
                <button
                  ref={selectionToggleRef}
                  className={`ios-gallery-selection-toggle${selectionMenuOpen ? " is-open" : ""}`}
                  type="button"
                  aria-label={selectionMenuOpen ? "Close photo selection" : "Select photos"}
                  aria-expanded={selectionMenuOpen}
                  aria-controls="ios-gallery-selection-menu"
                  onClick={() => {
                    if (selectionMenuOpen) stopPhotoSelection();
                    else {
                      setSelectedPhotoIDs(new Set());
                      setSelectionMode(true);
                      setSelectionMenuOpen(true);
                    }
                  }}
                >
                  <AnimatePresence initial={false}>
                    <motion.svg
                      key={selectionMenuOpen ? "close" : "select"}
                      viewBox="0 0 26 26"
                      aria-hidden="true"
                      initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.72, rotate: selectionMenuOpen ? -35 : 35 }}
                      animate={{ opacity: 1, scale: 1, rotate: 0 }}
                      exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.72, rotate: selectionMenuOpen ? 35 : -35 }}
                      transition={shouldReduceMotion ? { duration: 0.1 } : { type: "spring", stiffness: 420, damping: 28, mass: 0.75 }}
                    >
                      {selectionMenuOpen ? <path d="m7 7 12 12M19 7 7 19" /> : <>
                        <path d="M10.5 3.75h7.75A2.75 2.75 0 0 1 21 6.5v8.75" />
                        <rect x="4.25" y="8.25" width="13.5" height="14.25" rx="3.25" />
                        <path d="m7.5 15 2.5 2.5 5-5" />
                      </>}
                    </motion.svg>
                  </AnimatePresence>
                </button>
                <AnimatePresence>
                  {selectionMenuOpen && (
                    <SelectionPanel id="ios-gallery-selection-menu" className="ios-gallery-selection-menu" label="Photo selection actions" onClose={() => {
                      stopPhotoSelection();
                      selectionToggleRef.current?.focus();
                    }}>
                      <div className="ios-gallery-selection-menu-heading">
                        <span>Select photos</span>
                        <span role="status">{selectedPhotos.length} selected</span>
                      </div>
                      <motion.button
                        whileTap={shouldReduceMotion ? undefined : { scale: 0.94 }}
                        transition={{ type: "spring", stiffness: 500, damping: 26 }}
                        className={`ios-gallery-selection-menu-item${allSelected ? " is-all-selected" : ""}`}
                        title={selectAllLabel}
                        type="button"
                        onClick={() => setSelectedPhotoIDs((current) =>
                          photos.every((photo) => current.has(photo.id))
                            ? new Set()
                            : new Set(photos.map((photo) => photo.id))
                        )}
                      >
                        <CheckCheck aria-hidden="true" />
                        <span>{selectAllLabel}</span>
                      </motion.button>
                      <motion.button
                        whileTap={shouldReduceMotion ? undefined : { scale: 0.94 }}
                        transition={{ type: "spring", stiffness: 500, damping: 26 }}
                        className="ios-gallery-selection-menu-item"
                        type="button"
                        onClick={() => void downloadSelectedPhotos()}
                        disabled={selectedPhotos.length === 0 || downloading || deleting}
                        aria-busy={downloading}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 17v3h14v-3" /></svg>
                        <span>{downloading ? "Preparing…" : selectedPhotos.length > 1 ? "Download as ZIP" : "Download"}</span>
                      </motion.button>
                      <motion.button
                        whileTap={shouldReduceMotion ? undefined : { scale: 0.94 }}
                        transition={{ type: "spring", stiffness: 500, damping: 26 }}
                        className="ios-gallery-selection-menu-item is-destructive"
                        type="button"
                        onClick={() => {
                          const targets = selectedPhotos;
                          const count = targets.length;
                          setConfirmation({
                            title: `Delete ${count} selected ${count === 1 ? "photo" : "photos"}?`,
                            description: "Deletion is permanent and cannot be undone.",
                            label: "Delete selected",
                            run: () => requestPhotoDeletion(targets, true),
                          });
                        }}
                        disabled={selectedPhotos.length === 0 || deleting || downloading}
                        aria-busy={deleting}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                        <span>{deleting ? "Deleting…" : "Delete"}</span>
                      </motion.button>
                      {downloadError && <p className="ios-gallery-selection-error" role="alert">{downloadError}</p>}
                    </SelectionPanel>
                  )}
                </AnimatePresence>
              </div>
            )}
          </div>
        )}
        {loading ? (
          <PhotoSkeleton />
        ) : error ? (
          <motion.div
            className="ios-gallery-state mx-auto mt-12 max-w-[520px] rounded-[28px] border border-[var(--color-border)] bg-[var(--color-surface)] px-6 py-10 text-center shadow-[var(--shadow-elevation-1)] sm:px-10 sm:py-12"
            role="alert"
            initial={shouldReduceMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <span className="mx-auto grid size-[58px] place-items-center rounded-[20px] bg-[var(--color-danger-soft)] text-[var(--color-danger)]">
              <svg
                aria-hidden="true"
                className="size-7"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 8v5m0 3h.01" />
                <path d="M10.3 3.9 2.8 17a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
              </svg>
            </span>
            <h2 className="mt-5 text-[20px] font-semibold tracking-[-0.035em]">
              Couldn’t load this collection
            </h2>
            <p className="mt-2 text-[15px] leading-6 text-[var(--color-muted)]">{error}</p>
            <button className="mt-4" type="button" onClick={() => setReadAttempt((attempt) => attempt + 1)}>Try again</button>
          </motion.div>
        ) : photos.length === 0 ? (
          <motion.div
            className="ios-gallery-state mx-auto mt-12 max-w-[520px] rounded-[28px] border border-[var(--color-border)] bg-[var(--color-surface)] px-6 py-10 text-center shadow-[var(--shadow-elevation-1)] sm:px-10 sm:py-12"
            initial={shouldReduceMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <span className="mx-auto grid size-[62px] place-items-center rounded-[21px] bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
              <svg
                aria-hidden="true"
                className="size-8"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="3" y="4" width="18" height="16" rx="3" />
                <circle cx="8.5" cy="9" r="1.5" />
                <path d="m4 17 5-5 3 3 3-3 5 5" />
              </svg>
            </span>
            <h2 className="mt-5 text-[20px] font-semibold tracking-[-0.035em]">
              No photos here yet
            </h2>
            <p className="mt-2 text-[15px] leading-6 text-[var(--color-muted)]">
              New uploads will appear once they finish processing.
            </p>
          </motion.div>
        ) : (
          <motion.div
            className="ios-photo-gallery grid grid-cols-2 gap-x-2.5 gap-y-2 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5"
            aria-label={`${displayTitle} gallery`}
            role="group"
            initial="hidden"
            animate="show"
            variants={{
              hidden: {},
              show: { transition: { staggerChildren: shouldReduceMotion ? 0 : 0.035 } },
            }}
          >
            {photos.map((photo) => {
              return (
                <motion.button
                  layoutId={`photo-preview-${photo.id}`}
                  className={`ios-photo-tile group relative block aspect-square w-full overflow-hidden rounded-[18px] bg-[var(--color-surface-raised)] text-left shadow-[var(--shadow-elevation-2)] outline-none focus-visible:ring-4 focus-visible:ring-[var(--color-primary)]/35 sm:rounded-[22px]${selectionMode ? " is-selectable" : ""}${selectedPhotoIDs.has(photo.id) ? " is-selected" : ""}`}
                  key={photo.id}
                  type="button"
                  onClick={() => {
                    if (selectionMode) togglePhotoSelection(photo.id);
                    else setActivePhoto(photo);
                  }}
                  aria-pressed={selectionMode ? selectedPhotoIDs.has(photo.id) : undefined}
                  aria-label={selectionMode ? `${selectedPhotoIDs.has(photo.id) ? "Deselect" : "Select"} photo` : "View photo"}
                  variants={{
                    hidden: { opacity: 0, scale: shouldReduceMotion ? 1 : 0.97 },
                    show: { opacity: 1, scale: 1 },
                  }}
                  transition={{ duration: shouldReduceMotion ? 0 : 0.28, ease: [0.22, 1, 0.36, 1] }}
                  whileHover={shouldReduceMotion ? undefined : { y: -2 }}
                  whileTap={shouldReduceMotion ? undefined : { scale: 0.985 }}
                >
                  <AnimatePresence>
                    {selectionMode && (
                      <motion.span
                        className="ios-photo-selection-mark"
                        aria-hidden="true"
                        initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.7 }}
                        exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.7 }}
                        animate={shouldReduceMotion ? { opacity: 1 } : {
                          opacity: 1, scale: selectedPhotoIDs.has(photo.id) ? 1.08 : 1,
                        }}
                        transition={shouldReduceMotion ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 25 }}
                      >
                        <svg viewBox="0 0 20 20"><path d="m4 10 4 4 8-8" /></svg>
                      </motion.span>
                    )}
                  </AnimatePresence>
                  <motion.img
                    layoutId={`photo-preview-image-${photo.id}`}
                    className="ios-photo-image absolute inset-0 size-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.035]"
                    src={photo.thumb_url}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    transition={{ layout: shouldReduceMotion ? { duration: 0 } : { type: "spring", stiffness: 320, damping: 30, mass: 0.8 } }}
                  />
                </motion.button>
              );
            })}
          </motion.div>
        )}
      </section>
      <AnimatePresence>
        {activePhoto && (
          <motion.div
            className="ios-lightbox-backdrop fixed inset-0 z-30 grid place-items-center bg-[var(--color-ink)]/95 px-3 py-[max(12px,env(safe-area-inset-top))] pb-[max(12px,env(safe-area-inset-bottom))] backdrop-blur-md sm:p-6"
            onMouseDown={() => setActivePhoto(null)}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: shouldReduceMotion ? 0 : 0.2 }}
          >
            <motion.section
              layoutId={`photo-preview-${activePhoto.id}`}
              className="ios-lightbox relative flex max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-24px)] w-full max-w-[1180px] flex-col items-center gap-3 sm:gap-4"
              role="dialog"
              aria-modal="true"
              aria-label="Photo preview"
              aria-busy={deleting}
              onMouseDown={(event) => event.stopPropagation()}
              initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.975, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.985, y: 6 }}
              transition={{ duration: shouldReduceMotion ? 0 : 0.24, ease: [0.22, 1, 0.36, 1] }}
            >
              <p className="w-full truncate text-center text-[13px] font-medium text-white/75 sm:text-sm">
                  {new Date(activePhoto.created_at).toLocaleDateString(undefined, {
                    dateStyle: "long",
                  })}
              </p>
              <motion.img
                layoutId={`photo-preview-image-${activePhoto.id}`}
                className="ios-lightbox-image block max-h-[calc(100dvh-190px)] max-w-full rounded-[16px] object-contain sm:max-h-[calc(100dvh-170px)] sm:rounded-[20px]"
                src={activePhoto.preview_url}
                alt="Photo preview"
                transition={{ layout: shouldReduceMotion ? { duration: 0 } : { type: "spring", stiffness: 320, damping: 30, mass: 0.8 } }}
              />
              <div className="ios-lightbox-actions flex w-full shrink-0 items-center justify-center gap-2">
                  <button
                    ref={downloadButtonRef}
                    className="ios-lightbox-action"
                    type="button"
                    disabled={downloading || deleting}
                    aria-busy={downloading}
                    onClick={() => void downloadOriginal(activePhoto)}
                  >
                    {downloading ? (
                      <LoadingLabel>Preparing download…</LoadingLabel>
                    ) : (
                      <>
                        <svg
                          aria-hidden="true"
                          className="size-4"
                          viewBox="0 0 20 20"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M10 3v9m0 0 3-3m-3 3L7 9" />
                          <path d="M4 13v3a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-3" />
                        </svg>
                        Download
                      </>
                    )}
                  </button>
                  <button
                    ref={deleteButtonRef}
                    className="ios-lightbox-action is-destructive"
                    type="button"
                    disabled={downloading || deleting}
                    aria-busy={deleting}
                    onClick={() => setConfirmation({
                      title: "Delete this photo?",
                      description: "This photo will be permanently deleted. This cannot be undone.",
                      label: "Delete photo",
                      run: () => requestPhotoDeletion([activePhoto], false),
                    })}
                  >
                    {deleting ? <LoadingLabel>Requesting deletion…</LoadingLabel> : (
                      <>
                        <svg aria-hidden="true" className="size-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M3.5 5.5h13M7 5.5V3.8h6v1.7m2.5 0-.8 11H5.3l-.8-11m3.8 3v5m3.4-5v5" />
                        </svg>
                        Delete
                      </>
                    )}
                  </button>
                  <button
                    ref={closeButtonRef}
                    className="ios-lightbox-action"
                    type="button"
                    aria-label="Close photo preview"
                    disabled={deleting}
                    onClick={() => setActivePhoto(null)}
                  >
                    <svg aria-hidden="true" className="size-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
                      <path d="m5 5 10 10M15 5 5 15" />
                    </svg>
                    <span className="text-[12px] font-medium">Close</span>
                  </button>
                </div>
              {downloadError && <p className="ios-lightbox-error mt-3 rounded-xl border border-[var(--color-danger-border)]/20 bg-[var(--color-danger)] px-4 py-2.5 text-sm text-white" role="alert">{downloadError}</p>}
            </motion.section>
          </motion.div>
        )}
      </AnimatePresence>
      <ActionConfirmation
        action={confirmation}
        onDismiss={() => setConfirmation(null)}
        fallbackFocus={confirmationFallback}
      />
      <FaceNameDialog
        open={nameDialogOpen}
        currentName={faceName}
        busy={nameBusy}
        error={nameError}
        onSave={(name) => void updateFaceName(name)}
        onClear={() => void updateFaceName(null)}
        onDismiss={() => setNameDialogOpen(false)}
        fallbackFocus={() => nameButtonRef.current}
      />
    </main>
  );
}
