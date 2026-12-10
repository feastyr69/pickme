"use client";

import GroupSkeleton, { GroupCollectionSkeleton } from "./GroupSkeleton";

import { initialReadError, initialReadSignal } from "../../../lib/initialRead";
import {
  type ChangeEvent,
  type CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { CheckCheck, Eraser } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import ActionConfirmation, { type ConfirmationAction } from "../../../components/ActionConfirmation";
import SelectionPanel from "../../../components/SelectionPanel";
import FaceGroupGuide from "../../../components/FaceGroupGuide";
import LinkPendingStatus from "../../../components/LinkPendingStatus";
import GroupPickerDrawer from "../../../components/GroupPickerDrawer";
import { LoadingLabel, Skeleton, Spinner } from "../../../components/Loading";
import { useSlowServerStatus } from "../../../components/SlowServerNotice";
import { getFaceBlobClipPath } from "../../../lib/faceBlob";
import { supabase } from "../../../lib/supabase";
import { uploadPhoto } from "../../../lib/uploadPhoto";
import { loadUploads, removeUpload, saveUpload, StoredUpload } from "../../../lib/uploadQueue";
import { showToast, updateUploadSummary } from "../../../lib/toast";

type Group = { id: string; name: string; created_at: string; is_owner: boolean; expires_at: string | null };
type GroupMember = {
  user_id: string;
  display_name: string;
  avatar_url: string;
  is_owner: boolean;
};
type FaceGroup = {
  id: string;
  name: string | null;
  photo_count: number;
  preview_url: string;
  bbox: number[];
};
type Overview = {
  face_groups: FaceGroup[];
  photo_count: number;
  no_face_count: number;
  unsure_count: number;
  unprocessed_count: number;
  pending_photo_ids: string[];
  processing_photo_ids: string[];
  failed_photo_ids: string[];
  recluster_status: "idle" | "queued" | "running" | "complete" | "failed";
};
type UploadItem = {
  id: string;
  name: string;
  photoId?: string;
  file?: File;
  userId?: string;
  state: "queued" | "uploading" | "processing" | "done" | "error";
  message?: string;
};
type FaceClusterAction = "merge" | "remove";

const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";
const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const photoProcessingFailure = "Photo processing failed";
const maxFileSize = 10 * 1024 * 1024;
const maxConcurrentPhotoUploads = 3;
const faceCoverAspectRatio = 1;
const targetFaceWidth = 0.78;
const targetFaceHeight = 0.78;
const minFaceCoverZoom = 1;
const maxFaceCoverZoom = 4;

function getFaceCoverStyle(
  bbox: number[],
  imageWidth: number,
  imageHeight: number,
): CSSProperties | undefined {
  if (bbox.length !== 4 || !bbox.every(Number.isFinite) || imageWidth <= 0 || imageHeight <= 0) {
    return undefined;
  }

  const [rawX1, rawY1, rawX2, rawY2] = bbox;
  const x1 = Math.max(0, Math.min(imageWidth, rawX1));
  const y1 = Math.max(0, Math.min(imageHeight, rawY1));
  const x2 = Math.max(0, Math.min(imageWidth, rawX2));
  const y2 = Math.max(0, Math.min(imageHeight, rawY2));
  if (x2 <= x1 || y2 <= y1) return undefined;

  const imageAspectRatio = imageWidth / imageHeight;
  const baseWidthPercent = Math.max(1, imageAspectRatio / faceCoverAspectRatio) * 100;
  const baseHeightPercent = Math.max(1, faceCoverAspectRatio / imageAspectRatio) * 100;
  const faceWidthPercent = ((x2 - x1) / imageWidth) * baseWidthPercent;
  const faceHeightPercent = ((y2 - y1) / imageHeight) * baseHeightPercent;
  const zoom = Math.max(
    minFaceCoverZoom,
    Math.min(
      maxFaceCoverZoom,
      Math.min(
        (targetFaceWidth * 100) / faceWidthPercent,
        (targetFaceHeight * 100) / faceHeightPercent,
      ),
    ),
  );
  const renderedWidthPercent = baseWidthPercent * zoom;
  const renderedHeightPercent = baseHeightPercent * zoom;
  const centerX = (x1 + x2) / 2;
  const centerY = (y1 + y2) / 2;
  const leftPercent = Math.max(
    100 - renderedWidthPercent,
    Math.min(0, 50 - (centerX / imageWidth) * renderedWidthPercent),
  );
  const topPercent = Math.max(
    100 - renderedHeightPercent,
    Math.min(0, 50 - (centerY / imageHeight) * renderedHeightPercent),
  );

  return {
    width: `${renderedWidthPercent}%`,
    height: `${renderedHeightPercent}%`,
    left: `${leftPercent}%`,
    top: `${topPercent}%`,
    objectFit: "fill",
    transform: "none",
  };
}

const emptyOverview: Overview = {
  face_groups: [],
  photo_count: 0,
  no_face_count: 0,
  unsure_count: 0,
  unprocessed_count: 0,
  pending_photo_ids: [],
  processing_photo_ids: [],
  failed_photo_ids: [],
  recluster_status: "idle",
};

export default function GroupGalleryPage() {
  const { id: groupId } = useParams<{ id: string }>();
  return <GroupGallery key={groupId} groupId={groupId} />;
}

function GroupGallery({ groupId }: { groupId: string }) {
  const router = useRouter();
  const shouldReduceMotion = useReducedMotion();
  const [group, setGroup] = useState<Group | null>(null);
  const [overview, setOverview] = useState<Overview>(emptyOverview);
  const [overviewGroupId, setOverviewGroupId] = useState("");
  const [faceGroupSelectionMode, setFaceGroupSelectionMode] = useState(false);
  const [selectedFaceGroupIDs, setSelectedFaceGroupIDs] = useState<string[]>([]);
  const [faceSelectionMenuOpen, setFaceSelectionMenuOpen] = useState(false);
  const [faceClusterAction, setFaceClusterAction] = useState<FaceClusterAction | null>(null);
  const [faceClusterActionBusy, setFaceClusterActionBusy] = useState(false);
  const [faceClusterActionError, setFaceClusterActionError] = useState("");
  const [confirmation, setConfirmation] = useState<ConfirmationAction | null>(null);
  const [groupDeleteConfirmOpen, setGroupDeleteConfirmOpen] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const hasPendingUploads = uploads.some(
    (upload) => upload.state === "queued" || upload.state === "uploading",
  );
  const [uploading, setUploading] = useState(false);
  const [userId, setUserId] = useState("");
  const [uploadQueueLoaded, setUploadQueueLoaded] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [reclusterError, setReclusterError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [editingGroupName, setEditingGroupName] = useState(false);
  const [groupNameDraft, setGroupNameDraft] = useState("");
  const [savingGroupName, setSavingGroupName] = useState(false);
  const [groupNameError, setGroupNameError] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [membersLoading, setMembersLoading] = useState(false);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [groupPanelOpen, setGroupPanelOpen] = useState(false);
  const [groupPickerOpen, setGroupPickerOpen] = useState(false);
  const [membershipError, setMembershipError] = useState("");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteLink, setInviteLink] = useState<{ url: string; expiresAt: number; groupID: string } | null>(null);
  const [inviteFeedback, setInviteFeedback] = useState("");
  const [inviteError, setInviteError] = useState("");
  const [showInviteLink, setShowInviteLink] = useState(false);

  useEffect(() => {
    if (groupPanelOpen || inviteBusy) return;
    setInviteFeedback("");
    setInviteError("");
    setShowInviteLink(false);
  }, [groupPanelOpen, inviteBusy]);
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState("");
  const [memberBusy, setMemberBusy] = useState("");
  const [memberMenuID, setMemberMenuID] = useState("");
  const memberMenuRef = useRef<HTMLDivElement>(null);
  const [memberMenuBelow, setMemberMenuBelow] = useState(false);
  const [previewDimensions, setPreviewDimensions] = useState<Record<string, [number, number]>>({});
  const groupPanelRef = useRef<HTMLElement>(null);
  const faceSelectionControlsRef = useRef<HTMLDivElement>(null);
  const faceSelectionToggleRef = useRef<HTMLButtonElement>(null);
  const faceSectionHeadingRef = useRef<HTMLHeadingElement>(null);
  const faceActionTriggerRef = useRef<HTMLButtonElement>(null);
  const faceActionDialogRef = useRef<HTMLElement>(null);
  const faceActionCancelRef = useRef<HTMLButtonElement>(null);
  const faceActionConfirmRef = useRef<HTMLButtonElement>(null);
  const faceClusterActionBusyRef = useRef(false);
  const groupDeleteBusyRef = useRef(false);
  const groupDeleteTriggerRef = useRef<HTMLButtonElement>(null);
  const groupDeleteDialogRef = useRef<HTMLElement>(null);
  const groupDeleteCancelRef = useRef<HTMLButtonElement>(null);
  const groupPanelCloseRef = useRef<HTMLButtonElement>(null);
  const confirmationFallback = useCallback(() => groupPanelCloseRef.current, []);
  const groupPanelTriggerRef = useRef<HTMLButtonElement>(null);
  const uploadJobs = useRef<UploadItem[]>([]);
  const activeUploadJobs = useRef(0);
  const queuedOrRunningUploadIDs = useRef(new Set<string>());
  const reclusterRequested = useRef(new Set<string>());
  const notifiedUploadErrors = useRef(new Set<string>());
  const previousUploadStates = useRef(new Map<string, UploadItem["state"]>());
  const previousActiveUploadCount = useRef(0);
  const uploadBatchNotice = useRef({ error: false, completion: false });
  const reclusterFailureNotified = useRef(false);

  useEffect(() => {
    const active = uploads.filter((upload) => ["queued", "uploading", "processing"].includes(upload.state));
    if (previousActiveUploadCount.current === 0 && active.length > 0) {
      uploadBatchNotice.current = { error: false, completion: false };
    }
    const faceProcessingCount = new Set([
      ...overview.pending_photo_ids,
      ...overview.processing_photo_ids,
    ]).size;
    const queueProcessingCount = active.filter((upload) => upload.state === "processing").length;
    const reclustering = ["queued", "running"].includes(overview.recluster_status);
    const processing = Math.max(faceProcessingCount, queueProcessingCount, reclustering ? 1 : 0);
    const queued = active.filter((upload) => upload.state === "queued").length;
    const uploading = active.filter((upload) => upload.state === "uploading").length;
    if (!queued && !uploading && !processing) {
      updateUploadSummary(null);
    } else {
      updateUploadSummary({
        queued,
        uploading,
        processing,
      });
    }

    let hasNewFailure = false;
    let hasNewProcessingFailure = false;
    let hasNewCompletion = false;
    for (const upload of uploads) {
      const previous = previousUploadStates.current.get(upload.id);
      if (upload.state === "error" && previous !== "error" && !notifiedUploadErrors.current.has(upload.id)) {
        notifiedUploadErrors.current.add(upload.id);
        if (upload.message === photoProcessingFailure) {
          hasNewProcessingFailure = true;
        } else {
          hasNewFailure = true;
        }
      } else if (upload.state === "done" && previous === "processing") {
        hasNewCompletion = true;
      }
      if (upload.state !== "error") notifiedUploadErrors.current.delete(upload.id);
      previousUploadStates.current.set(upload.id, upload.state);
    }
    if (hasNewFailure && !uploadBatchNotice.current.error) {
      uploadBatchNotice.current.error = true;
      showToast("Some photos couldn’t be uploaded. Select them again to retry.", "error");
    }
    if (hasNewProcessingFailure) {
      uploadBatchNotice.current.error = true;
      showToast("Some uploaded photos couldn’t be processed.", "error");
    }
    if (hasNewCompletion && active.length === 0 && !uploadBatchNotice.current.completion) {
      uploadBatchNotice.current.completion = true;
      if (!uploadBatchNotice.current.error) showToast("Photos are ready.");
    }
    previousActiveUploadCount.current = active.length;
  }, [uploads, overview.pending_photo_ids, overview.processing_photo_ids, overview.recluster_status]);

  useEffect(() => () => updateUploadSummary(null), []);

  useEffect(() => {
    if (overview.recluster_status === "failed" && !reclusterFailureNotified.current) {
      reclusterFailureNotified.current = true;
      showToast("Photo grouping needs attention.", "error");
    } else if (["idle", "queued", "running", "complete"].includes(overview.recluster_status)) {
      reclusterFailureNotified.current = false;
    }
  }, [overview.recluster_status]);

  useEffect(() => {
    if (!faceGroupSelectionMode && !faceSelectionMenuOpen) return;

    function handleSelectionKeyDown(event: KeyboardEvent) {
      if (faceClusterAction) return;
      if (event.key !== "Escape" || groupPanelOpen) return;
      faceSelectionToggleRef.current?.focus();
      event.preventDefault();
      closeFaceSelectionMenu();
    }

    function handleOutsidePointerDown(event: PointerEvent) {
      const target = event.target;
      if (target instanceof Element && target.closest("#face-cluster-confirmation, .selection-bottom-bar")) return;
      if (target instanceof Element && target.closest("#face-group-collection")) return;
      if (!faceSelectionControlsRef.current?.contains(target as Node)) closeFaceSelectionMenu();
    }

    window.addEventListener("keydown", handleSelectionKeyDown);
    document.addEventListener("pointerdown", handleOutsidePointerDown);
    return () => {
      window.removeEventListener("keydown", handleSelectionKeyDown);
      document.removeEventListener("pointerdown", handleOutsidePointerDown);
    };
  }, [faceGroupSelectionMode, faceSelectionMenuOpen, groupPanelOpen, faceClusterAction]);

  useEffect(() => {
    if (!faceClusterAction) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    faceActionCancelRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!faceClusterActionBusyRef.current) setFaceClusterAction(null);
        return;
      }
      if (event.key !== "Tab") return;

      const dialog = faceActionDialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      const returnTarget = faceActionTriggerRef.current;
      if (returnTarget?.isConnected) returnTarget.focus();
      else faceSelectionToggleRef.current?.focus();
    };
  }, [faceClusterAction]);

  useEffect(() => {
    if (!groupDeleteConfirmOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    groupDeleteCancelRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!groupDeleteBusyRef.current) setGroupDeleteConfirmOpen(false);
        return;
      }
      if (event.key !== "Tab") return;

      const dialog = groupDeleteDialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (
        document.activeElement === dialog ||
        !dialog.contains(document.activeElement)
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      const returnTarget = groupDeleteTriggerRef.current;
      if (returnTarget?.isConnected) returnTarget.focus();
    };
  }, [groupDeleteConfirmOpen]);

  useEffect(() => {
    if (!groupPanelOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    groupPanelCloseRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (document.querySelector("#group-delete-confirmation, .action-confirmation[open]")) return;
        event.preventDefault();
        if (memberMenuRef.current) {
          memberMenuRef.current.querySelector("button")?.focus({ preventScroll: true });
          setMemberMenuID("");
          return;
        }
        setMemberMenuID("");
        setGroupPanelOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      if (document.querySelector("#group-delete-confirmation, .action-confirmation[open]")) return;

      const panel = groupPanelRef.current;
      if (!panel) return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (!panel.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      groupPanelTriggerRef.current?.focus();
    };
  }, [groupPanelOpen]);

  const activePhotoIDs = useMemo(
    () => new Set([...overview.pending_photo_ids, ...overview.processing_photo_ids]),
    [overview.pending_photo_ids, overview.processing_photo_ids],
  );

  const loadOverview = useCallback(
    async (signal?: AbortSignal, accessToken?: string) => {
      if (!supabase) throw new Error("Supabase is not configured.");
      let token = accessToken;
      if (!token) {
        const { data, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        token = data.session?.access_token;
      }
      if (!token) {
        router.replace("/");
        return;
      }
      const response = await fetch(`${api}/api/groups/${encodeURIComponent(groupId)}/face-groups`, {
        headers: { Authorization: `Bearer ${token}` },
        signal,
      });
      if (!response.ok) throw new Error((await response.text()) || "Could not load face groups.");
      const result = (await response.json()) as Overview;
      signal?.throwIfAborted();
      setOverview(result);
      setOverviewGroupId(groupId);
      setUploads((current) =>
        current.map((upload) => {
          if (!upload.photoId) return upload;
          if (result.failed_photo_ids.includes(upload.photoId)) {
            return { ...upload, state: "error", message: photoProcessingFailure };
          }
          if (
            result.pending_photo_ids.includes(upload.photoId) ||
            result.processing_photo_ids.includes(upload.photoId)
          ) {
            return { ...upload, state: "processing", message: "Finding faces…" };
          }
          if (upload.state === "processing")
            return { ...upload, state: "done", message: "Ready in a collection" };
          return upload;
        }),
      );
    },
    [groupId, router],
  );

  const requestRecluster = useCallback(async () => {
    if (!supabase) throw new Error("Supabase is not configured.");
    const { data, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    const token = data.session?.access_token;
    if (!token) throw new Error("Sign in before rebuilding face groups.");
    const response = await fetch(`${api}/api/groups/${encodeURIComponent(groupId)}/recluster`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error((await response.text()) || "Could not rebuild face groups.");
    setReclusterError("");
    await loadOverview();
  }, [groupId, loadOverview]);

  useEffect(() => {
    const controller = new AbortController();
    const signal = initialReadSignal(controller.signal);
    async function load() {
      if (!supabase) {
        setError("Supabase is not configured.");
        setLoading(false);
        return;
      }
      try {
        const { data, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        const session = data.session;
        const token = session?.access_token;
        if (!session || !token) {
          router.replace("/");
          return;
        }
        signal.throwIfAborted();
        const response = await fetch(`${api}/api/groups`, {
          headers: { Authorization: `Bearer ${token}` },
          signal,
        });
        if (!response.ok) throw new Error((await response.text()) || "Could not load your groups.");
        const groups = (await response.json()) as Group[];
        const currentGroup = groups.find((item) => item.id === groupId);
        if (!currentGroup) throw new Error("This group could not be found.");
        signal.throwIfAborted();
        setUserId(session.user.id);
        setExpiryClock(Date.now());
        setGroup(currentGroup);
        setMembersLoading(true);
        void fetch(`${api}/api/groups/${encodeURIComponent(groupId)}/members`, {
          headers: { Authorization: `Bearer ${token}` },
          signal,
        })
          .then(async (response) => {
            if (!response.ok) throw new Error("Could not load group members.");
            const result = (await response.json()) as GroupMember[];
            signal.throwIfAborted();
            setMembers(result);
          })
          .catch(() => {
            if (!controller.signal.aborted) setMembershipError("Could not load group members.");
          })
          .finally(() => {
            if (!controller.signal.aborted) setMembersLoading(false);
          });
        await loadOverview(signal, token);
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setError(initialReadError(loadError, "Could not load this group."));
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    setLoading(true);
    setError("");
    setGroup(null);
    setMembers([]);
    setMembershipError("");
    setMembersLoading(false);
    void load();
    return () => controller.abort();
  }, [groupId, loadOverview, router, readAttempt]);

  useEffect(() => {
    if (!hasPendingUploads) return;

    function confirmBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "true";
    }

    window.addEventListener("beforeunload", confirmBeforeUnload);
    return () => window.removeEventListener("beforeunload", confirmBeforeUnload);
  }, [hasPendingUploads]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    setUploadQueueLoaded(false);
    void loadUploads(userId, groupId)
      .then(async (savedUploads) => {
        if (cancelled) return;
        const storedUploads = savedUploads.filter((upload) => upload.state !== "error");
        const restored: UploadItem[] = storedUploads.map((stored) => ({
          id: stored.id,
          name: stored.name,
          photoId: stored.photoId,
          file: stored.file,
          userId: stored.userId,
          state: stored.state === "uploading" ? "queued" : stored.state,
          message:
            stored.state === "uploading" || stored.state === "queued"
              ? "Waiting to resume upload…"
              : stored.message,
        }));
        setUploads((current) => {
          const knownIds = new Set(current.map((upload) => upload.id));
          return [...current, ...restored.filter((upload) => !knownIds.has(upload.id))];
        });
        for (let index = 0; index < storedUploads.length; index++) {
          const stored = storedUploads[index];
          const item = restored[index];
          if ((stored.state === "queued" || stored.state === "uploading") && stored.file) {
            if (stored.state === "uploading") {
              await saveUpload({ ...stored, state: "queued", message: undefined });
            }
            enqueueUpload({ ...item, state: "queued" });
          } else if (stored.state === "queued" || stored.state === "uploading") {
            const failed: UploadItem = {
              ...item,
              state: "error",
              message: "The saved image is unavailable. Choose it again to upload.",
            };
            setUploads((current) =>
              current.map((upload) => (upload.id === item.id ? failed : upload)),
            );
            await saveUpload({
              ...stored,
              state: "error",
              file: undefined,
              message: failed.message,
            });
          }
        }
        setUploadQueueLoaded(true);
        pumpUploads();
      })
      .catch((storageError: unknown) => {
        if (!cancelled) {
          console.error("Could not restore photo upload queue", storageError);
          showToast("Some photos couldn’t be restored. Select them again to retry.", "error");
          setUploadQueueLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [groupId, userId]);

  useEffect(() => {
    for (const upload of uploads) {
      if (
        upload.userId &&
        (upload.state === "done" ||
          (upload.state === "error" && upload.message === photoProcessingFailure))
      ) {
        void removeUpload(`${upload.userId}:${groupId}:${upload.id}`).catch(() => undefined);
      }
    }
  }, [groupId, uploads]);

  useEffect(() => {
    if (activePhotoIDs.size === 0 && !["queued", "running"].includes(overview.recluster_status))
      return;
    const interval = window.setInterval(() => {
      void loadOverview().catch((pollError: unknown) => {
        console.error("Could not refresh photo processing status", pollError);
      });
    }, 3000);
    return () => window.clearInterval(interval);
  }, [activePhotoIDs, loadOverview, overview.recluster_status]);

  useEffect(() => {
    if (!uploadQueueLoaded || uploading) return;
    const photoIDs = uploads
      .filter((upload) => ["processing", "done"].includes(upload.state) && upload.photoId)
      .map((upload) => upload.photoId as string)
      .sort();
    if (photoIDs.length === 0) return;
    const signature = photoIDs.join(":");
    if (reclusterRequested.current.has(signature)) return;
    reclusterRequested.current.add(signature);
    void requestRecluster().catch((failure: unknown) => {
      reclusterRequested.current.delete(signature);
      setReclusterError(
        failure instanceof Error ? failure.message : "Could not rebuild face groups.",
      );
      if (!reclusterFailureNotified.current) {
        reclusterFailureNotified.current = true;
        showToast("Photo grouping needs attention.", "error");
      }
    });
  }, [uploadQueueLoaded, uploading, uploads, requestRecluster]);

  async function processUpload(upload: UploadItem) {
    if (!upload.file || !upload.userId) {
      setUploads((current) =>
        current.map((item) =>
          item.id === upload.id
            ? {
                ...item,
                state: "error",
                message: "The saved image is unavailable. Choose it again.",
              }
            : item,
        ),
      );
      return;
    }
    const key = `${upload.userId}:${groupId}:${upload.id}`;
    const stored: StoredUpload = {
      key,
      userId: upload.userId,
      groupId,
      id: upload.id,
      name: upload.name,
      file: upload.file,
      photoId: upload.photoId ?? upload.id,
      state: "uploading",
    };
    setUploads((current) =>
      current.map((item) =>
        item.id === upload.id
          ? { ...item, state: "uploading", message: "Uploading originals and previews…" }
          : item,
      ),
    );
    try {
      await saveUpload(stored);
      const photo = await uploadPhoto(upload.file, groupId, stored.photoId);
      const confirmed: StoredUpload = {
        ...stored,
        file: undefined,
        photoId: photo.id,
        state: "processing",
        message: "Finding faces…",
      };
      await saveUpload(confirmed);
      setUploads((current) =>
        current.map((item) =>
          item.id === upload.id
            ? {
                ...item,
                file: undefined,
                photoId: photo.id,
                state: "processing",
                message: "Finding faces…",
              }
            : item,
        ),
      );
      setOverview((current) => ({
        ...current,
        pending_photo_ids: [...new Set([...current.pending_photo_ids, photo.id])],
      }));
    } catch (uploadError) {
      const message =
        uploadError instanceof Error ? uploadError.message : "Could not upload this photo.";
      setUploads((current) =>
        current.map((item) =>
          item.id === upload.id ? { ...item, state: "error", message } : item,
        ),
      );
      try {
        await saveUpload({ ...stored, state: "error", message });
      } catch {
        // The in-memory error still triggers a toast.
      }
    }
  }

  function enqueueUpload(upload: UploadItem) {
    if (queuedOrRunningUploadIDs.current.has(upload.id)) return;
    queuedOrRunningUploadIDs.current.add(upload.id);
    uploadJobs.current.push(upload);
  }

  function pumpUploads() {
    while (activeUploadJobs.current < maxConcurrentPhotoUploads && uploadJobs.current.length > 0) {
      const upload = uploadJobs.current.shift();
      if (!upload) break;
      activeUploadJobs.current += 1;
      setUploading(true);
      void processUpload(upload).finally(() => {
        activeUploadJobs.current -= 1;
        queuedOrRunningUploadIDs.current.delete(upload.id);
        if (activeUploadJobs.current === 0 && uploadJobs.current.length === 0) {
          setUploading(false);
          void loadOverview().catch(() => undefined);
        }
        pumpUploads();
      });
    }
  }

  async function handleFilesSelected(files: FileList | File[]) {
    const selectedFiles = Array.from(files);
    if (!selectedFiles.length) return;

    const unsupported = selectedFiles.some((file) => !allowedTypes.has(file.type));
    const invalidSize = selectedFiles.some((file) => file.size <= 0 || file.size > maxFileSize);
    if (unsupported || invalidSize) {
      showToast("Choose non-empty JPEG, PNG, or WebP images up to 10 MB.", "error");
    }

    const valid = selectedFiles
      .filter((file) => allowedTypes.has(file.type) && file.size > 0 && file.size <= maxFileSize)
      .map((file) => ({ id: crypto.randomUUID(), file }));
    if (!valid.length) return;

    uploadBatchNotice.current = { error: false, completion: false };
    setUploads((current) => [
      ...current,
      ...valid.map(({ id, file }): UploadItem => ({
        id,
        name: file.name,
        file,
        userId,
        state: "queued",
      })),
    ]);

    await Promise.all(
      valid.map(async ({ id, file }) => {
        const stored: StoredUpload = {
          key: `${userId}:${groupId}:${id}`,
          userId,
          groupId,
          id,
          name: file.name,
          file,
          photoId: id,
          state: "queued",
        };
        try {
          await saveUpload(stored);
          enqueueUpload({ id, name: file.name, file, userId, state: "queued" });
        } catch {
          setUploads((current) =>
            current.map((item) =>
              item.id === id
                ? {
                    ...item,
                    file: undefined,
                    state: "error",
                    message:
                      "Could not save this photo in browser storage. Choose it again to upload.",
                  }
                : item,
            ),
          );
        }
      }),
    );
    pumpUploads();
  }

  async function onFilesSelected(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    await handleFilesSelected(input.files ?? []);
    input.value = "";
  }

  async function deleteGroup() {
    if (!group) return;
    groupDeleteBusyRef.current = true;
    setDeleting(true);
    setDeleteError("");
    try {
      if (!supabase) throw new Error("Supabase is not configured.");
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const token = data.session?.access_token;
      if (!token) throw new Error("Sign in before deleting this group.");
      const response = await fetch(`${api}/api/groups/${encodeURIComponent(groupId)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        throw new Error((await response.text()) || "Could not delete this group.");
      }
      router.replace("/groups");
    } catch (deleteFailure) {
      setDeleteError(
        deleteFailure instanceof Error ? deleteFailure.message : "Could not delete this group.",
      );
    } finally {
      groupDeleteBusyRef.current = false;
      setDeleting(false);
    }
  }

  async function renameGroup() {
    const name = groupNameDraft.trim();
    if (!name) {
      setGroupNameError("Enter a group name.");
      return;
    }
    if (!group || name === group.name) {
      setEditingGroupName(false);
      setGroupNameError("");
      return;
    }
    setSavingGroupName(true);
    setGroupNameError("");
    try {
      if (!supabase) throw new Error("Supabase is not configured.");
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const token = data.session?.access_token;
      if (!token) throw new Error("Sign in before renaming this group.");
      const response = await fetch(`${api}/api/groups/${encodeURIComponent(groupId)}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) throw new Error((await response.text()) || "Could not rename this group.");
      const updatedGroup = (await response.json()) as Group;
      setGroup((current) => current ? { ...current, name: updatedGroup.name } : current);
      setGroupNameDraft(updatedGroup.name);
      setEditingGroupName(false);
    } catch (renameFailure) {
      setGroupNameError(renameFailure instanceof Error ? renameFailure.message : "Could not rename this group.");
    } finally {
      setSavingGroupName(false);
    }
  }

  function cancelGroupRename() {
    if (savingGroupName || !group) return;
    setEditingGroupName(false);
    setGroupNameDraft(group.name);
    setGroupNameError("");
  }

  async function fetchInviteLink() {
    if (!supabase) throw new Error("Supabase is not configured.");
    const { data, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    const token = data.session?.access_token;
    if (!token) throw new Error("Sign in before copying an invite link.");

    const response = await fetch(`${api}/api/groups/${encodeURIComponent(groupId)}/invites`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error((await response.text()) || "Could not get an invite link.");
    const invitation = (await response.json()) as { token: string; expires_at: string };
    if (typeof invitation.token !== "string" || !invitation.token.trim()) {
      throw new Error("The server returned an empty invite link. Try again.");
    }
    return {
      url: new URL(`/invite/${encodeURIComponent(invitation.token)}`, location.origin).href,
      expiresAt: Date.parse(invitation.expires_at),
      groupID: groupId,
    };
  }

  async function copyCurrentInviteLink() {
    if (inviteBusy) return;
    setInviteBusy(true);
    setInviteFeedback("");
    setInviteError("");
    setShowInviteLink(false);
    const cached =
      inviteLink?.groupID === groupId && inviteLink.expiresAt > Date.now() ? inviteLink : null;
    const pendingLink = cached ? Promise.resolve(cached) : fetchInviteLink();

    // Start the write during the click while the invite request is still pending.
    let copied: Promise<boolean> = Promise.resolve(false);
    try {
      if (cached && navigator.clipboard?.writeText) {
        copied = navigator.clipboard.writeText(cached.url).then(() => true, () => false);
      } else if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
        const text = pendingLink.then(({ url }) => new Blob([url], { type: "text/plain" }));
        void text.catch(() => {});
        copied = navigator.clipboard.write([new ClipboardItem({ "text/plain": text })])
          .then(() => true, () => false);
      }
    } catch {
      // Keep the fetched URL available when automatic copying is unsupported.
    }

    try {
      setInviteLink(await pendingLink);
      if (await copied) setInviteFeedback("Link copied.");
      else {
        setShowInviteLink(true);
        setInviteFeedback("Copy the link below to share it.");
      }
    } catch (failure) {
      setInviteError(failure instanceof Error ? failure.message : "Could not get an invite link.");
    } finally {
      setInviteBusy(false);
    }
  }

  useEffect(() => {
    if (!groupPanelOpen || !memberMenuID) return;

    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !memberMenuRef.current?.contains(event.target)) {
        setMemberMenuID("");
      }
    }

    const drawer = groupPanelRef.current;
    function dismissOnLayoutChange() {
      const actions = memberMenuRef.current;
      if (actions?.contains(document.activeElement)) {
        actions.querySelector("button")?.focus({ preventScroll: true });
      }
      setMemberMenuID("");
    }

    document.addEventListener("pointerdown", dismissOutside);
    drawer?.addEventListener("scroll", dismissOnLayoutChange);
    window.addEventListener("resize", dismissOnLayoutChange);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      drawer?.removeEventListener("scroll", dismissOnLayoutChange);
      window.removeEventListener("resize", dismissOnLayoutChange);
    };
  }, [groupPanelOpen, memberMenuID]);

  async function leaveGroup() {
    if (!group || group.is_owner || leaving || uploading) return;
    setLeaving(true);
    setLeaveError("");
    try {
      if (!supabase) throw new Error("Supabase is not configured.");
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      if (!data.session) throw new Error("Sign in before leaving this group.");
      const { access_token, user } = data.session;
      const response = await fetch(
        `${api}/api/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(user.id)}`,
        { method: "DELETE", headers: { Authorization: `Bearer ${access_token}` } },
      );
      if (!response.ok) throw new Error((await response.text()) || "Could not leave this group.");
      showToast("You left the group.");
      router.replace("/groups");
    } catch (failure) {
      setLeaveError(failure instanceof Error ? failure.message : "Could not leave this group.");
      setLeaving(false);
    }
  }

  async function removeMember(member: GroupMember) {
    setMemberBusy(member.user_id);
    setMembershipError("");
    try {
      const { data, error: sessionError } = await supabase!.auth.getSession();
      if (sessionError) throw sessionError;
      const token = data.session?.access_token;
      if (!token) throw new Error("Sign in before managing group members.");
      const response = await fetch(
        `${api}/api/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(member.user_id)}`,
        { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
      );
      if (!response.ok) throw new Error((await response.text()) || "Could not remove member.");
      setMembers((current) => current.filter((item) => item.user_id !== member.user_id));
    } catch (removeFailure) {
      setMembershipError(
        removeFailure instanceof Error ? removeFailure.message : "Could not remove member.",
      );
    } finally {
      setMemberBusy("");
    }
  }

  const totalPhotos = overview.photo_count;
  const [expiryClock, setExpiryClock] = useState<number | null>(null);
  const expiryTime = group?.expires_at ? Date.parse(group.expires_at) : null;
  useEffect(() => {
    if (expiryTime === null) return;
    const timer = window.setTimeout(() => {
      setExpiryClock(Date.now());
      setGroupPanelOpen(false);
    }, Math.max(0, expiryTime - Date.now()));
    return () => window.clearTimeout(timer);
  }, [expiryTime]);
  const expired = expiryTime !== null && expiryClock !== null && expiryClock >= expiryTime;
  const remainingDays = expiryTime === null ? null : Math.max(1, Math.ceil((expiryTime - Date.now()) / 86_400_000));

  const processingCount = activePhotoIDs.size;
  const facesProcessing =
    processingCount > 0 || ["queued", "running"].includes(overview.recluster_status);
  const photosInProgress = processingCount > 0 || uploads.some(
    (upload) => upload.state === "queued" || upload.state === "uploading" || upload.state === "processing",
  );
  const galleryStatus =
    overviewGroupId === groupId && overview.face_groups.length === 0
      ? photosInProgress
        ? "processing"
        : totalPhotos === 0 && !facesProcessing
          ? "empty"
          : null
      : null;
  const selectedFaceGroupSet = useMemo(() => new Set(selectedFaceGroupIDs), [selectedFaceGroupIDs]);
  const allSelected = overview.face_groups.length > 0 && overview.face_groups.every((item) => selectedFaceGroupSet.has(item.id));
  const selectAllLabel = allSelected ? "Deselect all" : "Select all";
  // Mirrors the server's merge rule: the first selected group's name wins,
  // otherwise the first named group in selection order. Names are never combined.
  const selectedFaceNames = selectedFaceGroupIDs.map(
    (id) => overview.face_groups.find((face) => face.id === id)?.name ?? null,
  );
  const retainedMergeName = selectedFaceNames.find((name): name is string => Boolean(name)) ?? null;
  const droppedMergeNames = Array.from(
    new Set(
      selectedFaceNames.filter(
        (name): name is string => Boolean(name) && name !== retainedMergeName,
      ),
    ),
  );

  function toggleFaceGroupSelection(faceGroupID: string) {
    setSelectedFaceGroupIDs((current) =>
      current.includes(faceGroupID)
        ? current.filter((id) => id !== faceGroupID)
        : [...current, faceGroupID],
    );
  }

  function finishFaceGroupSelection() {
    setFaceGroupSelectionMode(false);
    setSelectedFaceGroupIDs([]);
  }

  function closeFaceSelectionMenu() {
    setFaceSelectionMenuOpen(false);
    finishFaceGroupSelection();
  }

  function openFaceClusterConfirmation(
    action: FaceClusterAction,
    trigger: HTMLButtonElement,
  ) {
    faceActionTriggerRef.current = trigger;
    setFaceClusterActionError("");
    setFaceClusterAction(action);
  }

  async function performFaceClusterAction() {
    if (!faceClusterAction || faceClusterActionBusy || selectedFaceGroupIDs.length === 0) return;
    if (faceClusterAction === "merge" && selectedFaceGroupIDs.length < 2) return;
    if (processingCount > 0) {
      setFaceClusterActionError("Wait for photo processing to finish before editing face groups.");
      return;
    }

    faceClusterActionBusyRef.current = true;
    setFaceClusterActionBusy(true);
    setFaceClusterActionError("");
    try {
      if (!supabase) throw new Error("Supabase is not configured.");
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const token = data.session?.access_token;
      if (!token) throw new Error("Sign in before editing face groups.");

      const response = await fetch(
        `${api}/api/groups/${encodeURIComponent(groupId)}/face-groups/${faceClusterAction}`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ cluster_ids: selectedFaceGroupIDs }),
        },
      );
      if (!response.ok) {
        throw new Error((await response.text()) || `Could not ${faceClusterAction} face groups.`);
      }

      setFaceClusterAction(null);
      setFaceClusterActionError("");
      setFaceSelectionMenuOpen(false);
      finishFaceGroupSelection();
      void loadOverview().catch((failure: unknown) => {
        const message =
          failure instanceof Error ? failure.message : "Face groups changed but could not refresh.";
        showToast(`Face groups changed, but the gallery could not refresh: ${message}`, "error");
      });
    } catch (failure) {
      setFaceClusterActionError(
        failure instanceof Error ? failure.message : `Could not ${faceClusterAction} face groups.`,
      );
    } finally {
      faceClusterActionBusyRef.current = false;
      setFaceClusterActionBusy(false);
    }
  }

  useSlowServerStatus(loading, `${groupId}:${readAttempt}`);

  return (
    <main className="groups-shell ios-group-page">
      <motion.section
        className="gallery-content"
        aria-labelledby="gallery-title"
        initial={shouldReduceMotion ? false : { opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: shouldReduceMotion ? 0 : 0.34, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="group-page-navigation">
          <GroupPickerDrawer currentGroupID={group?.id} onOpenChange={setGroupPickerOpen} />
          {group && !expired && (
            <button
              ref={groupPanelTriggerRef}
              className="back-link group-panel-trigger"
              type="button"
              aria-haspopup="dialog"
              aria-expanded={groupPanelOpen}
              aria-controls="group-details-panel"
              onClick={() => setGroupPanelOpen(true)}
            >
              <span>This group</span>
              <span aria-hidden="true">→</span>
            </button>
          )}
        </div>
        {loading && !group ? (
          <GroupSkeleton />
        ) : expired ? (
          <div className="gallery-empty" role="status">
            <h2>This group has expired</h2>
            <Link href="/groups">View your groups</Link>
          </div>
        ) : error ? (
          <div className="gallery-error" role="alert">
            <h1>Couldn’t open this group</h1>
            <p>{error}</p>
            <button className="upload-button" type="button" onClick={() => setReadAttempt((attempt) => attempt + 1)}>Try again</button>
            <Link className="upload-button" href="/groups">
              Back to groups
            </Link>
          </div>
        ) : group ? (
          <>
            <motion.div
              className="gallery-heading"
              initial={shouldReduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: shouldReduceMotion ? 0 : 0.3,
                delay: shouldReduceMotion ? 0 : 0.04,
              }}
            >
              <div className="gallery-heading-copy">
                <h1 id="gallery-title">{group.name}</h1>
                <p className="subtext">
                  {loading ? <Skeleton className="h-4 w-36 rounded-md" /> : (
                    <>{totalPhotos} {totalPhotos === 1 ? "photo" : "photos"} in collections</>
                  )}
                  {!loading && processingCount > 0 && (
                    <span className="processing-note"> · {processingCount} processing</span>
                  )}
                </p>
              </div>
            </motion.div>

            <motion.section
              className={`photo-upload-card${uploading ? " is-uploading" : ""}`}
              aria-labelledby="upload-title"
              initial={shouldReduceMotion ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: shouldReduceMotion ? 0 : 0.3,
                delay: shouldReduceMotion ? 0 : 0.06,
              }}
            >
              <input
                id="gallery-file-input"
                className="visually-hidden file-input"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                aria-label="Add photos to this group"
                disabled={uploading || deleting || !uploadQueueLoaded}
                multiple
                onChange={onFilesSelected}
              />
              <label
                htmlFor="gallery-file-input"
                className={`photo-dropzone${isDraggingFiles ? " is-dragging" : ""}`}
                aria-disabled={uploading || deleting || !uploadQueueLoaded}
                onDragEnter={(event) => { event.preventDefault(); if (!uploading && !deleting) setIsDraggingFiles(true); }}
                onDragOver={(event) => event.preventDefault()}
                onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDraggingFiles(false); }}
                onDrop={(event) => { event.preventDefault(); setIsDraggingFiles(false); if (!uploading && !deleting && uploadQueueLoaded) void handleFilesSelected(event.dataTransfer.files); }}
              >
                <div className="photo-dropzone-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none">
                    <path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <div className="photo-upload-copy">
                  <h2 id="upload-title">Add photos</h2>
                  <p>
                    {hasPendingUploads
                      ? "Keep this tab open until uploads finish. Closing or reloading it will interrupt uploads."
                      : "Drop your photos here, or click anywhere to browse."}
                  </p>
                </div>
              </label>
            </motion.section>

            {typeof document !== "undefined" &&
              createPortal(
                <AnimatePresence>
                  {groupPanelOpen && (
                    <motion.div
                      className="group-drawer-backdrop"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: shouldReduceMotion ? 0 : 0.18 }}
                      onMouseDown={(event) => {
                        if (event.target === event.currentTarget) {
                          setMemberMenuID("");
                          setGroupPanelOpen(false);
                        }
                      }}
                    >
                      <motion.aside
                        ref={groupPanelRef}
                        id="group-details-panel"
                        className="group-drawer-panel"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="group-drawer-title"
                        tabIndex={-1}
                        initial={shouldReduceMotion ? { opacity: 0 } : { x: "100%" }}
                        animate={{ x: 0, opacity: 1 }}
                        exit={shouldReduceMotion ? { opacity: 0 } : { x: "100%" }}
                        transition={{
                          type: "spring",
                          stiffness: shouldReduceMotion ? 1000 : 340,
                          damping: 34,
                          mass: 0.85,
                        }}
                      >
                        <div className="group-drawer-header">
                          <div>
                            <p className="eyebrow">GROUP DETAILS</p>
                            <div className="group-title-row">
                              {editingGroupName ? (
                                <form className="group-name-editor" onSubmit={(event) => { event.preventDefault(); void renameGroup(); }}>
                                  <input
                                    id="group-drawer-title"
                                    autoFocus
                                    aria-label="Group name"
                                    autoComplete="off"
                                    autoCorrect="off"
                                    autoCapitalize="off"
                                    spellCheck={false}
                                    value={groupNameDraft}
                                    size={Math.max(1, groupNameDraft.length)}
                                    maxLength={120}
                                    disabled={savingGroupName}
                                    onChange={(event) => { setGroupNameDraft(event.target.value); setGroupNameError(""); }}
                                    onKeyDown={(event) => {
                                      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancelGroupRename(); }
                                    }}
                                  />
                                </form>
                              ) : <h2 id="group-drawer-title">{group.name}</h2>}
                              {group.is_owner && !editingGroupName && <button className="group-name-edit-button" type="button" aria-label="Rename group" title="Rename group" onClick={() => { setGroupNameDraft(group.name); setGroupNameError(""); setEditingGroupName(true); }}>
                                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z" /><path d="m15 5 4 4" /></svg>
                              </button>}
                            </div>
                            {groupNameError && <p className="group-name-error" role="alert">{groupNameError}</p>}
                            <p>
                              {remainingDays === null
                                ? "No expiration"
                                : `Expires in ${remainingDays} ${remainingDays === 1 ? "day" : "days"}`}
                              {group.expires_at && (
                                <>
                                  <br />
                                  <time dateTime={group.expires_at}>{new Date(group.expires_at).toLocaleString()}</time>
                                </>
                              )}
                            </p>
                          </div>
                          <button
                            ref={groupPanelCloseRef}
                            className="group-drawer-close"
                            type="button"
                            aria-label="Close group details"
                            onClick={() => {
                              setMemberMenuID("");
                              setGroupPanelOpen(false);
                            }}
                          >
                            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                              <path d="m6 6 12 12M18 6 6 18" />
                            </svg>
                          </button>
                        </div>

                        {group.is_owner && (
                          <div className="group-drawer-actions">
                            <div className="group-drawer-invite-copy">
                              <h3>Invite people</h3>
                              <p>Copy a link to share this group.</p>
                            </div>
                            <motion.button
                              className="primary-button invite-create-button"
                              type="button"
                              disabled={inviteBusy}
                              aria-busy={inviteBusy}
                              onClick={() => void copyCurrentInviteLink()}
                              whileTap={shouldReduceMotion ? undefined : { scale: 0.98 }}
                            >
                              {inviteBusy ? (
                                <LoadingLabel>Preparing link…</LoadingLabel>
                              ) : inviteFeedback === "Link copied." ? (
                                <span role="status">Link copied</span>
                              ) : showInviteLink ? "Copy link" : "Copy invite link"}
                            </motion.button>
                            {inviteFeedback && inviteFeedback !== "Link copied." && (
                              <p className="membership-notice" role="status">{inviteFeedback}</p>
                            )}
                            {showInviteLink && inviteLink?.groupID === groupId && (
                              <input
                                className="group-drawer-invite-link"
                                aria-label="Invite link"
                                value={inviteLink.url}
                                readOnly
                                onFocus={(event) => event.currentTarget.select()}
                              />
                            )}
                            {inviteError && <p className="error" role="alert">{inviteError}</p>}
                          </div>
                        )}

                        {membershipError && <p className="error" role="alert">{membershipError}</p>}

                        <div className="group-drawer-member-heading">
                          <h3>Members</h3>
                          {!membersLoading && !membershipError && <span aria-label={`${members.length} members`}>{members.length}</span>}
                        </div>
                        {membersLoading && <p role="status"><LoadingLabel>Loading members…</LoadingLabel></p>}
                        <ul className="member-list" aria-label="Group members">
                          {members.map((member) => (
                            <li key={member.user_id}>
                              <div className="member-identity">
                                <span className="member-avatar" aria-hidden="true">
                                  {member.avatar_url ? (
                                    <img
                                      src={member.avatar_url}
                                      alt=""
                                      referrerPolicy="no-referrer"
                                      onError={() =>
                                        setMembers((current) =>
                                          current.map((item) =>
                                            item.user_id === member.user_id
                                              ? { ...item, avatar_url: "" }
                                              : item,
                                          ),
                                        )
                                      }
                                    />
                                  ) : (
                                    member.display_name?.trim().charAt(0).toUpperCase() ||
                                    (member.is_owner ? "O" : "M")
                                  )}
                                </span>
                                <span className="member-copy">
                                  <span className="member-name">
                                    {member.display_name ||
                                      (member.is_owner ? "Group owner" : "Group member")}
                                  </span>
                                  <span className="member-role">
                                    {member.is_owner ? "Owner" : "Member"}
                                  </span>
                                </span>
                              </div>
                              {group.is_owner && !member.is_owner && (
                                <div
                                  className="member-actions"
                                  ref={memberMenuID === member.user_id ? memberMenuRef : undefined}
                                >
                                  <button
                                    className="member-actions-trigger"
                                    type="button"
                                    aria-label={`Actions for ${member.display_name || "group member"}`}
                                    aria-expanded={memberMenuID === member.user_id}
                                    aria-controls={memberMenuID === member.user_id ? `member-actions-${member.user_id}` : undefined}
                                    disabled={!!memberBusy}
                                    aria-busy={memberBusy === member.user_id}
                                    onClick={(event) => {
                                      if (memberMenuID === member.user_id) {
                                        setMemberMenuID("");
                                        return;
                                      }
                                      const trigger = event.currentTarget.getBoundingClientRect();
                                      const drawer = groupPanelRef.current?.getBoundingClientRect();
                                      if (!drawer) return;
                                      const spaceAbove = trigger.top - Math.max(0, drawer.top);
                                      const spaceBelow = Math.min(window.innerHeight, drawer.bottom) - trigger.bottom;
                                      // The panel is 58px tall with a 10px gap.
                                      setMemberMenuBelow(spaceAbove < 68 && spaceBelow > spaceAbove);
                                      setMemberMenuID(member.user_id);
                                    }}
                                  >
                                    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                                      <path d="M4 6h16M4 12h16M4 18h16" />
                                    </svg>
                                  </button>
                                  <AnimatePresence>
                                    {memberMenuID === member.user_id && (
                                      <SelectionPanel
                                        id={`member-actions-${member.user_id}`}
                                        className={`face-selection-menu member-actions-panel${memberMenuBelow ? " opens-below" : ""}`}
                                        label={`Actions for ${member.display_name || "group member"}`}
                                        compact
                                      >
                                        <button
                                          className="face-selection-menu-item is-destructive"
                                          type="button"
                                          onClick={() => {
                                            memberMenuRef.current?.querySelector("button")?.focus();
                                            setMemberMenuID("");
                                            setConfirmation({
                                              title: `Remove ${member.display_name || "this member"}?`,
                                              description: "This member will lose access to the group.",
                                              label: "Remove member",
                                              run: () => removeMember(member),
                                            });
                                          }}
                                        >
                                          Kick
                                        </button>
                                      </SelectionPanel>
                                    )}
                                  </AnimatePresence>
                                </div>
                              )}
                            </li>
                          ))}
                        </ul>

                        {group.is_owner ? (
                          <footer className="group-drawer-footer">
                            <div className="group-drawer-danger-zone">
                              <div>
                                <h3>Delete group</h3>
                                <p>Delete this group and its photos permanently.</p>
                              </div>
                              <button
                                ref={groupDeleteTriggerRef}
                                className="group-drawer-delete-button"
                                type="button"
                                aria-label={deleting ? "Deleting group" : "Delete group and its photos"}
                                title={deleting ? "Deleting group" : "Delete group"}
                                disabled={deleting || uploading}
                                aria-busy={deleting}
                                onClick={() => {
                                  setDeleteError("");
                                  setGroupDeleteConfirmOpen(true);
                                }}
                              >
                                {deleting ? (
                                  <Spinner />
                                ) : (
                                  <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6" />
                                  </svg>
                                )}
                              </button>
                              {deleteError && (
                                <p className="error" role="alert">
                                  {deleteError}
                                </p>
                              )}
                            </div>
                          </footer>
                        ) : (
                          <footer className="group-drawer-footer">
                            <div className="group-drawer-danger-zone">
                              <div>
                                <h3>Leave group</h3>
                                <p>You’ll lose access. Photos you uploaded will stay in the group.</p>
                              </div>
                              <button
                                className="group-drawer-delete-button"
                                type="button"
                                aria-label="Leave group"
                                title="Leave group"
                                disabled={leaving || uploading}
                                aria-busy={leaving}
                                onClick={() => setConfirmation({
                                  title: `Leave “${group.name}”?`,
                                  description: "You’ll lose access to the group. Photos you uploaded will stay in the group.",
                                  label: "Leave group",
                                  run: leaveGroup,
                                })}
                              >
                                {leaving ? <Spinner /> : (
                                  <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M11 4H5v16h6m3-12 4 4-4 4m-5-4h9" />
                                  </svg>
                                )}
                              </button>
                              {leaveError && <p className="error" role="alert">{leaveError}</p>}
                            </div>
                          </footer>
                        )}
                      </motion.aside>
                    </motion.div>
                  )}
                </AnimatePresence>,
                document.body,
              )}

            {typeof document !== "undefined" &&
              createPortal(
                <AnimatePresence>
                  {faceClusterAction && (
                    <motion.div
                      key="face-cluster-confirmation"
                      id="face-cluster-confirmation"
                      className="face-cluster-confirm-backdrop"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: shouldReduceMotion ? 0 : 0.16 }}
                      onMouseDown={(event) => {
                        if (
                          event.target === event.currentTarget &&
                          !faceClusterActionBusyRef.current
                        ) {
                          setFaceClusterAction(null);
                          setFaceClusterActionError("");
                        }
                      }}
                    >
                      <motion.section
                        ref={faceActionDialogRef}
                        className="face-cluster-confirm-dialog"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="face-cluster-confirm-title"
                        aria-describedby={
                          faceClusterAction === "merge"
                            ? "face-cluster-confirm-description face-cluster-merge-name"
                            : "face-cluster-confirm-description"
                        }
                        tabIndex={-1}
                        initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.97 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 }}
                        transition={{ duration: shouldReduceMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
                      >
                        <p className="face-cluster-confirm-eyebrow">
                          {faceClusterAction === "merge" ? "COMBINE FACE GROUPS" : "REMOVE FACE DATA"}
                        </p>
                        <h2 id="face-cluster-confirm-title">
                          {faceClusterAction === "merge"
                            ? `Merge ${selectedFaceGroupIDs.length} face groups?`
                            : `Remove ${selectedFaceGroupIDs.length} face ${selectedFaceGroupIDs.length === 1 ? "group" : "groups"}?`}
                        </h2>
                        <p id="face-cluster-confirm-description">
                          {faceClusterAction === "merge"
                            ? "The selected groups become one. The first selected group is kept, and future clustering preserves the merge. Photos are not deleted."
                            : "This permanently removes the selected groups’ face detections and face data. Their photos remain in All Photos. This can’t be undone."}
                        </p>
                        {faceClusterAction === "merge" && (
                          <p id="face-cluster-merge-name">
                            {retainedMergeName
                              ? `The merged group will be named “${retainedMergeName}”.`
                              : "None of the selected groups has a name, so the merged group will be unnamed."}
                            {droppedMergeNames.length > 0 &&
                              ` ${droppedMergeNames.map((name) => `“${name}”`).join(", ")} will not be kept.`}
                          </p>
                        )}
                        {faceClusterActionError && (
                          <p className="face-cluster-confirm-error" role="alert">
                            {faceClusterActionError}
                          </p>
                        )}
                        <div className="face-cluster-confirm-actions">
                          <button
                            ref={faceActionCancelRef}
                            className="face-cluster-confirm-cancel"
                            type="button"
                            disabled={faceClusterActionBusy}
                            onClick={() => {
                              setFaceClusterAction(null);
                              setFaceClusterActionError("");
                            }}
                          >
                            Cancel
                          </button>
                          <button
                            ref={faceActionConfirmRef}
                            className={`face-cluster-confirm-submit${faceClusterAction === "remove" ? " is-destructive" : ""}`}
                            type="button"
                            disabled={faceClusterActionBusy}
                            aria-busy={faceClusterActionBusy}
                            onClick={() => void performFaceClusterAction()}
                          >
                            {faceClusterActionBusy ? (
                              <LoadingLabel>
                                {faceClusterAction === "merge" ? "Merging…" : "Removing…"}
                              </LoadingLabel>
                            ) : faceClusterAction === "merge" ? (
                              "Merge groups"
                            ) : (
                              "Remove groups"
                            )}
                          </button>
                        </div>
                      </motion.section>
                    </motion.div>
                  )}
                </AnimatePresence>,
                document.body,
              )}

            {typeof document !== "undefined" &&
              createPortal(
                <AnimatePresence>
                  {groupDeleteConfirmOpen && group && (
                    <motion.div
                      key="group-delete-confirmation"
                      id="group-delete-confirmation"
                      className="face-cluster-confirm-backdrop"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: shouldReduceMotion ? 0 : 0.16 }}
                      onMouseDown={(event) => {
                        if (event.target === event.currentTarget && !groupDeleteBusyRef.current) {
                          setGroupDeleteConfirmOpen(false);
                        }
                      }}
                    >
                      <motion.section
                        ref={groupDeleteDialogRef}
                        className="face-cluster-confirm-dialog"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="group-delete-confirm-title"
                        aria-describedby="group-delete-confirm-description"
                        tabIndex={-1}
                        initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.97 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 }}
                        transition={{ duration: shouldReduceMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
                      >
                        <p className="face-cluster-confirm-eyebrow">DELETE GROUP</p>
                        <h2 id="group-delete-confirm-title">
                          Delete “{group.name}” and its photos?
                        </h2>
                        <p id="group-delete-confirm-description">
                          This permanently deletes the group and all of its photos. This action can’t be undone.
                        </p>
                        {deleteError && (
                          <p className="face-cluster-confirm-error" role="alert">
                            {deleteError}
                          </p>
                        )}
                        <div className="face-cluster-confirm-actions">
                          <button
                            ref={groupDeleteCancelRef}
                            className="face-cluster-confirm-cancel"
                            type="button"
                            disabled={deleting}
                            onClick={() => setGroupDeleteConfirmOpen(false)}
                          >
                            Cancel
                          </button>
                          <button
                            className="face-cluster-confirm-submit is-destructive"
                            type="button"
                            disabled={deleting}
                            aria-busy={deleting}
                            onClick={() => void deleteGroup()}
                          >
                            {deleting ? <LoadingLabel>Deleting group…</LoadingLabel> : "Delete group"}
                          </button>
                        </div>
                      </motion.section>
                    </motion.div>
                  )}
                </AnimatePresence>,
                document.body,
              )}

            {loading ? (
              <div role="status" aria-label="Loading collections" aria-busy="true">
                <GroupCollectionSkeleton />
              </div>
            ) : <>
            {overview.photo_count > 0 && (
              <motion.div
                className="collection-grid ios-collection-grid all-photos-option"
                initial="hidden"
                animate="show"
              >
                <motion.div
                  className="ios-collection-motion-wrap"
                  variants={{ hidden: { opacity: 0, y: 10 }, show: { opacity: 1, y: 0 } }}
                >
                  <Link
                    className="collection-card relative"
                    href={`/groups/${encodeURIComponent(groupId)}/gallery/all`}
                    prefetch={true}
                    aria-label={`View all ${overview.photo_count} photos`}
                  >
                    <LinkPendingStatus />
                    <div className="collection-cover no-face-cover">
                      <span aria-hidden="true">▧</span>
                      <span className="collection-badge">{overview.photo_count}</span>
                    </div>
                    <div className="collection-card-copy">
                      <h2>View all photos</h2>
                      <p>Available as soon as uploads finish</p>
                    </div>
                  </Link>
                </motion.div>
              </motion.div>
            )}
            {userId && group.id === groupId && (
              <FaceGroupGuide
                key={JSON.stringify([userId, groupId])}
                canOpen={
                  overviewGroupId === groupId &&
                  overview.face_groups.length > 0 &&
                  !groupPickerOpen &&
                  !groupPanelOpen &&
                  !groupDeleteConfirmOpen &&
                  !faceSelectionMenuOpen &&
                  !faceGroupSelectionMode &&
                  !faceClusterAction
                }
                returnFocusRef={faceSelectionToggleRef}
                fallbackFocusRef={faceSectionHeadingRef}
              />
            )}
            <div className="face-section-heading-row">
              <h2 ref={faceSectionHeadingRef} tabIndex={-1} className="collection-section-heading face-count-heading" aria-live="polite">
                <span>
                  {overview.face_groups.length}{" "}
                  {overview.face_groups.length === 1 ? "face" : "faces"} found
                </span>
                {facesProcessing && (
                  <span className="face-count-loader" role="img" aria-label="Processing faces">
                    <Spinner />
                  </span>
                )}
              </h2>
              {overviewGroupId === groupId && overview.face_groups.length > 0 && (
                <div className="face-selection-controls" ref={faceSelectionControlsRef}>
                  <button ref={faceSelectionToggleRef} className={`face-selection-toggle${faceSelectionMenuOpen ? " is-open" : ""}`} type="button" aria-label={faceSelectionMenuOpen ? "Close face selection options" : "Open face selection options"} title={faceSelectionMenuOpen ? "Close" : "Selection options"} aria-expanded={faceSelectionMenuOpen} aria-controls="face-selection-menu" onClick={() => {
                    if (faceSelectionMenuOpen) closeFaceSelectionMenu();
                    else {
                      setSelectedFaceGroupIDs([]);
                      setFaceGroupSelectionMode(true);
                      setFaceSelectionMenuOpen(true);
                    }
                  }}>
                    <AnimatePresence initial={false}>
                      <motion.svg className={faceSelectionMenuOpen ? undefined : "face-selection-mark"} key={faceSelectionMenuOpen ? "close" : "select"} viewBox="0 0 26 26" aria-hidden="true" initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.72, rotate: faceSelectionMenuOpen ? -35 : 35 }} animate={{ opacity: 1, scale: 1, rotate: 0 }} exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.72, rotate: faceSelectionMenuOpen ? 35 : -35 }} transition={shouldReduceMotion ? { duration: 0.1 } : { type: "spring", stiffness: 420, damping: 28, mass: 0.75 }}>
                        {faceSelectionMenuOpen ? <path d="m7 7 12 12M19 7 7 19" /> : <>
                          <path d="M10.5 3.75h7.75A2.75 2.75 0 0 1 21 6.5v8.75" />
                          <rect x="4.25" y="8.25" width="13.5" height="14.25" rx="3.25" />
                          <path d="m7.5 15 2.5 2.5 5-5" />
                        </>}
                      </motion.svg>
                    </AnimatePresence>
                  </button>
                  <AnimatePresence>
                    {faceSelectionMenuOpen && (
                      <SelectionPanel id="face-selection-menu" className="face-selection-menu" label="Face selection actions" compact onClose={() => {
                        closeFaceSelectionMenu();
                        faceSelectionToggleRef.current?.focus();
                      }}>
                        <div className="face-selection-menu-heading">
                          <span>Select faces</span>
                          <span role="status" aria-live="polite">{selectedFaceGroupIDs.length} selected</span>
                        </div>
                        <motion.button
                          whileTap={shouldReduceMotion ? undefined : { scale: 0.94 }}
                          transition={{ type: "spring", stiffness: 500, damping: 26 }}
                          className={`face-selection-menu-item${allSelected ? " is-all-selected" : ""}`}
                          title={selectAllLabel}
                          type="button"
                          onClick={() => setSelectedFaceGroupIDs((current) => {
                            const currentIDs = new Set(current);
                            return overview.face_groups.every((face) => currentIDs.has(face.id))
                              ? []
                              : overview.face_groups.map((face) => face.id);
                          })}
                        >
                          <CheckCheck aria-hidden="true" /><span>{selectAllLabel}</span>
                        </motion.button>
                        <motion.button
                          whileTap={shouldReduceMotion ? undefined : { scale: 0.94 }}
                          transition={{ type: "spring", stiffness: 500, damping: 26 }}
                          className="face-selection-menu-item"
                          type="button"
                          disabled={selectedFaceGroupIDs.length === 0}
                          onClick={() => setSelectedFaceGroupIDs([])}
                        >
                          <Eraser aria-hidden="true" /><span>Clear</span>
                        </motion.button>
                        <div className="face-selection-menu-divider" aria-hidden="true" />
                        <motion.button
                          whileTap={shouldReduceMotion ? undefined : { scale: 0.94 }}
                          transition={{ type: "spring", stiffness: 500, damping: 26 }}
                          className="face-selection-menu-item"
                          type="button"
                          disabled={selectedFaceGroupIDs.length < 2 || processingCount > 0}
                          title={processingCount > 0 ? "Wait for photo processing to finish" : undefined}
                          onClick={(event) => openFaceClusterConfirmation("merge", event.currentTarget)}
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h4a5 5 0 0 1 5 5v5M17 17h-4a5 5 0 0 1-5-5V7" /></svg>
                          <span>Merge</span>
                        </motion.button>
                        <motion.button
                          whileTap={shouldReduceMotion ? undefined : { scale: 0.94 }}
                          transition={{ type: "spring", stiffness: 500, damping: 26 }}
                          className="face-selection-menu-item is-destructive"
                          type="button"
                          disabled={selectedFaceGroupIDs.length === 0 || processingCount > 0}
                          title={processingCount > 0 ? "Wait for photo processing to finish" : undefined}
                          onClick={(event) => openFaceClusterConfirmation("remove", event.currentTarget)}
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                          <span>Remove</span>
                        </motion.button>
                      </SelectionPanel>
                    )}
                  </AnimatePresence>
                </div>
              )}
            </div>
            <motion.div
              className="collection-grid ios-collection-grid"
              id="face-group-collection"
              aria-label="Photo collections"
              role="group"
              initial="hidden"
              animate="show"
              variants={{
                hidden: {},
                show: {
                  transition: {
                    staggerChildren: shouldReduceMotion ? 0 : 0.045,
                    delayChildren: shouldReduceMotion ? 0 : 0.07,
                  },
                },
              }}
            >
              {galleryStatus && (
                <div className="gallery-photo-status" role="status">
                  <svg
                    key={galleryStatus}
                    className="gallery-status-media"
                    viewBox="0 0 240 240"
                    fill="none"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path
                      d="M61 26C94 21 154 22 181 29C207 35 218 53 218 80L216 169C215 202 198 215 167 218L73 217C42 215 25 201 23 170L22 78C22 48 34 31 61 26Z"
                      fill="var(--color-primary-soft)"
                    />
                    <rect x="57" y="54" width="122" height="139" rx="16" transform="rotate(13 118 123)" fill="var(--color-surface-raised)" stroke="var(--color-primary-border)" strokeWidth="2" />
                    <g transform="rotate(-9 110 120)">
                      <rect x="49" y="48" width="122" height="139" rx="16" fill="var(--color-surface)" stroke="var(--color-primary-border)" strokeWidth="2" />
                      <rect x="60" y="59" width="100" height="93" rx="10" fill="var(--color-primary-soft)" />
                      {galleryStatus === "processing" ? (
                        <g stroke="var(--color-primary)" strokeWidth="3" strokeLinecap="round">
                          <circle cx="110" cy="105" r="27" />
                          <path d="M99 101h1m20 0h1m-20 13q9 9 18 0" />
                        </g>
                      ) : (
                        <g stroke="var(--color-primary)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                          <circle cx="130" cy="85" r="8" />
                          <path d="m70 135 25-31 20 21 12-12 23 22" />
                        </g>
                      )}
                      <path d="M92 167h36" stroke="var(--color-primary-border)" strokeWidth="3" strokeLinecap="round" />
                    </g>
                    {galleryStatus === "processing" ? (
                      <g className="gallery-scan-glass">
                        <g transform="translate(-30 -18)" stroke="var(--color-primary)" strokeWidth="6" strokeLinecap="round">
                          <path d="m169 146 27 30" strokeWidth="11" />
                          <circle cx="150" cy="128" r="28" fill="var(--color-surface)" fillOpacity=".38" />
                          <path d="M132 127a18 18 0 0 1 16-17" stroke="var(--color-surface)" strokeWidth="3" />
                        </g>
                      </g>
                    ) : (
                      <>
                        <circle cx="174" cy="161" r="29" fill="var(--color-primary)" stroke="var(--color-surface)" strokeWidth="4" />
                        <path d="M174 149v24m-12-12h24" stroke="var(--color-surface)" strokeWidth="4" strokeLinecap="round" />
                      </>
                    )}
                  </svg>
                  {galleryStatus === "processing" ? (
                    <>
                      <h3>Getting your photos ready…</h3>
                      <p>We’ll look for faces as your photos finish uploading. Any face groups we find will appear here.</p>
                    </>
                  ) : (
                    <>
                      <h3>No photos yet <img className="gallery-title-emoji" src="/emoji/apple/broken-heart.png" alt="" /></h3>
                      <p>Add photos to start your gallery and find familiar faces.</p>
                    </>
                  )}
                </div>
              )}
              {!galleryStatus && overview.face_groups.length === 0 && (facesProcessing || totalPhotos > 0) && (
                <p className="face-results-empty" role="status">
                  <svg
                    className="face-results-icon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="8.5" />
                    <path d="M9 10h.01M15 10h.01M9 14a4 4 0 0 0 6 0" />
                  </svg>
                  <span>{facesProcessing ? "Looking for faces…" : "No face groups found"}</span>
                </p>
              )}
              {overview.face_groups.map((face, faceIndex) => {
                const [width = 0, height = 0] = previewDimensions[face.id] ?? [];
                const imageStyle = getFaceCoverStyle(face.bbox, width, height);
                const selected = selectedFaceGroupSet.has(face.id);
                const faceBlobClipPath = getFaceBlobClipPath(face.id);
                const photoCountLabel = `${face.photo_count} ${face.photo_count === 1 ? "photo" : "photos"}`;
                const faceLabel = face.name
                  ? `${face.name}, ${photoCountLabel}`
                  : `${photoCountLabel} with this face`;
                const faceGroupHref = `/groups/${encodeURIComponent(groupId)}/gallery/${encodeURIComponent(face.id)}`;
                const faceCardContent = (
                  <div
                    className="face-cover-shell"
                    style={{ "--face-blob-clip": faceBlobClipPath } as CSSProperties}
                  >
                    <motion.span
                      className="face-selection-outline"
                      aria-hidden="true"
                      initial={false}
                      animate={selected ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.88 }}
                      transition={shouldReduceMotion
                        ? { duration: 0 }
                        : { type: "spring", stiffness: 420, damping: 28, mass: 0.55 }}
                    />
                    <div
                      className="collection-cover face-cover"
                      style={{ clipPath: faceBlobClipPath }}
                    >
                      <img
                        src={face.preview_url}
                        alt=""
                        loading="lazy"
                        onLoad={(event) => {
                          const { naturalWidth, naturalHeight } = event.currentTarget;
                          setPreviewDimensions((current) => ({
                            ...current,
                            [face.id]: [naturalWidth, naturalHeight],
                          }));
                        }}
                        style={imageStyle}
                      />
                    </div>
                    {!faceGroupSelectionMode && (
                      <span className="face-photo-sticker" aria-hidden="true">
                        {face.photo_count} {face.photo_count === 1 ? "photo" : "photos"}
                      </span>
                    )}
                  </div>
                );
                const faceNameLabel = face.name && (
                  <span className="face-group-name" title={face.name} aria-hidden="true">
                    {face.name}
                  </span>
                );
                return (
                  <motion.div
                    key={face.id}
                    className="ios-collection-motion-wrap"
                    variants={{
                      hidden: {
                        opacity: 0,
                        y: shouldReduceMotion ? 0 : 12,
                        scale: shouldReduceMotion ? 1 : 0.92,
                      },
                      show: {
                        opacity: 1,
                        y: 0,
                        scale: 1,
                        transition: shouldReduceMotion
                          ? { duration: 0 }
                          : { type: "spring", stiffness: 340, damping: 26, mass: 0.8 },
                      },
                    }}
                    whileHover={
                      shouldReduceMotion || faceGroupSelectionMode
                        ? undefined
                        : {
                            y: -4,
                            scale: 1.015,
                            transition: { type: "spring", stiffness: 360, damping: 24 },
                          }
                    }
                    whileTap={
                      shouldReduceMotion || faceGroupSelectionMode
                        ? undefined
                        : {
                            scale: 0.965,
                            transition: { type: "spring", stiffness: 500, damping: 28 },
                          }
                    }
                  >
                    <motion.div
                      className="face-group-select-motion"
                      animate={{
                        rotate: faceGroupSelectionMode && !shouldReduceMotion ? [-0.7, 0.7] : 0,
                      }}
                      transition={
                        faceGroupSelectionMode && !shouldReduceMotion
                          ? {
                              rotate: {
                                duration: 0.2,
                                ease: "easeInOut",
                                repeat: Infinity,
                                repeatType: "mirror",
                                delay: (faceIndex % 5) * 0.055,
                              },
                            }
                          : { rotate: { type: "spring", stiffness: 420, damping: 30 } }
                      }
                    >
                      {faceGroupSelectionMode ? (
                        <button
                          className="face-collection-card face-select-card"
                          type="button"
                          aria-pressed={selected}
                          aria-label={`${selected ? "Deselect" : "Select"} ${faceLabel}`}
                          onClick={() => toggleFaceGroupSelection(face.id)}
                        >
                          {faceCardContent}
                          {faceNameLabel}
                        </button>
                      ) : (
                        <Link
                          className="face-collection-card relative"
                          href={faceGroupHref}
                          aria-label={faceLabel}
                        >
                          {faceCardContent}
                          {faceNameLabel}
                          <LinkPendingStatus />
                        </Link>
                      )}
                    </motion.div>
                  </motion.div>
                );
              })}
            </motion.div>
            {(overview.no_face_count > 0 || overview.unprocessed_count > 0 || overview.unsure_count > 0) && (
              <section aria-labelledby="other-photos-title">
                <h2 id="other-photos-title" className="collection-section-heading">Other photos</h2>
                <motion.div className="collection-grid ios-collection-grid other-photos-grid" role="group" aria-label="Other photos" initial="hidden" animate="show">
              {overview.no_face_count > 0 && (
                <motion.div
                  className="ios-collection-motion-wrap"
                  key="no-faces"
                  variants={{
                    hidden: { opacity: 0, y: shouldReduceMotion ? 0 : 10 },
                    show: { opacity: 1, y: 0 },
                  }}
                  transition={{ duration: shouldReduceMotion ? 0 : 0.25, ease: [0.22, 1, 0.36, 1] }}
                  whileHover={
                    shouldReduceMotion
                      ? undefined
                      : { y: -3, transition: { type: "spring", stiffness: 360, damping: 30 } }
                  }
                  whileTap={
                    shouldReduceMotion
                      ? undefined
                      : { scale: 0.99, transition: { type: "spring", stiffness: 500, damping: 32 } }
                  }
                >
                  <Link
                    className="collection-card relative"
                    href={`/groups/${encodeURIComponent(groupId)}/gallery/no-faces`}
                  >
                    <LinkPendingStatus />
                    <div className="collection-cover no-face-cover">
                      <span aria-hidden="true">◇</span>
                      <span className="collection-badge">{overview.no_face_count}</span>
                    </div>
                    <div className="collection-card-copy">
                      <h2>No faces</h2>
                      <p>
                        {overview.no_face_count} {overview.no_face_count === 1 ? "photo" : "photos"}
                      </p>
                    </div>
                  </Link>
                </motion.div>
              )}
              {overview.unprocessed_count > 0 && (
                <motion.div
                  className="ios-collection-motion-wrap"
                  key="unprocessed"
                  variants={{
                    hidden: { opacity: 0, y: shouldReduceMotion ? 0 : 10 },
                    show: { opacity: 1, y: 0 },
                  }}
                  transition={{ duration: shouldReduceMotion ? 0 : 0.25, ease: [0.22, 1, 0.36, 1] }}
                  whileHover={
                    shouldReduceMotion
                      ? undefined
                      : { y: -3, transition: { type: "spring", stiffness: 360, damping: 30 } }
                  }
                  whileTap={
                    shouldReduceMotion
                      ? undefined
                      : { scale: 0.99, transition: { type: "spring", stiffness: 500, damping: 32 } }
                  }
                >
                  <Link
                    className="collection-card relative"
                    href={`/groups/${encodeURIComponent(groupId)}/gallery/unprocessed`}
                  >
                    <LinkPendingStatus />
                    <div className="collection-cover unprocessed-cover">
                      <span aria-hidden="true">…</span>
                      <span className="collection-badge">{overview.unprocessed_count}</span>
                    </div>
                    <div className="collection-card-copy">
                      <h2>Unprocessed</h2>
                      <p>Older photos not face grouped</p>
                    </div>
                  </Link>
                </motion.div>
              )}
              {overview.unsure_count > 0 && (
                <motion.div className="ios-collection-motion-wrap missed-faces-collection" key="possible-missed-faces">
                  <Link className="collection-card relative" href={`/groups/${encodeURIComponent(groupId)}/gallery/unsure`}>
                    <LinkPendingStatus />
                    <div className="collection-cover unprocessed-cover">
                      <span aria-hidden="true">?</span>
                      <span className="collection-badge">{overview.unsure_count}</span>
                    </div>
                    <div className="collection-card-copy">
                      <h2>Possible missed faces</h2>
                      <p>Faces found in only one photo</p>
                    </div>
                  </Link>
                  <p className="missed-faces-note">
                    <svg width="40" height="29" viewBox="0 0 44 32" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M39 28c-6 3-17 1-17-5 0-7 10-8 9-3-2 7-19 6-23-2C6 14 8 8 12 4M4 8l8-4 3 8" />
                    </svg>
                    <span>I don’t trust my AI, definitely check this</span>
                  </p>
                </motion.div>
              )}
                </motion.div>
              </section>
            )}
            {(reclusterError || overview.recluster_status === "failed") && (
              <div className="mt-4 flex justify-end">
                <button
                  className="text-sm font-semibold text-[var(--color-danger)] underline underline-offset-2"
                  type="button"
                  onClick={() =>
                    void requestRecluster().catch((failure: unknown) => {
                      setReclusterError(
                        failure instanceof Error
                          ? failure.message
                          : "Could not rebuild face groups.",
                      );
                      if (!reclusterFailureNotified.current) {
                        reclusterFailureNotified.current = true;
                        showToast("Photo grouping needs attention.", "error");
                      }
                    })
                  }
                >
                  Try again
                </button>
              </div>
            )}
            </>}
          </>
        ) : null}
      </motion.section>
      <ActionConfirmation
        action={confirmation}
        onDismiss={() => setConfirmation(null)}
        fallbackFocus={confirmationFallback}
      />
    </main>
  );
}
