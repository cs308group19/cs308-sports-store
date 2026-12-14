import { type DragEvent as ReactDragEvent, useEffect, useState } from "react";
import { addFiles, carriesFiles } from "../../utils/supportFiles";

/** The files waiting to be sent, and why the last choice was refused. */
export interface Attachments {
  files: File[];
  /** Null unless files are on their way. `progress` is 0 to 1, or null while unknown. */
  uploading: { progress: number | null } | null;
  problem: string | null;
  add: (files: File[]) => void;
  remove: (index: number) => void;
}

/**
 * SCRUM-48. Choosing files for one request. The caller keeps the files (per request, so they are
 * never sent to another one); `key` says which request that is.
 */
export function useAttachments(
  key: string,
  files: File[],
  setFiles: (files: File[]) => void,
  uploading: { progress: number | null } | null,
): Attachments {
  const [refused, setRefused] = useState<{ key: string; text: string } | null>(null);
  return {
    files,
    uploading,
    problem: refused?.key === key ? refused.text : null,
    add: (incoming) => {
      const next = addFiles(files, incoming);
      setFiles(next.files);
      setRefused(next.problem ? { key, text: next.problem } : null);
    },
    remove: (index) => {
      setFiles(files.filter((_, at) => at !== index));
      setRefused(null);
    },
  };
}

/**
 * Drag and drop onto a chat. `handlers` go on an element around it. While it can take files, a
 * file dropped anywhere else does nothing: the browser would otherwise leave the page to show it.
 */
export function useFileDrop(add: (files: File[]) => void, enabled: boolean) {
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setDragging(false);
      return;
    }
    const refuse = (event: DragEvent) => {
      // The chat has already taken it.
      if (event.defaultPrevented || !carriesFiles(event.dataTransfer?.types)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", refuse);
    window.addEventListener("drop", refuse);
    return () => {
      window.removeEventListener("dragover", refuse);
      window.removeEventListener("drop", refuse);
    };
  }, [enabled]);

  const over = (event: ReactDragEvent) => {
    if (!enabled || !carriesFiles(event.dataTransfer.types)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDragging(true);
  };

  return {
    dragging,
    handlers: {
      onDragEnter: over,
      onDragOver: over,
      onDragLeave: (event: ReactDragEvent) => {
        // Moving between the elements inside is not leaving.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      },
      onDrop: (event: ReactDragEvent) => {
        if (!carriesFiles(event.dataTransfer.types)) return;
        event.preventDefault();
        setDragging(false);
        if (enabled) add(Array.from(event.dataTransfer.files));
      },
    },
  };
}
