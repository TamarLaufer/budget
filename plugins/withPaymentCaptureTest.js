const { withSettingsGradle } = require("expo/config-plugins");

/**
 * Links the development-only payment-capture test module (modules/payment-capture-test) into
 * development builds only. Every other build excludes it from Expo autolinking, so its native
 * code, its notification-listener service and the synthetic test generator are not in the app
 * at all. Applied at prebuild, since android/ is generated. Re-running prebuild for another
 * variant without --clean updates the line instead of stacking a second one.
 */

const MODULE_NAME = "payment-capture-test";
const MARKER = "// Spendo: payment-capture test module is development-only";
const EXCLUDE_LINE = `expoAutolinking.exclude = (expoAutolinking.exclude ?: []) + ["${MODULE_NAME}"] ${MARKER}`;
const USE_EXPO_MODULES = /^expoAutolinking\.useExpoModules\(\)/m;

/** Adds (enabled = false) or removes (enabled = true) the autolinking exclusion. Idempotent. */
function setPaymentCaptureTestLinked(contents, enabled) {
  const cleaned = contents
    .split("\n")
    .filter((line) => !line.includes(MARKER))
    .join("\n");
  if (enabled) return cleaned;
  if (!USE_EXPO_MODULES.test(cleaned)) {
    throw new Error("withPaymentCaptureTest: expoAutolinking.useExpoModules() not found in settings.gradle");
  }
  return cleaned.replace(USE_EXPO_MODULES, (match) => `${EXCLUDE_LINE}\n${match}`);
}

function withPaymentCaptureTest(config, { enabled = false } = {}) {
  return withSettingsGradle(config, (mod) => {
    if (mod.modResults.language !== "groovy") {
      throw new Error("withPaymentCaptureTest: only a Groovy settings.gradle is supported");
    }
    mod.modResults.contents = setPaymentCaptureTestLinked(mod.modResults.contents, enabled);
    return mod;
  });
}

module.exports = withPaymentCaptureTest;
module.exports.setPaymentCaptureTestLinked = setPaymentCaptureTestLinked;
module.exports.PAYMENT_CAPTURE_TEST_MODULE = MODULE_NAME;
