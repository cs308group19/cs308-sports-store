import { describe, expect, it } from "vitest";
import { parseSupportPath, supportPath } from "./supportRoutes";

describe("support addresses", () => {
  it.each([
    ["/support/requests", "", { requestId: null, linkToken: null }],
    ["/support/requests/", "", { requestId: null, linkToken: null }],
    ["/support/requests/12", "", { requestId: 12, linkToken: null }],
    ["/support/requests/12/", "", { requestId: 12, linkToken: null }],
    ["/support/requests/12", "?t=abc_-1", { requestId: 12, linkToken: "abc_-1" }],
    ["/support/requests/12", "?utm=x&t=abc", { requestId: 12, linkToken: "abc" }],
    ["/support/requests/12", "?t=", { requestId: 12, linkToken: null }],
    [
      "/support/requests/9223372036854775807",
      "",
      { requestId: "9223372036854775807", linkToken: null },
    ],
  ])("reads %s%s", (path, search, route) => {
    expect(parseSupportPath(path, search)).toEqual(route);
  });

  it.each(["/support/requests/abc", "/support/requests/0", "/support/requests/-3"])(
    "shows the list for %s",
    (path) => {
      expect(parseSupportPath(path, "?t=x")).toEqual({ requestId: null, linkToken: null });
    },
  );

  it("drops a token too long to be one", () => {
    expect(parseSupportPath("/support/requests/1", `?t=${"a".repeat(101)}`)?.linkToken).toBeNull();
  });

  it.each([
    "/",
    "/auth",
    "/support",
    "/support/request",
    "/support/requests/1/2",
    "/x/support/requests",
  ])("knows %s is something else", (path) => {
    expect(parseSupportPath(path)).toBeNull();
  });

  it("writes addresses without any token", () => {
    expect(supportPath()).toBe("/support/requests");
    expect(supportPath(12)).toBe("/support/requests/12");
  });
});
