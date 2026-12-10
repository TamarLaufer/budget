import { router } from "expo-router";
import { Pressable } from "react-native";
import { styled } from "styled-components/native";

import { isPaymentCaptureTestAvailable, type WalletEvent } from "../../../modules/payment-capture-test";
import { formatAgorot } from "../../budget/money";
import { EmptyState } from "../../components/ui/Feedback";
import { BodyText, Card, MutedText, ScrollScreen, SectionTitle, SpaceBetweenRow } from "../../components/ui/Layout";
import { parseCandidate } from "../../paymentCapture/walletImport";
import { useWalletImportState } from "../../paymentCapture/useWalletImportState";
import { strings } from "../../strings/he";
import { colors, spacing } from "../../theme";
import { formatPaymentTime, StatusPill } from "./walletFormat";

const Item = styled.View`
  gap: ${spacing.xs}px;
  padding-vertical: ${spacing.sm}px;
  border-bottom-width: 1px;
  border-bottom-color: ${colors.border};
`;

/** Captured Wallet payments: pending ones first, each opening its review screen. */
export default function WalletImportsScreen() {
  if (!isPaymentCaptureTestAvailable) return <EmptyState title={strings.PAYMENT_CAPTURE_UNAVAILABLE} />;
  return <WalletImports />;
}

function WalletImports() {
  const { events } = useWalletImportState();
  const pending = events.filter((e) => e.status === "pending");
  const decided = events.filter((e) => e.status !== "pending");
  if (events.length === 0) return <EmptyState title={strings.WALLET_IMPORTS_EMPTY} />;
  return (
    <ScrollScreen testID="wallet-imports">
      {pending.length > 0 ? (
        <Card>
          <SectionTitle>{strings.WALLET_IMPORTS_PENDING}</SectionTitle>
          {pending.map((e) => (
            <Row key={e.importId} event={e} />
          ))}
        </Card>
      ) : null}
      {decided.length > 0 ? (
        <Card>
          <SectionTitle>{strings.WALLET_IMPORTS_DECIDED}</SectionTitle>
          {decided.map((e) => (
            <Row key={e.importId} event={e} />
          ))}
        </Card>
      ) : null}
    </ScrollScreen>
  );
}

function Row({ event }: { event: WalletEvent }) {
  const parsed = parseCandidate(event);
  const label = parsed.kind === "payment" ? parsed.merchant : (event.title ?? strings.WALLET_REVIEW_TITLE);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: "/wallet-review/[importId]", params: { importId: event.importId } })}
      testID="wallet-import-row"
    >
      <Item>
        <SpaceBetweenRow>
          <BodyText>{label}</BodyText>
          {parsed.kind === "payment" ? <BodyText>{formatAgorot(parsed.amountAgorot)}</BodyText> : null}
        </SpaceBetweenRow>
        <SpaceBetweenRow>
          <MutedText>{formatPaymentTime(event.occurredAt)}</MutedText>
          <StatusPill $state={event.status}>{strings.WALLET_STATE[event.status]}</StatusPill>
        </SpaceBetweenRow>
      </Item>
    </Pressable>
  );
}
