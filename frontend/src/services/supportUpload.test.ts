import { afterEach, describe, expect, it, vi } from "vitest";
import { postForm, UPLOAD_IDLE_MS, uploadForm, type UploadRequest } from "./supportUpload";

/** SCRUM-48. A stand-in for XMLHttpRequest that the test drives. */
function fakeRequest() {
  const request = {
    method: "",
    url: "",
    headers: {} as Record<string, string>,
    sent: null as FormData | null,
    aborted: false,
    upload: { onprogress: null } as UploadRequest["upload"],
    onload: null as (() => void) | null,
    onerror: null as (() => void) | null,
    onabort: null as (() => void) | null,
    status: 0,
    responseText: "",
    open(method: string, url: string) {
      request.method = method;
      request.url = url;
    },
    setRequestHeader(name: string, value: string) {
      request.headers[name] = value;
    },
    send(body: FormData) {
      request.sent = body;
    },
    abort() {
      request.aborted = true;
      request.onabort?.();
    },
    answer(status: number, text: string) {
      request.status = status;
      request.responseText = text;
      request.onload?.();
    },
    progress(loaded: number, total: number, lengthComputable = true) {
      request.upload.onprogress?.({ loaded, total, lengthComputable });
    },
  };
  return request;
}

const photo = () => new File(["photo"], "photo.jpg", { type: "image/jpeg" });

function start() {
  const request = fakeRequest();
  const progress: (number | null)[] = [];
  const answer = postForm(
    "/api/x",
    uploadForm("hello", [photo()]),
    { "X-Support-Token": "t" },
    (fraction) => progress.push(fraction),
    () => request,
  );
  return { request, progress, answer };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("the form of a message with files", () => {
  it("has the text and each file with its name", () => {
    const form = uploadForm("See these", [photo(), new File(["pdf"], "dekont şubat.pdf")]);

    expect(form.get("message")).toBe("See these");
    expect(form.getAll("files").map((file) => (file as File).name)).toEqual([
      "photo.jpg",
      "dekont şubat.pdf",
    ]);
    expect([...form.keys()]).toEqual(["message", "files", "files"]);
  });
});

describe("uploading", () => {
  it("posts the form with the headers, leaving the content type to the browser", async () => {
    const { request, answer } = start();
    request.answer(201, '{"ok":true}');

    expect(await answer).toEqual({ status: 201, body: { ok: true } });
    expect([request.method, request.url]).toEqual(["POST", "/api/x"]);
    expect(request.headers).toEqual({ "X-Support-Token": "t" });
    expect(request.sent?.get("message")).toBe("hello");
  });

  it("reports progress from 0 to 1, and null when it cannot be known", async () => {
    const { request, progress, answer } = start();
    request.progress(25, 100);
    request.progress(1, 0, false);
    request.progress(110, 100);
    request.answer(201, "{}");
    await answer;

    expect(progress).toEqual([0, 0.25, null, 1]);
  });

  it.each([
    [413, '{"message":"too large"}', { message: "too large" }],
    [502, "<html>Bad gateway</html>", null],
    [201, "", null],
  ])("resolves with the answer %i whatever it holds", async (status, text, body) => {
    const { request, answer } = start();
    request.answer(status, text);

    expect(await answer).toEqual({ status, body });
  });

  it("rejects when the connection fails", async () => {
    const { request, answer } = start();
    request.onerror?.();

    await expect(answer).rejects.toThrow();
  });

  it("gives up after a minute of silence, and waits again after every sign of life", async () => {
    vi.useFakeTimers();
    const { request, answer } = start();
    const outcome = answer.then(
      () => "answered",
      () => "gave up",
    );

    await vi.advanceTimersByTimeAsync(UPLOAD_IDLE_MS - 1);
    request.progress(10, 100);
    await vi.advanceTimersByTimeAsync(UPLOAD_IDLE_MS - 1);
    expect(request.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(request.aborted).toBe(true);
    expect(await outcome).toBe("gave up");
  });

  it("stops its timer once answered", async () => {
    vi.useFakeTimers();
    const { request, answer } = start();
    request.answer(201, "{}");
    await answer;
    await vi.advanceTimersByTimeAsync(UPLOAD_IDLE_MS * 2);

    expect(request.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});
