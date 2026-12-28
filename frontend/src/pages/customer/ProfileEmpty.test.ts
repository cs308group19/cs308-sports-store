import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SessionUser } from "../../auth/types";
import type { SupportList } from "../../components/support/useSupportList";
import { Profile } from "./Profile";
import { NO_HOME_ADDRESS, NO_TAX_ID, detailClass } from "./profileDetails";

vi.mock("../../auth/AuthProvider", () => ({ useAuth: () => ({ updateProfile: async () => {} }) }));
vi.mock("../../components/support/SupportCard", () => ({ SupportCard: () => null }));

const user: SessionUser = {
  id: "u1",
  name: "Jamie Taylor",
  email: "jamie@example.com",
  taxId: null,
  homeAddress: "  ",
  role: "Customer",
};

const render = (u: SessionUser) =>
  renderToStaticMarkup(
    createElement(Profile, {
      user: u,
      navigate: () => {},
      support: {} as SupportList,
      openSupportRequest: () => {},
    }),
  );

describe("SCRUM-132 compact empty profile details", () => {
  it("renders missing values without the generic empty class", () => {
    const html = render(user);
    expect(html).toContain(`<dd class="missing">${NO_TAX_ID}</dd>`);
    expect(html).toContain(`<dd class="missing">${NO_HOME_ADDRESS}</dd>`);
    expect(html).not.toMatch(/class="empty"/);
  });

  it("gives filled values no class", () => {
    const html = render({ ...user, taxId: "1234567890", homeAddress: "Tuzla, Istanbul" });
    expect(html).toContain("<dd>1234567890</dd>");
    expect(html).not.toContain(NO_TAX_ID);
    expect(detailClass("1234567890")).toBeUndefined();
    expect(detailClass(null)).toBe("missing");
  });
});

describe("customer ID on the signed-in profile", () => {
  const firstId = "ac31a389-bb35-48fa-b3a6-1a87307560a4";
  const secondId = "a12c14a6-4d66-4640-be69-c7cf886243e3";

  it("shows the full customer ID separately from the tax ID", () => {
    const html = render({ ...user, id: firstId, taxId: "TR-1234567890" });

    expect(html).toContain(`<dt>Customer ID</dt><dd>${firstId}</dd>`);
    expect(html).toContain("<dt>Tax ID</dt><dd>TR-1234567890</dd>");
  });

  it("uses the current account after switching users", () => {
    expect(render({ ...user, id: firstId })).toContain(firstId);

    const html = render({ ...user, id: secondId });
    expect(html).toContain(`<dt>Customer ID</dt><dd>${secondId}</dd>`);
    expect(html).not.toContain(firstId);
  });

  it.each(["Product Manager", "Sales Manager", "Support Agent"] as const)(
    "omits the customer ID for a %s",
    (role) => {
      const html = render({ ...user, id: firstId, role });

      expect(html).not.toContain("Customer ID");
      expect(html).not.toContain(firstId);
    },
  );
});
