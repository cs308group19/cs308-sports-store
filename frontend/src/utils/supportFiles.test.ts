import { describe, expect, it } from "vitest";
import {
  addFiles,
  ALLOWED_TYPES,
  carriesFiles,
  categoryOf,
  FILE_ACCEPT,
  fileProblem,
  formatBytes,
  MAX_FILE_BYTES,
  MAX_VIDEO_BYTES,
  needsTextHint,
  uploadLabel,
} from "./supportFiles";

const file = (name: string, size = 100) => ({ name, size });

describe("which files can be attached", () => {
  it.each([
    ["photo.jpg", "image"],
    ["Photo.JPEG", "image"],
    ["shot.png", "image"],
    ["shot.webp", "image"],
    ["receipt.pdf", "pdf"],
    ["swing.mp4", "video"],
    ["swing.webm", "video"],
  ])("takes %s", (name, category) => {
    expect(categoryOf(name)).toBe(category);
    expect(fileProblem(file(name))).toBeNull();
  });

  it.each([
    "notes.txt",
    "page.html",
    "drawing.svg",
    "photo.heic",
    "clip.mov",
    "archive.zip",
    "photo",
    "photo.",
    "photo.constructor",
    "pdf",
  ])("refuses %s by name", (name) => {
    expect(categoryOf(name)).toBeNull();
    expect(fileProblem(file(name))).toContain(`"${name}" can't be attached.`);
  });

  it("refuses an empty file", () => {
    expect(fileProblem(file("a.png", 0))).toBe('"a.png" is empty.');
  });

  it.each([
    ["a.jpg", MAX_FILE_BYTES],
    ["a.pdf", MAX_FILE_BYTES],
    ["a.mp4", MAX_VIDEO_BYTES],
    ["a.webm", MAX_VIDEO_BYTES],
  ])("limits the size of %s to the byte", (name, limit) => {
    expect(fileProblem(file(name, limit))).toBeNull();
    expect(fileProblem(file(name, limit + 1))).toContain("is too large");
  });

  it("uses the backend's limits", () => {
    expect([MAX_FILE_BYTES, MAX_VIDEO_BYTES]).toEqual([10_485_760, 26_214_400]);
  });

  it("offers the picker the extensions and the types", () => {
    expect(FILE_ACCEPT.split(",")).toEqual(
      expect.arrayContaining([".jpg", ".jpeg", ".pdf", ".webm", "image/jpeg", "video/mp4"]),
    );
    expect([...ALLOWED_TYPES].sort()).toEqual([
      "application/pdf",
      "image/jpeg",
      "image/png",
      "image/webp",
      "video/mp4",
      "video/webm",
    ]);
  });
});

describe("adding files to a message", () => {
  it("adds up to three", () => {
    const first = addFiles([], [file("1.png"), file("2.png")]);
    const second = addFiles(first.files, [file("3.png"), file("4.png")]);

    expect(first.problem).toBeNull();
    expect(second.files.map((each) => each.name)).toEqual(["1.png", "2.png", "3.png"]);
    expect(second.problem).toBe("You can attach at most 3 files to a message.");
  });

  it("keeps the good ones and says why the first bad one was left out", () => {
    const result = addFiles([], [file("a.png"), file("b.exe"), file("c.pdf", 0), file("d.pdf")]);

    expect(result.files.map((each) => each.name)).toEqual(["a.png", "d.pdf"]);
    expect(result.problem).toContain('"b.exe"');
  });

  it("does not let a refused file use up a place", () => {
    const result = addFiles([], [file("x.txt"), file("1.png"), file("2.png"), file("3.png")]);

    expect(result.files).toHaveLength(3);
  });

  it("leaves the list it was given alone", () => {
    const current = [file("1.png")];
    addFiles(current, [file("2.png")]);
    expect(current).toHaveLength(1);
  });
});

describe("words about files", () => {
  it.each([
    [0, "0 B"],
    [820, "820 B"],
    [1024, "1 KB"],
    [14_600, "14 KB"],
    [1_048_000, "1023 KB"],
    [1_048_200, "1 MB"],
    [2_500_000, "2.4 MB"],
    [10 * 1024 * 1024, "10 MB"],
    [10 * 1024 * 1024 + 1, "10.1 MB"],
    [26_214_400, "25 MB"],
  ])("writes %i bytes as %s", (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text);
  });

  it.each([
    [null, "Uploading…"],
    [0, "Uploading 0%"],
    [0.456, "Uploading 45%"],
    [0.999, "Uploading 99%"],
    [1, "Saving…"],
  ])("shows progress %s", (progress, text) => {
    expect(uploadLabel(progress)).toBe(text);
  });

  it("asks for text only while files wait for it", () => {
    expect(needsTextHint(0, "")).toBeNull();
    expect(needsTextHint(1, "  ")).toBe("Add a message to send your file.");
    expect(needsTextHint(2, "")).toBe("Add a message to send your files.");
    expect(needsTextHint(2, "here")).toBeNull();
  });

  it("tells a dragged file from dragged text", () => {
    expect(carriesFiles(["Files"])).toBe(true);
    expect(carriesFiles(["text/plain", "text/uri-list"])).toBe(false);
    expect(carriesFiles([])).toBe(false);
    expect(carriesFiles(undefined)).toBe(false);
  });
});
