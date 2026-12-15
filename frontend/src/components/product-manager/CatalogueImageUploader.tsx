import { useRef, useState } from "react";
import { ApiError } from "../../lib/api";
import {
  CATALOGUE_IMAGE_ACCEPT,
  validateCatalogueImageFile,
} from "../../services/catalogueMediaApi";
import { Button } from "../ui/Button";

/**
 * Reusable JPG/PNG/WebP uploader (max 5 MB) that routes uploads strictly through the backend.
 */
export function CatalogueImageUploader({
  label,
  busy,
  disabled,
  progress,
  onUpload,
}: {
  label: string;
  busy: boolean;
  disabled: boolean;
  progress: number | null;
  onUpload: (file: File) => Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const handleFile = async (file: File | undefined) => {
    if (!file || disabled) return;
    const problem = validateCatalogueImageFile(file);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    try {
      await onUpload(file);
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : caught instanceof Error
            ? caught.message
            : "Upload failed. Please try again.",
      );
    } finally {
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div
      className={`pm-uploader${dragging ? " pm-uploader--dragging" : ""}`}
      onDragOver={(event) => {
        event.preventDefault();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        void handleFile(event.dataTransfer.files[0]);
      }}
    >
      <input
        ref={input}
        type="file"
        accept={CATALOGUE_IMAGE_ACCEPT}
        className="sr-only"
        disabled={disabled}
        onChange={(event) => void handleFile(event.target.files?.[0])}
      />
      <div className="pm-uploader-row">
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={() => input.current?.click()}
        >
          {busy
            ? progress !== null
              ? `Uploading… ${Math.round(progress * 100)}%`
              : "Uploading…"
            : label}
        </Button>
        <small>JPG, PNG or WebP · up to 5 MB</small>
      </div>
      {error && (
        <p className="pm-uploader-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
