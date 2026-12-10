import { router } from "expo-router";
import { useCallback, useState } from "react";

import { errorMessage } from "../../api/errorMessage";
import { formatAgorot } from "../../budget/money";
import { periodToDate } from "../../budget/period";
import { BudgetSummary } from "../../components/BudgetSummary/BudgetSummary";
import { CategoryCard } from "../../components/CategoryCard/CategoryCard";
import Header from "../../components/Header/Header";
import { Button } from "../../components/ui/Button";
import {
  EmptyState,
  ErrorBanner,
  ErrorView,
  LoadingView,
} from "../../components/ui/Feedback";
import { ScrollScreen } from "../../components/ui/Layout";
import { useScreenData } from "../../hooks/useScreenData";
import { useSubCategoriesForTransactions } from "../../hooks/useSubCategoriesForTransactions";
import { useSelectedCategory } from "../../hooks/useSelectedCategory";
import { useAppDispatch, useAppSelector } from "../../store";
import {
  selectCanManage,
  selectDashboard,
  selectRecentTransactionsForPeriod,
  selectSnapshotCategoriesInDisplayOrder,
  type Dataset,
} from "../../store/selectors";
import { periodShifted } from "../../store/slices/periodSlice";
import { strings } from "../../strings/he";
import { colors } from "../../theme";
import {
  IncomeLabel,
  IncomeRow,
  IncomeValue,
  SectionTitle,
  SectionTitleContainer,
  ShowAllPress,
  ShowAllText,
} from "./MonthlySnapshotScreen.styles";
import { RecentTransactions } from "./RecentTransactions";
import { formatCurrency } from "@/functions/assets";

/** What this screen shows; loaded when missing, stale or past the freshness limit. */
const DATASETS: readonly Dataset[] = ["transactions", "budgets", "categories"];

/** Monthly dashboard: every number is derived from the month's real transactions and budgets. */
const MonthlySnapshotScreen = () => {
  const dispatch = useAppDispatch();
  const { period, load, refresh, refreshing } = useScreenData(DATASETS);
  const dashboard = useAppSelector(selectDashboard);
  const categories = useAppSelector(selectSnapshotCategoriesInDisplayOrder);
  const canManage = useAppSelector(selectCanManage);
  const recentTransactions = useAppSelector(selectRecentTransactionsForPeriod);
  const { retryFailed: retrySubCategories } = useSubCategoriesForTransactions(recentTransactions);
  const { snapshot } = dashboard;

  // An explicit refresh also retries subcategory names that failed to load; nothing else does.
  const refreshAll = useCallback(() => {
    refresh();
    retrySubCategories();
  }, [refresh, retrySubCategories]);

  const { categorySetState, selectedCategoryId, clearSelectedId } =
    useSelectedCategory();
  const [showOverBudgetOnly, setShowOverBudgetOnly] = useState(false);

  if (!load.loaded && load.status === "failed") {
    return <ErrorView message={errorMessage(load.error)} onRetry={refreshAll} />;
  }
  if (!load.loaded) return <LoadingView />;

  const selectedCategory = categories.find((c) => c.id === selectedCategoryId);

  const toggleCategories = () => {
    if (!showOverBudgetOnly && selectedCategory && !selectedCategory.isOver) {
      clearSelectedId();
    }
    setShowOverBudgetOnly((prev) => !prev);
  };

  const categoriesToDisplay = showOverBudgetOnly
    ? categories.filter((category) => category.isOver)
    : categories;

  const goToCategoryScreen = (categoryId: string) => {
    categorySetState(categoryId);

    router.push({
      pathname: "/category/[id]",
      params: { id: categoryId },
    });
  };

  return (
    <ScrollScreen
      withTopInset
      refreshing={refreshing}
      onRefresh={refreshAll}
      avoidKeyboard
      testID="monthly-snapshot"
    >
      <Header
        showLogo
        month={periodToDate(period)}
        onPrevious={() => dispatch(periodShifted(-1))}
        onNext={() => dispatch(periodShifted(1))}
      />

      {/* Stale data stays visible when a background refresh fails. */}
      <ErrorBanner
        message={load.status === "failed" ? errorMessage(load.error) : null}
        onRetry={refreshAll}
      />

      <BudgetSummary totals={snapshot.totals} />

      <IncomeRow>
        <IncomeLabel>{strings.INCOME}</IncomeLabel>
        <IncomeValue $color={colors.success}>
          {formatAgorot(dashboard.totalIncome)}
        </IncomeValue>
        <IncomeLabel>{strings.NET}</IncomeLabel>
        <IncomeValue
          $color={dashboard.net < 0 ? colors.danger : colors.success}
        >
          {formatCurrency(dashboard.net)}
        </IncomeValue>
      </IncomeRow>

      <Button
        label={strings.ADD_TRANSACTION}
        onPress={() => router.push("/transaction/new")}
        testID="add-transaction"
      />

      <RecentTransactions transactions={recentTransactions} />

      <SectionTitleContainer>
        <SectionTitle accessibilityRole="header">
          {strings.CATEGORIES}
        </SectionTitle>
      </SectionTitleContainer>

      {categories.length === 0 ? (
        <EmptyState
          title={strings.NO_CATEGORIES}
          hint={strings.NO_CATEGORIES_HINT}
        />
      ) : (
        <>
          <ShowAllPress onPress={toggleCategories} accessibilityRole="button">
            <ShowAllText>
              {showOverBudgetOnly
                ? strings.SHOW_ALL
                : strings.SHOW_OVER_BUDGET_ONLY}
            </ShowAllText>
          </ShowAllPress>
          {categoriesToDisplay.map((category) => (
            <CategoryCard
              key={category.id}
              category={category}
              onPress={() => goToCategoryScreen(category.id)}
              isSelected={selectedCategoryId === category.id}
            />
          ))}
        </>
      )}

      {canManage ? (
        <Button
          label={strings.EDIT_BUDGETS}
          variant="secondary"
          onPress={() => router.push("/budgets")}
        />
      ) : null}
    </ScrollScreen>
  );
};

export default MonthlySnapshotScreen;
