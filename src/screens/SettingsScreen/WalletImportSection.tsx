import { router } from "expo-router";
import { useState } from "react";
import { Switch } from "react-native";

import { setWalletImportSettings } from "../../../modules/payment-capture-test";
import { messageFromUnknown } from "../../api/errorMessage";
import { Button } from "../../components/ui/Button";
import { ChipGroup } from "../../components/ui/ChipGroup/ChipGroup";
import { ErrorBanner, InfoBanner } from "../../components/ui/Feedback";
import { Card, MutedText, SectionTitle, SpaceBetweenRow } from "../../components/ui/Layout";
import { useScreenData } from "../../hooks/useScreenData";
import { useWalletImportState } from "../../paymentCapture/useWalletImportState";
import { useAppSelector } from "../../store";
import { selectActiveCategories, type Dataset } from "../../store/selectors";
import { format } from "../../strings/format";
import { strings } from "../../strings/he";
import { colors } from "../../theme";

const DATASETS: readonly Dataset[] = ["categories"];

/**
 * Development builds only (render it only when the capture module is linked): opt-in for
 * detecting real Google Wallet payments, the category suggested when reviewing one, and the way
 * to payments still awaiting approval. Nothing here creates expenses.
 */
export function WalletImportSection() {
  useScreenData(DATASETS);
  const { settings, events, listenerAccessGranted, refresh } = useWalletImportState();
  const categories = useAppSelector(selectActiveCategories);
  const householdId = useAppSelector((s) => s.auth.me?.membership?.household.id ?? null);
  const [error, setError] = useState<string | null>(null);
  if (!settings) return null;

  // A category chosen in another household is not offered here.
  const categoryId = settings.householdId === householdId ? settings.categoryId : null;
  const pending = events.filter((e) => e.status === "pending").length;

  const save = (enabled: boolean, nextCategoryId: string | null) => {
    setError(null);
    try {
      setWalletImportSettings(enabled, nextCategoryId, householdId);
    } catch (e) {
      setError(messageFromUnknown(e));
    } finally {
      refresh();
    }
  };

  return (
    <Card testID="wallet-import-section">
      <SpaceBetweenRow>
        <SectionTitle>{strings.WALLET_IMPORT}</SectionTitle>
        <Switch
          value={settings.enabled}
          onValueChange={(value) => save(value, categoryId)}
          trackColor={{ false: colors.track, true: colors.primary }}
          thumbColor={colors.surface}
          accessibilityLabel={strings.WALLET_IMPORT_ENABLE}
          testID="wallet-import-switch"
        />
      </SpaceBetweenRow>
      <MutedText>{strings.WALLET_IMPORT_HINT}</MutedText>
      {settings.enabled && settings.verifiedSourceCount === 0 ? <InfoBanner message={strings.WALLET_IMPORT_NO_SOURCE} /> : null}
      {settings.enabled && !listenerAccessGranted ? <InfoBanner message={strings.WALLET_IMPORT_NO_LISTENER} /> : null}
      {settings.enabled ? (
        <>
          <SectionTitle>{strings.WALLET_IMPORT_CATEGORY}</SectionTitle>
          <MutedText>{strings.WALLET_IMPORT_CATEGORY_HINT}</MutedText>
          <ChipGroup
            options={categories.map((c) => ({ value: c.id, label: c.name }))}
            selected={categoryId}
            onSelect={(id) => save(true, id)}
          />
        </>
      ) : null}
      <ErrorBanner message={error} />
      {settings.enabled || events.length > 0 ? (
        <Button
          label={pending > 0 ? format(strings.WALLET_IMPORT_VIEW_PENDING, { count: pending }) : strings.WALLET_IMPORT_VIEW}
          variant="link"
          onPress={() => router.push("/wallet-imports")}
          testID="wallet-import-open-list"
        />
      ) : null}
    </Card>
  );
}
