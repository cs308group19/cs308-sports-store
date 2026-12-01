/**
 * SCRUM-48. Sends a message with its files. XMLHttpRequest, because fetch cannot say how much
 * of the body has gone.
 */

/** Give up after this long without a byte going out or an answer coming back. */
export const UPLOAD_IDLE_MS = 60_000;

/** The part of XMLHttpRequest used here, so tests can stand in for it. */
export interface UploadRequest {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body: FormData): void;
  abort(): void;
  upload: {
    onprogress:
      ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null;
  };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
  status: number;
  responseText: string;
}

export interface UploadAnswer {
  status: number;
  /** The parsed JSON, or null when the answer was not JSON. */
  body: unknown;
}

export function uploadForm(message: string, files: readonly File[]): FormData {
  const form = new FormData();
  form.append("message", message);
  for (const file of files) form.append("files", file, file.name);
  return form;
}

/**
 * Resolves with whatever the server answers, and rejects when there is no answer. `onProgress`
 * gets 0 to 1, or null when the browser cannot tell.
 */
export function postForm(
  url: string,
  form: FormData,
  headers: Record<string, string>,
  onProgress: (fraction: number | null) => void,
  create: () => UploadRequest = () => new XMLHttpRequest() as unknown as UploadRequest,
): Promise<UploadAnswer> {
  return new Promise((resolve, reject) => {
    const request = create();
    let timer: ReturnType<typeof setTimeout>;
    const waitAgain = () => {
      clearTimeout(timer);
      timer = setTimeout(() => request.abort(), UPLOAD_IDLE_MS);
    };
    const failed = () => {
      clearTimeout(timer);
      reject(new Error("The upload got no answer."));
    };

    request.upload.onprogress = ({ lengthComputable, loaded, total }) => {
      waitAgain();
      onProgress(lengthComputable && total > 0 ? Math.min(1, loaded / total) : null);
    };
    request.onload = () => {
      clearTimeout(timer);
      let body: unknown = null;
      try {
        body = JSON.parse(request.responseText);
      } catch {
        // A proxy's HTML page: the status still says what happened.
      }
      resolve({ status: request.status, body });
    };
    request.onerror = failed;
    request.onabort = failed;

    request.open("POST", url);
    // No Content-Type: the browser writes it, with the boundary between the parts.
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    onProgress(0);
    waitAgain();
    request.send(form);
  });
}
