import * as Notifications from "expo-notifications";
import { useState } from "react";
import { styled } from "styled-components/native";

import {
  clearEvents,
  generateTestPayment,
  getWalletEvents,
  isPaymentCaptureTestAvailable,
  openListenerSettings,
  openNotificationSettings,
  postTestImportPayment,
  requestRebind,
  type CapturedTestEvent,
} from "../../../modules/payment-capture-test";
import { messageFromUnknown } from "../../api/errorMessage";
import { formatAgorot } from "../../budget/money";
import { Button } from "../../components/ui/Button";
import { EmptyState, ErrorBanner, InfoBanner } from "../../components/ui/Feedback";
import { BodyText, Card, MutedText, ScrollScreen, SectionTitle, SpaceBetweenRow } from "../../components/ui/Layout";
import { usePaymentCaptureTest } from "../../paymentCapture/usePaymentCaptureTest";
import { format } from "../../strings/format";
import { strings } from "../../strings/he";
import { colors, fontSize, radius, spacing } from "../../theme";

const DELAY_SECONDS = 10;

/**
 * TEST payments for the review flow. Amounts are expense-data fixtures; merchants are anonymized.
 * They are not Cal, max or Wallet notification formats.
 */
export const TEST_IMPORT_FIXTURES = [
  { testId: "fixture-1", merchant: "TEST מרכול א", amountAgorot: 3490 },
  { testId: "fixture-2", merchant: "TEST בית קפה ב", amountAgorot: 7380 },
  { testId: "fixture-3", merchant: "TEST תחנת דלק ג", amountAgorot: 6300 },
  { testId: "fixture-4", merchant: "TEST בית קפה ד", amountAgorot: 7380 },
  { testId: "fixture-5", merchant: "TEST מרכול ה", amountAgorot: 3490 },
  { testId: "fixture-6", merchant: "TEST מאפייה ו", amountAgorot: 6300 },
] as const;

const StatusPill = styled.Text<{ $ok: boolean }>`
  font-size: ${fontSize.caption}px;
  font-weight: 700;
  color: ${({ $ok }) => ($ok ? colors.success : colors.danger)};
  background-color: ${({ $ok }) => ($ok ? colors.selected : colors.dangerSurface)};
  border-radius: ${radius.pill}px;
  padding-vertical: ${spacing.xs / 2}px;
  padding-horizontal: ${spacing.sm}px;
  overflow: hidden;
`;

const EventItem = styled.View`
  gap: ${spacing.xs}px;
  padding-vertical: ${spacing.sm}px;
  border-bottom-width: 1px;
  border-bottom-color: ${colors.border};
`;

const pad = (value: number) => String(value).padStart(2, "0");

/** e.g. "08/12 14:05:09", in the device's time zone. */
function formatCapturedAt(ms: number): string {
  const date = new Date(ms);
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function errorText(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return (typeof code === "string" && strings.PAYMENT_CAPTURE_ERRORS[code]) || messageFromUnknown(error);
}

function StatusRow({ label, ok, okText, notOkText }: { label: string; ok: boolean; okText: string; notOkText: string }) {
  return (
    <SpaceBetweenRow>
      <BodyText>{label}</BodyText>
      <StatusPill $ok={ok}>{ok ? okText : notOkText}</StatusPill>
    </SpaceBetweenRow>
  );
}

/**
 * Development-only proof of concept: checks that Android's notification listener receives and
 * stores a synthetic payment notification. Events appear here only after the native listener
 * captured them; this screen never writes events itself.
 */
export default function PaymentCaptureTestScreen() {
  if (!isPaymentCaptureTestAvailable) return <EmptyState title={strings.PAYMENT_CAPTURE_UNAVAILABLE} />;
  return <PaymentCaptureTest />;
}

function PaymentCaptureTest() {
  const { status, events, refresh } = usePaymentCaptureTest();
  const [notice, setNotice] = useState<string | null>(null);
  const [testImportNotice, setTestImportNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const attempt = (action: () => void | Promise<void>) => async () => {
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      refresh();
    }
  };

  // POST_NOTIFICATIONS (display) is a runtime permission; ask while Android still shows the
  // prompt, otherwise only the app's notification settings can turn it on.
  const allowDisplay = attempt(async () => {
    const current = await Notifications.getPermissionsAsync();
    if (current.canAskAgain) await Notifications.requestPermissionsAsync();
    else openNotificationSettings();
  });

  const generate = (delaySeconds: number) =>
    attempt(() => {
      generateTestPayment(delaySeconds);
      setNotice(delaySeconds > 0 ? strings.PAYMENT_CAPTURE_SCHEDULED : strings.PAYMENT_CAPTURE_POSTED);
    });

  if (!status) return null;
  const canDisplay = status.notificationsEnabled && status.testChannelEnabled;

  return (
    <ScrollScreen testID="payment-capture-test">
      <MutedText>{strings.PAYMENT_CAPTURE_INTRO}</MutedText>

      <Card>
        <StatusRow
          label={strings.PAYMENT_CAPTURE_DISPLAY_PERMISSION}
          ok={status.notificationsEnabled}
          okText={strings.PAYMENT_CAPTURE_GRANTED}
          notOkText={strings.PAYMENT_CAPTURE_DENIED}
        />
        <MutedText>{strings.PAYMENT_CAPTURE_DISPLAY_PERMISSION_HINT}</MutedText>
        {status.notificationsEnabled && !status.testChannelEnabled ? <InfoBanner message={strings.PAYMENT_CAPTURE_CHANNEL_OFF} /> : null}
        {!canDisplay ? (
          <Button
            label={strings.PAYMENT_CAPTURE_ALLOW_DISPLAY}
            variant="secondary"
            compact
            onPress={status.notificationsEnabled ? attempt(openNotificationSettings) : allowDisplay}
            testID="payment-capture-allow-display"
          />
        ) : null}
      </Card>

      <Card>
        <StatusRow
          label={strings.PAYMENT_CAPTURE_LISTENER_ACCESS}
          ok={status.listenerAccessGranted}
          okText={strings.PAYMENT_CAPTURE_GRANTED}
          notOkText={strings.PAYMENT_CAPTURE_DENIED}
        />
        <MutedText>{strings.PAYMENT_CAPTURE_LISTENER_ACCESS_HINT}</MutedText>
        <Button
          label={strings.PAYMENT_CAPTURE_OPEN_LISTENER_SETTINGS}
          variant="secondary"
          compact
          onPress={attempt(openListenerSettings)}
          testID="payment-capture-open-listener-settings"
        />
        {status.listenerAccessGranted ? (
          <>
            <StatusRow
              label={strings.PAYMENT_CAPTURE_LISTENER_CONNECTION}
              ok={status.listenerConnected}
              okText={strings.PAYMENT_CAPTURE_CONNECTED}
              notOkText={strings.PAYMENT_CAPTURE_DISCONNECTED}
            />
            {!status.listenerConnected ? (
              <Button label={strings.PAYMENT_CAPTURE_REBIND} variant="link" compact onPress={attempt(requestRebind)} />
            ) : null}
          </>
        ) : null}
      </Card>

      <Card>
        <Button
          label={strings.PAYMENT_CAPTURE_GENERATE}
          onPress={generate(0)}
          disabled={!canDisplay}
          testID="payment-capture-generate"
        />
        <Button
          label={strings.PAYMENT_CAPTURE_GENERATE_DELAYED}
          variant="secondary"
          onPress={generate(DELAY_SECONDS)}
          disabled={!canDisplay}
          testID="payment-capture-generate-delayed"
        />
        <MutedText>{strings.PAYMENT_CAPTURE_GENERATE_HINT}</MutedText>
        {!status.listenerAccessGranted ? <InfoBanner message={strings.PAYMENT_CAPTURE_NOT_CAPTURING} /> : null}
        <InfoBanner message={notice} />
        <ErrorBanner message={error} />
      </Card>

      <Card>
        <SectionTitle>{strings.TEST_IMPORT_TITLE}</SectionTitle>
        <MutedText>{strings.TEST_IMPORT_HINT}</MutedText>
        {TEST_IMPORT_FIXTURES.map((fixture) => (
          <Button
            key={fixture.testId}
            label={format(strings.TEST_IMPORT_POST, { merchant: fixture.merchant, amount: formatAgorot(fixture.amountAgorot) })}
            variant="secondary"
            compact
            disabled={!canDisplay}
            onPress={attempt(() => {
              // A payment already stored is a repeat delivery: say so, since no approval
              // notification follows. A new one is stored by the listener just after this.
              const importId = postTestImportPayment(fixture.testId, fixture.merchant, fixture.amountAgorot);
              const known = getWalletEvents().find((e) => e.importId === importId);
              setTestImportNotice(
                !known
                  ? format(strings.TEST_IMPORT_POSTED, { id: fixture.testId })
                  : known.status === "pending"
                    ? format(strings.TEST_IMPORT_ALREADY_PENDING, { id: fixture.testId })
                    : format(strings.TEST_IMPORT_ALREADY_HANDLED, {
                        id: fixture.testId,
                        state: strings.WALLET_STATE[known.status] ?? known.status,
                      }),
              );
            })}
            testID={`test-import-${fixture.testId}`}
          />
        ))}
        <InfoBanner message={testImportNotice} />
      </Card>

      <Card>
        <SectionTitle>{strings.PAYMENT_CAPTURE_EVENTS}</SectionTitle>
        <MutedText>{format(strings.PAYMENT_CAPTURE_EVENTS_HINT, { max: status.maxEvents })}</MutedText>
        {events.length === 0 ? <MutedText>{strings.PAYMENT_CAPTURE_NO_EVENTS}</MutedText> : events.map((event) => <EventRow key={event.id} event={event} />)}
        <Button
          label={strings.PAYMENT_CAPTURE_CLEAR}
          variant="danger"
          compact
          disabled={events.length === 0}
          onPress={attempt(clearEvents)}
          testID="payment-capture-clear"
        />
      </Card>
    </ScrollScreen>
  );
}

function EventRow({ event }: { event: CapturedTestEvent }) {
  return (
    <EventItem testID="payment-capture-event">
      <SpaceBetweenRow>
        <BodyText>{event.merchant}</BodyText>
        <BodyText>{formatAgorot(event.amountAgorot)}</BodyText>
      </SpaceBetweenRow>
      <MutedText>{format(strings.PAYMENT_CAPTURE_CAPTURED_AT, { time: formatCapturedAt(event.capturedAt) })}</MutedText>
    </EventItem>
  );
}
