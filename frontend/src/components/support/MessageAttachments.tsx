import { useCallback, useEffect, useState } from "react";
import { fetchAttachment, type SupportAttachment, SupportError } from "../../services/supportApi";
import { saveBlob } from "../../utils/download";
import { CATEGORY_LABEL, formatBytes } from "../../utils/supportFiles";
import type { Audience } from "../../utils/supportView";
import { Icon } from "../ui/Icon";
import { useObjectUrl } from "./PendingFiles";

const wordsFor = (error: unknown) =>
  error instanceof SupportError ? error.message : new SupportError("server").message;

/** A file as a tile: what it is, its name and size, and the download. */
function FileTile({ file, audience }: { file: SupportAttachment; audience: Audience }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const download = async () => {
    setBusy(true);
    setFailed(null);
    try {
      saveBlob(await fetchAttachment(file, audience), file.fileName);
    } catch (error) {
      setFailed(wordsFor(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="support-file"
        disabled={busy}
        onClick={() => void download()}
      >
        <span className="support-file-kind" aria-hidden="true">
          {CATEGORY_LABEL[file.category]}
        </span>
        <span className="support-file-name">
          <b title={file.fileName}>{file.fileName}</b>
          <small>
            {busy
              ? "Downloading…"
              : `${CATEGORY_LABEL[file.category]} · ${formatBytes(file.sizeBytes)}`}
          </small>
        </span>
        <Icon name="download" size={16} />
        <span className="sr-only">Download</span>
      </button>
      {failed && (
        <small className="support-file-failed" role="alert">
          {failed}
        </small>
      )}
    </>
  );
}

/** An image: loaded through the API, shown small, saved on a click. */
function ImageThumbnail({ file, audience }: { file: SupportAttachment; audience: Audience }) {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [failed, setFailed] = useState(false);
  const url = useObjectUrl(blob);

  const load = useCallback(
    async (stillShown: () => boolean) => {
      setFailed(false);
      try {
        const loaded = await fetchAttachment(file, audience);
        if (stillShown()) setBlob(loaded);
      } catch {
        if (stillShown()) setFailed(true);
      }
    },
    // The bytes of an attachment never change.
    [file.id, audience],
  );

  useEffect(() => {
    let shown = true;
    void load(() => shown);
    return () => {
      shown = false;
    };
  }, [load]);

  // A picture the browser cannot draw can still be downloaded.
  const [broken, setBroken] = useState(false);
  if (broken) return <FileTile file={file} audience={audience} />;

  return (
    <button
      type="button"
      className="support-thumbnail"
      disabled={!blob && !failed}
      onClick={() => (blob ? saveBlob(blob, file.fileName) : void load(() => true))}
      title={blob ? `Download ${file.fileName}` : file.fileName}
    >
      {url ? (
        <img src={url} alt={file.fileName} onError={() => setBroken(true)} />
      ) : (
        <span role="status">
          {failed ? "Couldn't load the image. Try again" : `Loading ${file.fileName}…`}
        </span>
      )}
      {url && <span className="sr-only">Download</span>}
    </button>
  );
}

/** SCRUM-48. The files of one message. */
export function MessageAttachments({
  files,
  audience,
}: {
  files: SupportAttachment[];
  audience: Audience;
}) {
  if (files.length === 0) return null;
  return (
    <ul className="support-files">
      {files.map((file) => (
        <li key={String(file.id)}>
          {file.category === "image" ? (
            <ImageThumbnail file={file} audience={audience} />
          ) : (
            <FileTile file={file} audience={audience} />
          )}
        </li>
      ))}
    </ul>
  );
}
