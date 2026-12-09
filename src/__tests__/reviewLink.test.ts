import type { WalletEvent } from "../../modules/payment-capture-test";
import { redirectSystemPath } from "../app/+native-intent";
import { redirectReviewLink, reviewLinkImportId } from "../paymentCapture/reviewLink";

const mockNative = { events: [] as Partial<WalletEvent>[], throws: false };

jest.mock("../../modules/payment-capture-test", () => ({
  isPaymentCaptureTestAvailable: true,
  getWalletEvents: () => {
    if (mockNative.throws) throw new Error("native module gone");
    return mockNative.events;
  },
}));

const ID = "test:A3mklJ99DxyzABCDEFGHIJ";
const link = `spendo://wallet-review/${encodeURIComponent(ID)}`;

beforeEach(() => {
  mockNative.events = [];
  mockNative.throws = false;
});

describe("payment review links", () => {
  it("reads the import id from the notification's link and from in-app paths", () => {
    expect(reviewLinkImportId(link)).toBe(ID);
    expect(reviewLinkImportId(`/wallet-review/${encodeURIComponent(ID)}`)).toBe(ID);
    expect(reviewLinkImportId("/transactions")).toBeNull();
  });

  it("opens the review screen while the payment is pending", () => {
    mockNative.events = [{ importId: ID, status: "pending" }];
    expect(redirectReviewLink(link)).toBe(link);
  });

  it.each(["rejected", "imported"] as const)("sends a replayed link to a %s payment to the pending list", (status) => {
    mockNative.events = [{ importId: ID, status }];
    expect(redirectReviewLink(link)).toBe("/wallet-imports");
  });

  it("sends a link to an unknown payment to the pending list", () => {
    expect(redirectReviewLink(link)).toBe("/wallet-imports");
  });

  it("leaves every other link alone", () => {
    expect(redirectReviewLink("spendo://transaction/123")).toBe("spendo://transaction/123");
  });

  it("never throws from +native-intent", () => {
    mockNative.throws = true;
    expect(redirectSystemPath({ path: link, initial: true })).toBe("/");
    expect(redirectSystemPath({ path: "/budgets", initial: false })).toBe("/budgets");
  });
});
