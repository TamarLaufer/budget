// eslint-disable-next-line @typescript-eslint/no-require-imports
const { setPaymentCaptureTestLinked } = require("../../plugins/withPaymentCaptureTest") as {
  setPaymentCaptureTestLinked: (contents: string, enabled: boolean) => string;
};

const SETTINGS = `plugins {
  id("expo-autolinking-settings")
}
expoAutolinking.useExpoModules()

rootProject.name = 'Spendo'
`;

const excludeLines = (contents: string) => contents.split("\n").filter((line) => line.includes('"payment-capture-test"'));

describe("withPaymentCaptureTest settings.gradle mod", () => {
  it("excludes the module from autolinking in non-development builds, before useExpoModules()", () => {
    const result = setPaymentCaptureTestLinked(SETTINGS, false);
    expect(excludeLines(result)).toHaveLength(1);
    expect(result.indexOf("payment-capture-test")).toBeLessThan(result.indexOf("expoAutolinking.useExpoModules()"));
    expect(result).toContain('expoAutolinking.exclude = (expoAutolinking.exclude ?: []) + ["payment-capture-test"]');
  });

  it("leaves development builds linked", () => {
    expect(setPaymentCaptureTestLinked(SETTINGS, true)).toBe(SETTINGS);
  });

  it("is idempotent and switches cleanly between variants without --clean", () => {
    const production = setPaymentCaptureTestLinked(SETTINGS, false);
    expect(setPaymentCaptureTestLinked(production, false)).toBe(production);
    expect(setPaymentCaptureTestLinked(production, true)).toBe(SETTINGS);
  });

  it("fails the prebuild instead of silently linking the module when the anchor is missing", () => {
    expect(() => setPaymentCaptureTestLinked("rootProject.name = 'Spendo'\n", false)).toThrow(/useExpoModules/);
  });
});
