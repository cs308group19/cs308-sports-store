import { useEffect, useState } from "react";
import { CATEGORY_LABEL, categoryOf, formatBytes } from "../../utils/supportFiles";
import { Icon } from "../ui/Icon";

/** An address for showing bytes held in memory, given up when no longer shown. */
export function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return;
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => {
      URL.revokeObjectURL(next);
      setUrl(null);
    };
  }, [blob]);
  return url;
}

function Preview({ file }: { file: File }) {
  const category = categoryOf(file.name);
  const url = useObjectUrl(category === "image" ? file : null);
  const [broken, setBroken] = useState(false);
  if (url && !broken) {
    return <img src={url} alt="" onError={() => setBroken(true)} />;
  }
  return (
    <span className="support-file-kind" aria-hidden="true">
      {category ? CATEGORY_LABEL[category] : "File"}
    </span>
  );
}

/** SCRUM-48. What will go with the next message, each removable before it is sent. */
export function PendingFiles({
  files,
  disabled,
  remove,
}: {
  files: File[];
  disabled: boolean;
  remove: (index: number) => void;
}) {
  if (files.length === 0) return null;
  return (
    <ul className="support-pending" aria-label="Files to send">
      {files.map((file, index) => (
        // The same file can be picked twice, so its place tells them apart.
        <li key={`${index} ${file.name} ${file.size} ${file.lastModified}`}>
          <Preview file={file} />
          <span className="support-file-name">
            <b title={file.name}>{file.name}</b>
            <small>{formatBytes(file.size)}</small>
          </span>
          <button
            type="button"
            aria-label={`Remove ${file.name}`}
            title="Remove"
            disabled={disabled}
            onClick={() => remove(index)}
          >
            <Icon name="close" size={14} />
          </button>
        </li>
      ))}
    </ul>
  );
}
