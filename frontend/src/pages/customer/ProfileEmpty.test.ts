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
