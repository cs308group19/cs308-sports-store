import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.fn();
vi.mock("../lib/supabase", () => ({ supabase: { auth: { getSession } } }));

const mediaApi = await import("./catalogueMediaApi");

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
      this.upload.onprogress?.({ lengthComputable: true, loaded: 10, total: 20 });
      [this.status] = answer;
      this.responseText = JSON.stringify(answer[1]);
      this.onload?.();
    });
  }
}

beforeEach(() => {
  uploads = [];
  answers = [];
  getSession.mockReset();
  getSession.mockResolvedValue({ data: { session: { access_token: "pm-jwt" } } });
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("validateCatalogueImageFile", () => {
  it("accepts JPG, PNG and WebP files up to 5 MB", () => {
    expect(
      mediaApi.validateCatalogueImageFile(
        new File(["bytes"], "shoe.webp", { type: "image/webp" }),
      ),
    ).toBeNull();
  });

  it("rejects empty files, unsupported extensions, and files larger than 5 MB", () => {
    expect(
      mediaApi.validateCatalogueImageFile(new File([], "empty.jpg", { type: "image/jpeg" })),
    ).toContain("empty");
    expect(
      mediaApi.validateCatalogueImageFile(
        new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" }),
      ),
    ).toContain("not supported");
    const big = new File([new Uint8Array(mediaApi.MAX_CATALOGUE_IMAGE_BYTES + 1)], "huge.png", {
      type: "image/png",
    });
    expect(mediaApi.validateCatalogueImageFile(big)).toContain("at most 5 MB");
  });
});

describe("uploadProductImage and uploadCategoryImage", () => {
  it("uploads product photos only through the backend with bearer auth and reports progress", async () => {
    answers = [
      [
        201,
        {
          id: 5,
          thumbUrl: "/api/media/products/3/a-thumb.webp",
          cardUrl: "/api/media/products/3/a-card.webp",
          fullUrl: "/api/media/products/3/a-full.webp",
          altText: "Side angle",
          sortOrder: 0,
          isPrimary: true,
          width: 800,
          height: 800,
          sizeBytes: 12000,
        },
      ],
    ];
    const progress: (number | null)[] = [];

    const created = await mediaApi.uploadProductImage(
      3,
      new File(["img"], "shoe.jpg", { type: "image/jpeg" }),
      { altText: "Side angle", isPrimary: true, onProgress: (v) => progress.push(v) },
    );

    expect(created.id).toBe(5);
    expect(uploads[0].url).toBe("/api/staff/products/3/images");
    expect(uploads[0].headers).toEqual({ Authorization: "Bearer pm-jwt" });
    expect(uploads[0].form?.get("altText")).toBe("Side angle");
    expect(uploads[0].form?.get("isPrimary")).toBe("true");
    expect(progress).toEqual([0, 0.5]);
  });

  it("uploads category photos through /api/staff/categories/:id/image and surfaces server errors", async () => {
    answers = [[400, { message: '"fake.jpg" is not a supported image.' }]];

    await expect(
      mediaApi.uploadCategoryImage(2, new File(["bad"], "fake.jpg", { type: "image/jpeg" })),
    ).rejects.toMatchObject({
      status: 400,
      message: '"fake.jpg" is not a supported image.',
    });
    expect(uploads[0].url).toBe("/api/staff/categories/2/image");
  });
});
