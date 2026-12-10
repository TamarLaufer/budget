import { router, useNavigation } from "expo-router";
import { useCallback, useState } from "react";
import { Alert } from "react-native";

import { isPaymentCaptureTestAvailable, type WalletEvent } from "../../../modules/payment-capture-test";
import { messageFromUnknown } from "../../api/errorMessage";
import { formatAgorot } from "../../budget/money";
import { Button } from "../../components/ui/Button";
import { ChipGroup } from "../../components/ui/ChipGroup/ChipGroup";
import { EmptyState, ErrorBanner, InfoBanner } from "../../components/ui/Feedback";
import { BodyText, Card, MutedText, ScrollScreen, SectionTitle, SpaceBetweenRow } from "../../components/ui/Layout";
import { useScreenData } from "../../hooks/useScreenData";
import { PENDING_PAYMENTS_PATH } from "../../paymentCapture/reviewLink";
import { approveWalletCandidate, parseCandidate, rejectWalletCandidate } from "../../paymentCapture/walletImport";
import { useWalletImportState } from "../../paymentCapture/useWalletImportState";
import { useAppDispatch, useAppSelector } from "../../store";
import { selectActiveCategories, type Dataset } from "../../store/selectors";
import { format } from "../../strings/format";
import { strings } from "../../strings/he";
import { formatPaymentTime, StatusPill } from "./walletFormat";

const DATASETS: readonly Dataset[] = ["categories"];

/**
 * Leaves the review screen once its payment is decided: back to the pending-payments list when the
 * user came from there, otherwise the review route is replaced by that list, so neither Back nor a
 * reopened app returns to it. Works with no history too (a notification opened on a cold start).
 */
function useLeaveReview(): () => void {
  const navigation = useNavigation();
  return useCallback(() => {
    const routes = navigation.getState()?.routes ?? [];
    if (routes[routes.length - 2]?.name === "wallet-imports") router.back();
    else router.replace(PENDING_PAYMENTS_PATH);
  }, [navigation]);
}

/**
 * Approve or reject one captured Wallet payment. Opened from its "awaiting approval" notification
 * or from the list in Settings; like every app route it exists only when signed in and unlocked.
 */
export default function WalletReviewScreen({ importId }: { importId: string }) {
  if (!isPaymentCaptureTestAvailable) return <EmptyState title={strings.PAYMENT_CAPTURE_UNAVAILABLE} />;
  return <WalletReview importId={importId} />;
}

function WalletReview({ importId }: { importId: string }) {
  useScreenData(DATASETS);
  const { events, settings } = useWalletImportState();
  const leave = useLeaveReview();
  const event = events.find((e) => e.importId === importId);
  if (!event) {
    return (
      <ScrollScreen testID="wallet-review-missing">
        <EmptyState title={strings.WALLET_REVIEW_NOT_FOUND} />
        <Button label={strings.WALLET_IMPORT_VIEW} variant="secondary" onPress={leave} testID="wallet-review-to-list" />
      </ScrollScreen>
    );
  }
  return (
    <Review
      key={event.importId}
      event={event}
      defaultCategoryId={settings?.categoryId ?? null}
      defaultHouseholdId={settings?.householdId ?? null}
      onDone={leave}
    />
  );
}

interface ReviewProps {
  event: WalletEvent;
  defaultCategoryId: string | null;
  defaultHouseholdId: string | null;
  /** Called after a successful approval or rejection. */
  onDone: () => void;
}

function Review({ event, defaultCategoryId, defaultHouseholdId, onDone }: ReviewProps) {
  const dispatch = useAppDispatch();
  const categories = useAppSelector(selectActiveCategories);
  const householdId = useAppSelector((s) => s.auth.me?.membership?.household.id ?? null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The Settings default applies only in the household it was chosen in, and while it is active.
  const fallback =
    defaultHouseholdId === householdId && categories.some((c) => c.id === defaultCategoryId) ? defaultCategoryId : null;
  const categoryId = chosen ?? fallback;
  const parsed = parseCandidate(event);
  const pending = event.status === "pending";

  const approve = async () => {
    if (!categoryId || busy) return;
    setBusy(true);
    setError(null);
    try {
      await approveWalletCandidate(dispatch, event.importId, categoryId);
    } catch (e) {
      // Still pending: stay here so the user can retry or reject.
      setError(messageFromUnknown(e));
      setBusy(false);
      return;
    }
    onDone();
  };

  const reject = () =>
    Alert.alert(strings.WALLET_REJECT, undefined, [
      { text: strings.CANCEL, style: "cancel" },
      {
        text: strings.WALLET_REJECT,
        style: "destructive",
        onPress: () => {
          try {
            rejectWalletCandidate(event.importId);
          } catch (e) {
            setError(messageFromUnknown(e));
            return;
          }
          onDone();
        },
      },
    ]);

  return (
    <ScrollScreen testID="wallet-review">
      <MutedText>{strings.WALLET_REVIEW_INTRO}</MutedText>
      {event.importId.startsWith("test:") ? <InfoBanner message={strings.WALLET_REVIEW_TEST} /> : null}
      <Card>
        <SpaceBetweenRow>
          <SectionTitle>{strings.WALLET_REVIEW_TITLE}</SectionTitle>
          <StatusPill $state={event.status}>{strings.WALLET_STATE[event.status]}</StatusPill>
        </SpaceBetweenRow>
        {parsed.kind === "payment" ? (
          <>
            <Field label={strings.WALLET_MERCHANT} value={parsed.merchant} />
            <Field label={strings.WALLET_AMOUNT} value={formatAgorot(parsed.amountAgorot)} />
          </>
        ) : (
          <InfoBanner message={`${strings.WALLET_REASONS[parsed.reason] ?? ""} ${pending ? strings.WALLET_UNREADABLE : ""}`.trim()} />
        )}
        <Field label={strings.WALLET_DATE} value={formatPaymentTime(event.occurredAt)} />
        {parsed.kind !== "payment" ? (
          <>
            <MutedText>{strings.WALLET_NOTIFICATION_TEXT}</MutedText>
            <BodyText testID="wallet-review-raw">{[event.title, event.text, event.bigText].filter(Boolean).join("\n")}</BodyText>
          </>
        ) : null}
      </Card>

      {pending ? (
        <Card>
          {parsed.kind === "payment" ? (
            <>
              <SectionTitle>{strings.WALLET_CATEGORY}</SectionTitle>
              <ChipGroup
                options={categories.map((c) => ({ value: c.id, label: c.name }))}
                selected={categoryId}
                onSelect={setChosen}
              />
              {!categoryId ? <MutedText>{strings.WALLET_CHOOSE_CATEGORY}</MutedText> : null}
              {event.error && !error ? <InfoBanner message={format(strings.WALLET_LAST_ERROR, { error: event.error })} /> : null}
              <Button
                label={strings.WALLET_APPROVE}
                loading={busy}
                disabled={!categoryId || busy}
                onPress={() => void approve()}
                testID="wallet-approve"
              />
            </>
          ) : null}
          <Button label={strings.WALLET_REJECT} variant="danger" compact disabled={busy} onPress={reject} testID="wallet-reject" />
          <ErrorBanner message={error} />
        </Card>
      ) : (
        // Already decided (e.g. opened from an old link): say so, and offer only the way out.
        <Card>
          <InfoBanner message={event.status === "imported" ? strings.WALLET_APPROVED : strings.WALLET_REJECTED} />
          <Button label={strings.WALLET_IMPORT_VIEW} variant="secondary" onPress={onDone} testID="wallet-review-to-list" />
        </Card>
      )}
    </ScrollScreen>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <SpaceBetweenRow>
      <MutedText>{label}</MutedText>
      <BodyText>{value}</BodyText>
    </SpaceBetweenRow>
  );
}
