import { type FormEvent, type RefObject, useId, useLayoutEffect, useRef } from "react";
import { MAX_SUPPORT_MESSAGE } from "../../utils/supportView";

/** SCRUM-47 and SCRUM-49. Enter sends; Shift and Enter starts a new line. */
export function MessageComposer({
  value,
  onChange,
  onSubmit,
  busy,
  label,
  placeholder,
  error,
  inputRef,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  busy: boolean;
  label: string;
  placeholder: string;
  error?: string | null;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
}) {
  const errorId = useId();
  const ownRef = useRef<HTMLTextAreaElement>(null);
  const box = inputRef ?? ownRef;

  // As tall as what is typed, wrapped lines included, up to the CSS max-height.
  useLayoutEffect(() => {
    const field = box.current;
    if (!field) return;
    field.style.height = "auto";
    const border = field.offsetHeight - field.clientHeight;
    field.style.height = `${field.scrollHeight + border}px`;
  }, [value]);
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!busy && value.trim()) onSubmit();
  };
  return (
    <div className="support-composer">
      {error && (
        <p className="support-error" role="alert" id={errorId}>
          {error}
        </p>
      )}
      <form onSubmit={submit}>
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
