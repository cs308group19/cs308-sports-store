import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** SCRUM-48 and SCRUM-50. Sending and fetching files, and the customer details. */
const getSession = vi.fn();
const refreshSession = vi.fn();
vi.mock("../lib/supabase", () => ({ supabase: { auth: { getSession, refreshSession } } }));

const api = await import("./supportApi");

const TOKEN = "a".repeat(43);
const fetchMock = vi.fn();

/** Every upload made, and the answers the next ones get ([status, body], or null: no answer). */
let uploads: FakeXhr[];
let answers: ([number, unknown] | null)[];

class FakeXhr {
  url = "";
  headers: Record<string, string> = {};
  form: FormData | null = null;
  upload: { onprogress: ((event: object) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 0;
  responseText = "";
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  abort() {
    this.onabort?.();
  }
  send(form: FormData) {
    this.form = form;
    uploads.push(this);
    const answer = answers.shift();
    queueMicrotask(() => {
      if (!answer) return this.onerror?.();
      this.upload.onprogress?.({ lengthComputable: true, loaded: 5, total: 10 });
      [this.status] = answer;
      this.responseText = JSON.stringify(answer[1]);
      this.onload?.();
    });
  }
}

const photo = () => new File(["photo"], "photo.jpg", { type: "image/jpeg" });
const posted = { message: { id: 1 }, conversation: { id: 7 }, queuePosition: 1 };
const signedIn = (token = "session-1") =>
  getSession.mockResolvedValue({ data: { session: { access_token: token } } });

beforeEach(() => {
  uploads = [];
  answers = [];
  fetchMock.mockReset();
  getSession.mockReset();
  refreshSession.mockReset();
  getSession.mockResolvedValue({ data: { session: null } });
  const saved = new Map([["rally.support.tokens", JSON.stringify([TOKEN])]]);
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    },
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sending files", () => {
  it("uploads a guest's message as a form with the support token, and reports progress", async () => {
    answers = [[201, posted]];
    const progress: (number | null)[] = [];
    const changes = vi.fn();
    const stop = api.onSupportChange(changes);

    await api.sendMessage(7, "see this", {
      files: [photo()],
      onProgress: (fraction) => progress.push(fraction),
    });
    stop();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(uploads).toHaveLength(1);
    expect(uploads[0].url).toBe("/api/support/conversations/7/messages");
    expect(uploads[0].headers).toEqual({ "X-Support-Token": TOKEN });
    expect(uploads[0].form?.get("message")).toBe("see this");
    expect((uploads[0].form?.get("files") as File).name).toBe("photo.jpg");
    expect(progress).toEqual([0, 0.5]);
    expect(changes).toHaveBeenCalledTimes(1);
  });

  it("sends JSON when there are no files", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(posted), { status: 201 }));

    await api.sendMessage(7, "just text", { files: [] });

    expect(uploads).toEqual([]);
    expect(fetchMock.mock.calls[0][1].body).toBe('{"message":"just text"}');
  });

  it("uploads an agent's reply with the session and no support token", async () => {
    signedIn();
    answers = [[201, posted]];

    await api.sendAgentMessage(7, "here", { files: [photo()] });

    expect(uploads[0].url).toBe("/api/staff/support/conversations/7/messages");
    expect(uploads[0].headers).toEqual({ Authorization: "Bearer session-1" });
  });

  it.each([
    [400, '"photo.jpg" is really a PDF, and its name or type says otherwise.'],
    [413, "A file is too large. Images and PDFs can be at most 10 MB each, videos 25 MB."],
  ])("shows the server's reason for a %i", async (status, message) => {
    answers = [[status, { message }]];

    await expect(api.sendMessage(7, "x", { files: [photo()] })).rejects.toMatchObject({
      kind: "invalid",
      message,
    });
  });

  it("keeps its own words for a validation list, and for refusals without files", async () => {
    answers = [[400, { message: ["message must be longer"] }]];
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ message: "internal wording" }), { status: 400 }),
    );
    const own = new api.SupportError("invalid").message;

    await expect(api.sendMessage(7, "x", { files: [photo()] })).rejects.toMatchObject({
      message: own,
    });
    await expect(api.sendMessage(7, "x")).rejects.toMatchObject({ message: own });
  });

  it("says the connection failed when there is no answer", async () => {
    answers = [null];

    await expect(api.sendMessage(7, "x", { files: [photo()] })).rejects.toMatchObject({
      kind: "offline",
    });
  });

  it("refreshes an expired session once and uploads again", async () => {
    signedIn("old");
    refreshSession.mockImplementation(async () => {
      signedIn("new");
      return { data: { session: { access_token: "new" } }, error: null };
    });
    answers = [
      [404, {}],
      [201, posted],
    ];

    await api.sendMessage(7, "x", { files: [photo()] });

    expect(uploads.map((upload) => upload.headers.Authorization)).toEqual([
      "Bearer old",
      "Bearer new",
    ]);
    expect(refreshSession).toHaveBeenCalledTimes(1);
  });
});

describe("fetching a file", () => {
  const file = { id: 9, mimeType: "image/png" };
  const bytes = (type: string) => new Response(new Blob(["png bytes"], { type }), { status: 200 });

  it("asks with the session and the tokens, never putting them in the address", async () => {
    signedIn();
    fetchMock.mockResolvedValue(bytes("image/png"));

    const blob = await api.fetchAttachment(file, "customer");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/support/attachments/9");
    expect(init.headers).toEqual({
      Authorization: "Bearer session-1",
      "X-Support-Token": TOKEN,
    });
    expect([blob.type, await blob.text()]).toEqual(["image/png", "png bytes"]);
  });

  it("sends no guest token for an agent", async () => {
    signedIn();
    fetchMock.mockResolvedValue(bytes("image/png"));

    await api.fetchAttachment(file, "agent");

    expect(fetchMock.mock.calls[0][1].headers).toEqual({ Authorization: "Bearer session-1" });
  });

  it.each(["text/html", "image/svg+xml", ""])(
    "never makes a %j file the browser would run",
    async (mimeType) => {
      fetchMock.mockResolvedValue(bytes("text/html"));

      const blob = await api.fetchAttachment({ id: 9, mimeType }, "customer");

      expect(blob.type).toBe("application/octet-stream");
    },
  );

  it("takes the type of the message, not of the answer", async () => {
    fetchMock.mockResolvedValue(bytes("text/html"));

    expect((await api.fetchAttachment(file, "customer")).type).toBe("image/png");
  });

  it("refreshes an expired session once, for an agent too", async () => {
    signedIn("old");
    refreshSession.mockImplementation(async () => {
      signedIn("new");
      return { data: { session: { access_token: "new" } }, error: null };
    });
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 404 }));
    fetchMock.mockResolvedValueOnce(bytes("image/png"));

    await api.fetchAttachment(file, "agent");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe("Bearer new");
  });

  it("fails as not found for a file that is not theirs", async () => {
    fetchMock.mockResolvedValue(new Response('{"message":"File not found."}', { status: 404 }));

    await expect(api.fetchAttachment(file, "customer")).rejects.toMatchObject({
      kind: "not-found",
    });
  });

  it("requests a signed URL with disposition and handles null on local disk", async () => {
    signedIn();
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ url: "https://proj.supabase.co/storage/v1/object/sign/x", expiresInSeconds: 60 }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ url: null, expiresInSeconds: null }), { status: 200 }),
      );

    await expect(api.fetchAttachmentUrl(file, "customer", "inline")).resolves.toEqual({
      url: "https://proj.supabase.co/storage/v1/object/sign/x",
      expiresInSeconds: 60,
    });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/support/attachments/9/url");
    expect(fetchMock.mock.calls[0][1].body).toBe('{"disposition":"inline"}');

    await expect(api.fetchAttachmentUrl(file, "agent", "attachment")).resolves.toEqual({
      url: null,
      expiresInSeconds: null,
    });
  });
});

describe("the customer details", () => {
  const details = {
    name: "Jamie",
    email: "j@example.com",
    memberSince: "2026-01-01T00:00:00.000Z",
    cart: { items: [], total: 0 },
    orders: [],
    wishlist: [],
  };

  it("are asked for by request id, with the session only", async () => {
    signedIn();
    fetchMock.mockResolvedValue(new Response(JSON.stringify(details), { status: 200 }));

    await expect(api.fetchCustomerDetails(7)).resolves.toEqual(details);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/staff/support/conversations/7/customer");
    expect(init.headers).toEqual({ Authorization: "Bearer session-1" });
  });

  it.each([{}, { cart: {}, orders: [], wishlist: [] }, { ...details, orders: null }])(
    "rejects an answer it cannot show: %j",
    async (body) => {
      fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));

      await expect(api.fetchCustomerDetails(7)).rejects.toMatchObject({ kind: "server" });
    },
  );
});
