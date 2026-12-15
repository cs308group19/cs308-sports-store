import { useCallback, useEffect, useState } from "react";
import {
  fetchAttachment,
  fetchAttachmentUrl,
  type SupportAttachment,
  SupportError,
} from "../../services/supportApi";
import { saveBlob } from "../../utils/download";
import { CATEGORY_LABEL, formatBytes } from "../../utils/supportFiles";
import type { Audience } from "../../utils/supportView";
import { Icon } from "../ui/Icon";
import { useObjectUrl } from "./PendingFiles";

const wordsFor = (error: unknown) =>
  error instanceof SupportError ? error.message : new SupportError("server").message;

function triggerSignedDownload(url: string, fileName: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener noreferrer";
  document.body.append(link);
  link.click();
  link.remove();
}

/** A file as a tile: prefers a short-lived signed CDN URL, falling back to API blob download. */
function FileTile({ file, audience }: { file: SupportAttachment; audience: Audience }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const download = async () => {
    setBusy(true);
    setFailed(null);
    try {
      const signed = await fetchAttachmentUrl(file, audience, "attachment");
      if (signed.url) {
        triggerSignedDownload(signed.url, file.fileName);
        return;
      }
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

/** An image: prefers a short-lived signed URL from private storage, falling back to API blob fetch. */
function ImageThumbnail({ file, audience }: { file: SupportAttachment; audience: Audience }) {
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [failed, setFailed] = useState(false);
  const blobUrl = useObjectUrl(blob);
  const previewUrl = signedUrl ?? blobUrl;

  const load = useCallback(
    async (stillShown: () => boolean) => {
      setFailed(false);
      try {
        const signed = await fetchAttachmentUrl(file, audience, "inline");
        if (!stillShown()) return;
        if (signed.url) {
          setSignedUrl(signed.url);
          return;
        }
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

  const [broken, setBroken] = useState(false);
  if (broken) return <FileTile file={file} audience={audience} />;

  const handleDownload = async () => {
    if (blob) {
      saveBlob(blob, file.fileName);
      return;
    }
    if (signedUrl) {
      try {
        const fresh = await fetchAttachmentUrl(file, audience, "attachment");
        if (fresh.url) {
          triggerSignedDownload(fresh.url, file.fileName);
          return;
        }
      } catch {
        // Fall through to reload preview if the signed URL request failed.
      }
    }
    void load(() => true);
  };

  return (
    <button
      type="button"
      className="support-thumbnail"
      disabled={!previewUrl && !failed}
      onClick={() => void handleDownload()}
      title={previewUrl ? `Download ${file.fileName}` : file.fileName}
    >
      {previewUrl ? (
        <img
          src={previewUrl}
          alt={file.fileName}
          loading="lazy"
          decoding="async"
          onError={() => setBroken(true)}
        />
      ) : (
        <span role="status">
          {failed ? "Couldn't load the image. Try again" : `Loading ${file.fileName}…`}
        </span>
      )}
      {previewUrl && <span className="sr-only">Download</span>}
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
