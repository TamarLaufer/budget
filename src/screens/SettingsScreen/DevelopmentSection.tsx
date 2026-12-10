import { router } from "expo-router";
import { styled } from "styled-components/native";

import { Button } from "../../components/ui/Button";
import { Card, MutedText, SectionTitle } from "../../components/ui/Layout";
import { currentDevelopmentTools, type DevelopmentTool } from "../../devTools";
import { strings } from "../../strings/he";
import { colors } from "../../theme";

const DevCard = styled(Card)`
  border-style: dashed;
  border-color: ${colors.textMuted};
`;

const ROUTES = {
  paymentCaptureTest: { label: strings.PAYMENT_CAPTURE_TEST, path: "/payment-capture-test" },
  animationPractice: { label: strings.ANIMATION_PRACTICE, path: "/practice" },
} as const;

/**
 * Every development-only entry point in one clearly marked card. Renders nothing in production,
 * where no development tool exists (see devTools.ts).
 */
export function DevelopmentSection({ tools = currentDevelopmentTools }: { tools?: readonly DevelopmentTool[] }) {
  if (tools.length === 0) return null;
  return (
    <DevCard testID="development-section">
      <SectionTitle>{strings.DEVELOPMENT_TOOLS}</SectionTitle>
      <MutedText>{strings.DEVELOPMENT_TOOLS_HINT}</MutedText>
      {tools.map((tool) => (
        <Button
          key={tool}
          label={ROUTES[tool].label}
          variant="link"
          onPress={() => router.push(ROUTES[tool].path)}
          testID={`development-${tool}`}
        />
      ))}
    </DevCard>
  );
}
