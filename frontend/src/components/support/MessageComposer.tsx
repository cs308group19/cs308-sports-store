import { type FormEvent, type RefObject, useId, useLayoutEffect, useRef } from "react";
import { FILE_ACCEPT, MAX_FILES, needsTextHint, uploadLabel } from "../../utils/supportFiles";
import { MAX_SUPPORT_MESSAGE } from "../../utils/supportView";
import { Icon } from "../ui/Icon";
import { PendingFiles } from "./PendingFiles";
import type { Attachments } from "./useAttachments";

/**
 * SCRUM-47 and SCRUM-49. Enter sends; Shift and Enter starts a new line. With `attachments`
 * (SCRUM-48) there is an attach button, the chosen files and the upload's progress.
 */
export function MessageComposer({
  value,
  onChange,
  onSubmit,
  busy,
  label,
  placeholder,
  error,
  inputRef,
  attachments,
  dragging = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  busy: boolean;
  label: string;
  placeholder: string;
  error?: string | null;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Left out where files cannot be sent, such as the first message of a request. */
  attachments?: Attachments;
  /** Files are being dragged over the chat. */
  dragging?: boolean;
}) {
  const errorId = useId();
  const picker = useRef<HTMLInputElement>(null);
  const hint = attachments ? needsTextHint(attachments.files.length, value) : null;
  const uploading = attachments?.uploading ?? null;
  const ownRef = useRef<HTMLTextAreaElement>(null);
  const box = inputRef ?? ownRef;

  // As tall as what is typed, wrapped lines included, up to the CSS max-height.
  useLayoutEffect(() => {
    const field = box.current;
    if (!field) return;
    const fit = () => {
      field.style.height = "auto";
      // Empty is one line: a wrapped placeholder must not make the box tall.
      if (!field.value) return;
      const border = field.offsetHeight - field.clientHeight;
      field.style.height = `${field.scrollHeight + border}px`;
    };
    fit();
    // The panel grows as it opens and phones turn: lines wrap anew at another width.
    if (typeof ResizeObserver === "undefined") return;
    let width = field.clientWidth;
    const watcher = new ResizeObserver(() => {
      if (field.clientWidth === width) return;
      width = field.clientWidth;
      fit();
    });
    watcher.observe(field);
    return () => watcher.disconnect();
  }, [value]);
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!busy && value.trim()) onSubmit();
  };
  return (
    <div className={`support-composer${dragging ? " is-dragging" : ""}`}>
      {dragging && <p className="support-drop-hint">Drop files to attach them</p>}
      {error && (
        <p className="support-error" role="alert" id={errorId}>
          {error}
        </p>
      )}
      {attachments?.problem && (
        <p className="support-error" role="alert">
          {attachments.problem}
        </p>
      )}
      {attachments && (
        <PendingFiles files={attachments.files} disabled={busy} remove={attachments.remove} />
      )}
      {uploading ? (
        <div className="support-progress">
          <progress aria-label="Upload" max={1} value={uploading.progress ?? undefined} />
          <span aria-hidden="true">{uploadLabel(uploading.progress)}</span>
          <span className="sr-only" role="status">
            Uploading your files
          </span>
        </div>
      ) : (
        hint && (
          <p className="support-hint" role="status">
            {hint}
          </p>
        )
      )}
      <form onSubmit={submit}>
        {attachments && (
          <>
            <button
              type="button"
              className="support-attach"
              aria-label="Attach files"
              title="Attach images, PDFs or videos"
              disabled={busy || attachments.files.length >= MAX_FILES}
              onClick={() => picker.current?.click()}
            >
              <Icon name="paperclip" size={18} />
            </button>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              accept={FILE_ACCEPT}
              onChange={(event) => {
                attachments.add(Array.from(event.target.files ?? []));
                // So the same file can be picked again after removing it.
                event.target.value = "";
              }}
            />
          </>
        )}
        <textarea
          ref={box}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            // While an input method is composing, Enter picks a character; it must not send.
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            submit();
          }}
          rows={1}
          maxLength={MAX_SUPPORT_MESSAGE}
          placeholder={placeholder}
          aria-label={label}
          aria-describedby={error ? errorId : undefined}
          // Read only rather than disabled, so the focus stays here while sending.
          readOnly={busy}
          enterKeyHint="send"
        />
        <button type="submit" aria-label="Send" disabled={busy || !value.trim()}>
          ↑
        </button>
      </form>
    </div>
  );
}
