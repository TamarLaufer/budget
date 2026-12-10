import { fireEvent, render, screen } from "@testing-library/react-native";
import { router } from "expo-router";

import { developmentTools } from "../devTools";
import { DevelopmentSection } from "../screens/SettingsScreen/DevelopmentSection";

jest.mock("../../modules/payment-capture-test", () => ({ isPaymentCaptureTestAvailable: false }));
jest.mock("expo-router", () => ({ router: { push: jest.fn() } }));

describe("development-only tools", () => {
  it("offers nothing in a production build (release bundle, capture module not linked)", () => {
    expect(developmentTools({ devBundle: false, captureTestModule: false })).toEqual([]);
  });

  it("offers the payment-capture test screen only where the test module is linked", () => {
    expect(developmentTools({ devBundle: false, captureTestModule: true })).toEqual(["paymentCaptureTest"]);
    expect(developmentTools({ devBundle: true, captureTestModule: false })).toEqual(["animationPractice"]);
    expect(developmentTools({ devBundle: true, captureTestModule: true })).toEqual(["paymentCaptureTest", "animationPractice"]);
  });

  it("renders no development section when there are no tools", async () => {
    await render(<DevelopmentSection tools={[]} />);
    expect(screen.queryByTestId("development-section")).toBeNull();
  });

  it("groups the tools in one labelled section in a development build", async () => {
    await render(<DevelopmentSection tools={["paymentCaptureTest", "animationPractice"]} />);
    expect(screen.getByText("כלי פיתוח")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("development-paymentCaptureTest"));
    expect(router.push).toHaveBeenCalledWith("/payment-capture-test");
  });
});
