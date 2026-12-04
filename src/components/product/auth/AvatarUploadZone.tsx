"use client";

import { ImagePlus, Loader2, PencilLine, Upload } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type DragEvent,
  type RefObject,
} from "react";
import { PROFILE_AVATAR_MAX_BYTES } from "@/lib/profile-avatar";
import { AvatarOptimizeError, optimizeProfileAvatarFile } from "@/lib/profile-avatar-optimize-client";
import { PROFILE_AVATAR_FRAME_CLASS, PROFILE_AVATAR_IMG_CLASS } from "@/lib/profile-avatar-ui";

const ACCEPT = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";

type AvatarUploadZoneProps = {
  value: string | null;
  onChange: (dataUrl: string | null) => void;
  disabled?: boolean;
  /** Inline row for dashboard profile; default is large signup-style drop zone */
  variant?: "default" | "compact";
  /** Optional hook for parent UIs (e.g. disable Save while optimizing). */
  onProcessingChange?: (processing: boolean) => void;
};

function formatKb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function useClickOutsideWhenOpen(open: boolean, rootRef: RefObject<HTMLElement | null>, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const el = rootRef.current;
      if (!el || el.contains(e.target as Node)) return;
      onClose();
    };
    const t = window.setTimeout(() => {
      document.addEventListener("pointerdown", onPointerDown, true);
    }, 0);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open, rootRef, onClose]);
}

export function AvatarUploadZone({
  value,
  onChange,
  disabled,
  variant = "default",
  onProcessingChange,
}: AvatarUploadZoneProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [mobileOverlayOpen, setMobileOverlayOpen] = useState(false);
  const [desktopOverlayOpen, setDesktopOverlayOpen] = useState(false);
  const processGen = useRef(0);

  const overlayDismissOpen = mobileOverlayOpen || desktopOverlayOpen;
  const closeOverlays = useCallback(() => {
    setMobileOverlayOpen(false);
    setDesktopOverlayOpen(false);
  }, []);
  useClickOutsideWhenOpen(overlayDismissOpen, rootRef, closeOverlays);

  useEffect(() => {
    if (!value) {
      setMobileOverlayOpen(false);
      setDesktopOverlayOpen(false);
    }
  }, [value]);

  useEffect(() => {
    onProcessingChange?.(processing);
  }, [processing, onProcessingChange]);

  const setBusy = useCallback((next: boolean) => {
    setProcessing(next);
  }, []);

  const processFile = useCallback(
    (file: File | undefined) => {
      if (!file || disabled || processing) return;
      setError(null);
      setStatus(null);

      const okType = ["image/jpeg", "image/png", "image/webp"].includes(file.type);
      if (!okType) {
        setError("Use JPG, PNG, or WEBP.");
        return;
      }
      if (file.size > PROFILE_AVATAR_MAX_BYTES) {
        setError("Max file size is 5MB.");
        return;
      }

      const gen = ++processGen.current;
      setBusy(true);
      setStatus("Optimizing photo…");

      void (async () => {
        try {
          const optimized = await optimizeProfileAvatarFile(file);
          if (gen !== processGen.current) return;
          onChange(optimized.dataUrl);
          setStatus(`Optimized · ${formatKb(optimized.bytes)} · ${optimized.width}×${optimized.height}`);
          setMobileOverlayOpen(false);
          setDesktopOverlayOpen(false);
        } catch (e) {
          if (gen !== processGen.current) return;
          const message =
            e instanceof AvatarOptimizeError
              ? e.message
              : e instanceof Error
                ? e.message
                : "Could not process this photo.";
          setError(message);
          setStatus(null);
        } finally {
          if (gen === processGen.current) setBusy(false);
        }
      })();
    },
    [disabled, onChange, processing, setBusy],
  );

  const onDrop = useCallback(
    (e: DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      if (disabled || processing) return;
      const f = e.dataTransfer.files?.[0];
      processFile(f);
    },
    [disabled, processFile, processing],
  );

  const openPicker = useCallback(() => {
    if (disabled || processing) return;
    setMobileOverlayOpen(false);
    setDesktopOverlayOpen(false);
    inputRef.current?.click();
  }, [disabled, processing]);

  const busyOrDisabled = Boolean(disabled || processing);

  const imgClass =
    variant === "compact"
      ? PROFILE_AVATAR_IMG_CLASS
      : "absolute inset-0 h-full w-full max-h-full max-w-full object-cover";

  const frameClass =
    variant === "compact"
      ? `${PROFILE_AVATAR_FRAME_CLASS} shadow-[0_0_24px_rgba(16,185,129,0.12)] ring-2 ring-emerald-400/25 transition-shadow duration-300 motion-safe:hover:shadow-[0_0_32px_rgba(16,185,129,0.22)]`
      : "relative mx-auto aspect-square w-24 overflow-hidden rounded-2xl shadow-[0_0_28px_rgba(16,185,129,0.14)] ring-2 ring-emerald-400/25 transition-shadow duration-300 motion-safe:hover:shadow-[0_0_40px_rgba(16,185,129,0.2)]";

  const overlayClass = [
    "absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-emerald-950/55 px-2 backdrop-blur-[6px] transition-all duration-300 ease-out motion-safe:md:transition-transform",
    "pointer-events-none opacity-0 scale-[0.98]",
    mobileOverlayOpen ? "max-md:pointer-events-auto max-md:opacity-100 max-md:scale-100" : "max-md:opacity-0 max-md:scale-[0.98]",
    "md:scale-[0.98] md:opacity-0 md:group-hover:pointer-events-auto md:group-hover:opacity-100 md:group-hover:scale-100",
    "md:group-focus-within:pointer-events-auto md:group-focus-within:opacity-100 md:group-focus-within:scale-100",
    desktopOverlayOpen
      ? "md:pointer-events-auto md:opacity-100 md:scale-100 md:group-hover:pointer-events-auto"
      : "",
  ].join(" ");

  const processingBadge = processing ? (
    <p
      role="status"
      className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-200/80"
    >
      <Loader2 size={12} className="animate-spin" aria-hidden />
      Optimizing photo…
    </p>
  ) : null;

  const filledPhotoBlock = value ? (
    <div ref={rootRef} className={variant === "compact" ? "inline-flex shrink-0" : "flex justify-center"}>
      <div
        role="button"
        tabIndex={0}
        aria-busy={processing || undefined}
        onKeyDown={(e) => {
          if (busyOrDisabled) return;
          if (e.key === "Enter") {
            e.preventDefault();
            if (window.matchMedia("(max-width: 767px)").matches) {
              setMobileOverlayOpen((o) => !o);
            } else {
              openPicker();
            }
            return;
          }
          if (e.key === " ") {
            e.preventDefault();
            if (window.matchMedia("(max-width: 767px)").matches) {
              setMobileOverlayOpen((o) => !o);
            } else {
              setDesktopOverlayOpen((o) => !o);
            }
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!busyOrDisabled) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        onClick={(e) => {
          if (busyOrDisabled) return;
          if (e.target instanceof HTMLElement && e.target.closest("[data-overlay-action]")) return;
          if (window.matchMedia("(min-width: 768px)").matches) {
            setDesktopOverlayOpen((o) => !o);
            return;
          }
          e.preventDefault();
          setMobileOverlayOpen((o) => !o);
        }}
        className={`group relative cursor-pointer outline-none ring-emerald-400/40 focus-visible:ring-2 ${frameClass} ${
          dragOver ? "ring-emerald-400/55 shadow-[0_0_36px_rgba(16,185,129,0.28)]" : ""
        } ${busyOrDisabled ? "pointer-events-none opacity-50" : ""}`}
      >
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          disabled={busyOrDisabled}
          onChange={(e) => {
            processFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={value} alt="Profile photo preview" className={imgClass} />
        {processing ? (
          <div className="absolute inset-0 z-20 grid place-items-center bg-emerald-950/60 backdrop-blur-[4px]">
            <Loader2 className="h-6 w-6 animate-spin text-emerald-200" aria-hidden />
          </div>
        ) : null}
        <div className={overlayClass}>
          <button
            type="button"
            data-overlay-action
            onClick={(e) => {
              e.stopPropagation();
              openPicker();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/25 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-bold tracking-wide text-emerald-50 shadow-sm backdrop-blur-md transition hover:border-emerald-300/40 hover:bg-emerald-500/25"
          >
            <PencilLine size={14} className="text-emerald-200/90" strokeWidth={2} />
            Change photo
          </button>
          <button
            type="button"
            data-overlay-action
            onClick={(e) => {
              e.stopPropagation();
              onChange(null);
              setStatus(null);
              setError(null);
              closeOverlays();
            }}
            className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 transition hover:text-zinc-200"
          >
            Remove photo
          </button>
        </div>
      </div>
    </div>
  ) : null;

  const zoneClass =
    variant === "compact"
      ? `relative flex w-full cursor-pointer items-center gap-3 rounded-xl border border-dashed px-3 py-2.5 transition motion-safe:duration-300 ${
          dragOver
            ? "border-emerald-400/70 bg-emerald-500/10 shadow-[0_0_28px_rgba(16,185,129,0.12)]"
            : "border-white/12 bg-black/30 hover:border-emerald-400/35 hover:bg-emerald-500/[0.06]"
        } ${busyOrDisabled ? "pointer-events-none opacity-50" : ""}`
      : `relative flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-4 py-8 transition motion-safe:duration-300 ${
          dragOver
            ? "border-emerald-400/70 bg-emerald-500/10 shadow-[0_0_40px_rgba(16,185,129,0.15)]"
            : "border-white/12 bg-black/25 hover:border-emerald-400/35 hover:bg-emerald-500/[0.06]"
        } ${busyOrDisabled ? "pointer-events-none opacity-50" : ""}`;

  const hint = "JPG, PNG, WEBP · max 5MB · auto-optimized to WebP ≤200KB";

  if (value) {
    return (
      <div className={variant === "compact" ? "w-full space-y-1.5" : "space-y-2"}>
        {variant === "default" ? (
          <span className="mb-1 block text-[11px] font-black uppercase tracking-[0.12em] text-emerald-200/55">
            Profile photo <span className="font-semibold text-emerald-200/35">(optional)</span>
          </span>
        ) : (
          <span className="block text-[10px] font-black uppercase tracking-[0.14em] text-emerald-300/50">
            Profile photo <span className="font-semibold text-emerald-200/35">(optional)</span>
          </span>
        )}
        {filledPhotoBlock}
        {processingBadge}
        {status && !processing ? (
          <p className="text-[11px] font-medium text-emerald-200/55">{status}</p>
        ) : null}
        {error ? (
          <p role="alert" className="text-xs font-semibold text-amber-200/90">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className={variant === "compact" ? "w-full space-y-1.5" : "space-y-2"}>
      {variant === "default" ? (
        <span className="mb-1 block text-[11px] font-black uppercase tracking-[0.12em] text-emerald-200/55">
          Profile photo <span className="font-semibold text-emerald-200/35">(optional)</span>
        </span>
      ) : (
        <span className="block text-[10px] font-black uppercase tracking-[0.14em] text-emerald-300/50">
          Profile photo <span className="font-semibold text-emerald-200/35">(optional)</span>
        </span>
      )}
      <div
        role="button"
        tabIndex={0}
        aria-busy={processing || undefined}
        onKeyDown={(e) => {
          if (busyOrDisabled) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!busyOrDisabled) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        onClick={() => !busyOrDisabled && inputRef.current?.click()}
        className={zoneClass}
      >
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          disabled={busyOrDisabled}
          onChange={(e) => {
            processFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        {variant === "compact" ? (
          <div
            className={`${PROFILE_AVATAR_FRAME_CLASS} grid place-items-center bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/25`}
          >
            {processing ? <Loader2 size={24} className="animate-spin" /> : <ImagePlus size={24} strokeWidth={1.75} />}
          </div>
        ) : (
          <>
            <div className="grid h-14 w-14 place-items-center rounded-2xl bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/25">
              {processing ? <Loader2 size={28} className="animate-spin" /> : <ImagePlus size={28} strokeWidth={1.75} />}
            </div>
            <p className="text-center text-sm font-semibold text-emerald-100/80">
              {processing ? "Optimizing…" : (
                <>
                  Drag & drop or <span className="text-emerald-300">browse</span>
                </>
              )}
            </p>
            <p className="text-center text-[11px] font-medium text-zinc-500">{hint}</p>
          </>
        )}
        {variant === "compact" ? (
          <div className="min-w-0 flex-1 text-left">
            <p className="text-xs font-semibold text-emerald-100/90">
              {processing ? "Optimizing photo…" : "Tap or drop to add"}
            </p>
            <p className="mt-0.5 text-[10px] font-medium text-zinc-500">{hint}</p>
          </div>
        ) : null}
        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/10 font-black uppercase tracking-wider text-emerald-200/90 ${
            variant === "compact" ? "px-2.5 py-1 text-[9px]" : "px-3 py-1 text-[10px]"
          }`}
        >
          <Upload size={variant === "compact" ? 11 : 12} />
          Upload
        </span>
      </div>
      {error ? (
        <p role="alert" className="text-xs font-semibold text-amber-200/90">
          {error}
        </p>
      ) : null}
    </div>
  );
}
