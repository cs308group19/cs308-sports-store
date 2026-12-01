import { type RefObject, useEffect, useRef, useState } from "react";
import { SupportError, type SupportId } from "../../services/supportApi";
import { cleanMessage } from "../../utils/supportView";
import { useSupportThread } from "./useSupportThread";

const wordsFor = (error: unknown) =>
  error instanceof SupportError ? error.message : new SupportError("server").message;

/**
 * SCRUM-47 and SCRUM-116. One request on screen, in the Rally panel or on its own page: its live
 * thread, replying, closing, and what to say when either fails.
 */
export function useConversation(
  id: SupportId,
  {
    draft,
    setDraft,
    onGone,
    onSwitch,
    initialError = null,
    keepFocus,
  }: {
    draft: string;
    setDraft: (draft: string) => void;
    /** The request is not available to this visitor (any more). */
    onGone: () => void;
    /** The backend named another request to continue in. */
    onSwitch: (id: SupportId) => void;
    initialError?: string | null;
    /** Focused when closing removes the controls that had the focus. */
    keepFocus: RefObject<HTMLElement | null>;
  },
) {
  const { thread, mode, loadFailed, send, close, reload } = useSupportThread(id, onGone);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [confirming, setConfirming] = useState(false);
  /** Chosen but not sent. Kept here, so they can only go to this request. */
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState<{ progress: number | null } | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const closed = thread.status === "closed";

  // The composer and "Close request" go away once closed: keep the focus nearby.
  useEffect(() => {
    if (closed && document.activeElement === document.body) {
      keepFocus.current?.focus({ preventScroll: true });
    }
  }, [closed]);

  /** Runs one action and explains its failure. */
  const attempt = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      if (failure instanceof SupportError && failure.openConversationId !== undefined) {
        onSwitch(failure.openConversationId);
        return;
      }
      if (failure instanceof SupportError && failure.kind === "not-found") {
        onGone();
        return;
      }
      setError(wordsFor(failure));
      // Refused because it changed: show how it stands now.
      reload();
    } finally {
      setBusy(false);
    }
  };

  return {
    thread,
    mode,
    loadFailed,
    busy,
    error,
    closed,
    confirming,
    closeButton,
    files,
    /** A refusal was about the files as they were, so changing them clears it. */
    setFiles: (next: File[]) => {
      setFiles(next);
      setError(null);
    },
    uploading,
    reply: () =>
      attempt(async () => {
        const upload = files.length
          ? { files, onProgress: (progress: number | null) => setUploading({ progress }) }
          : undefined;
        try {
          await send(cleanMessage(draft), upload);
        } finally {
          setUploading(null);
        }
        setDraft("");
        setFiles([]);
      }),
    askToClose: () => setConfirming(true),
    keepOpen: () => {
      setConfirming(false);
      // After React has put the button back.
      setTimeout(() => closeButton.current?.focus(), 0);
    },
    closeRequest: () =>
      attempt(async () => {
        await close();
        setConfirming(false);
      }),
  };
}

export type ConversationState = ReturnType<typeof useConversation>;
