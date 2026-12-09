import { File } from "expo-file-system";
import { useMemo, useState } from "react";
import { Alert, Pressable } from "react-native";
import { styled } from "styled-components/native";

import { messageFromUnknown } from "../../api/errorMessage";
import { formatAgorot } from "../../budget/money";
import { DateField } from "../../components/DateField/DateField";
import { Button } from "../../components/ui/Button";
import { ChipGroup } from "../../components/ui/ChipGroup/ChipGroup";
import { ErrorBanner, InfoBanner, LoadingView } from "../../components/ui/Feedback";
import { BodyText, Card, MutedText, ScrollScreen, SectionTitle, SpaceBetweenRow } from "../../components/ui/Layout";
import { useScreenData } from "../../hooks/useScreenData";
import { CalStatementError, parseCalStatement, type CalRow, type CalStatement } from "../../statementImport/calStatement";
import { importStatementRows, isImportable } from "../../statementImport/statementImport";
import { matchRow, type PossibleMatch, type RowMatch } from "../../statementImport/statementMatching";
import { readFirstSheet } from "../../statementImport/xlsxSheet";
import { useAppDispatch, useAppSelector } from "../../store";
import { selectActiveCategories, type Dataset } from "../../store/selectors";
import { format } from "../../strings/format";
import { strings } from "../../strings/he";
import { colors, fontSize, spacing } from "../../theme";
import { useStatementMatches } from "./useStatementMatches";

const DATASETS: readonly Dataset[] = ["categories"];
/**
 * Excel workbooks the reader understands (Office Open XML). Cal's export is .xlsx; a copy saved
 * from Google Sheets or Drive may be .xlsm ("macro-enabled") with the same sheet inside. The
 * type only decides what the picker offers: the content is still checked as a Cal statement, and
 * macros, if any, are never run (only the sheet's cell values are read). The old binary .xls
 * format is a different file format and is not offered.
 */
const XLSX_TYPES = [
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel.sheet.macroEnabled.12",
  "application/vnd.ms-excel.sheet.macroenabled.12",
  "application/octet-stream",
];

const display = (dateOnly: string) => dateOnly.split("-").reverse().join("/");

/**
 * Bidi helpers. Android picks a paragraph's direction from its first strong letter, so a line
 * starting with "TEST" or a digit would be laid out left-to-right and its Hebrew and punctuation
 * shuffled. `rtl` starts the line with a right-to-left mark; `isolate` keeps an inserted value
 * (a merchant, a date, an amount) from reordering the Hebrew around it.
 */
const rtl = (text: string) => `\u200F${text}`;
const isolate = (value: string) => `\u2068${value}\u2069`;

/** Reads a picked file; the file stays where it is and nothing from it is stored. */
export async function readStatement(bytes: Uint8Array): Promise<CalStatement> {
  return parseCalStatement(readFirstSheet(bytes).rows);
}

function errorText(error: unknown): string {
  if (error instanceof CalStatementError) return strings.STATEMENT_ERRORS[error.code]!;
  return strings.STATEMENT_ERRORS.unreadable!;
}

/**
 * Imports past card transactions from a Cal statement export: pick the file, preview its rows,
 * narrow them by transaction date, choose rows and categories, and confirm. Only confirmed rows
 * become expenses, each with an import id, so importing the same rows again creates nothing.
 */
export default function StatementImportScreen({ pick = pickStatementFile }: { pick?: () => Promise<Uint8Array | null> }) {
  const [statement, setStatement] = useState<CalStatement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);

  const choose = async () => {
    setError(null);
    setReading(true);
    try {
      const bytes = await pick();
      if (bytes) setStatement(await readStatement(bytes));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setReading(false);
    }
  };

  return (
    <ScrollScreen testID="statement-import">
      {statement ? null : <MutedText>{strings.STATEMENT_INTRO}</MutedText>}
      <ErrorBanner message={error} />
      <Button
        label={statement ? strings.STATEMENT_PICK_OTHER : strings.STATEMENT_PICK}
        variant={statement ? "secondary" : "primary"}
        loading={reading}
        onPress={() => void choose()}
        testID="statement-pick"
      />
      {statement ? <StatementPreview key={statement.rows.map((r) => r.importId).join()} statement={statement} /> : null}
    </ScrollScreen>
  );
}

async function pickStatementFile(): Promise<Uint8Array | null> {
  const picked = await File.pickFileAsync({ mimeTypes: XLSX_TYPES });
  if (picked.canceled) return null;
  return picked.result.bytes();
}

// Stacked, so long Hebrew labels never run off a narrow screen.
const Actions = styled.View`
  align-items: stretch;
  gap: ${spacing.sm}px;
`;

const DateRow = styled.View`
  flex-direction: row;
  gap: ${spacing.md}px;
`;

const DateCell = styled.View`
  flex: 1;
`;

// Checkbox, merchant and amount: the merchant takes the remaining width and wraps.
const RowLine = styled.View`
  flex-direction: row;
  align-items: flex-start;
  gap: ${spacing.sm}px;
`;

const CheckMark = styled.Text`
  width: 24px;
  font-size: ${fontSize.body}px;
  color: ${colors.primary};
`;

const Merchant = styled(BodyText)`
  flex: 1;
  flex-shrink: 1;
`;

const Amount = styled(BodyText)`
  flex-shrink: 0;
`;

const RowBox = styled.View<{ $selected: boolean }>`
  gap: ${spacing.xs}px;
  padding: ${spacing.sm}px;
  border-radius: 8px;
  border-width: 1px;
  border-color: ${({ $selected }) => ($selected ? colors.primary : colors.border)};
`;

function StatementPreview({ statement }: { statement: CalStatement }) {
  useScreenData(DATASETS);
  const dispatch = useAppDispatch();
  const categories = useAppSelector(selectActiveCategories);
  const { expenses, pending, error: matchError, reload } = useStatementMatches(statement);

  const dates = statement.rows.map((r) => r.transactionDate).sort();
  const [from, setFrom] = useState(dates[0]!);
  const [to, setTo] = useState(dates[dates.length - 1]!);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [defaultCategory, setDefaultCategory] = useState<string | null>(null);
  const [rowCategory, setRowCategory] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const matches = useMemo(() => {
    const map = new Map<string, RowMatch>();
    if (expenses) for (const row of statement.rows) map.set(row.importId, matchRow(row, expenses, pending));
    return map;
  }, [expenses, pending, statement]);

  const visible = statement.rows.filter((r) => r.transactionDate >= from && r.transactionDate <= to);
  const selectable = (row: CalRow) => expenses !== null && isImportable(row) && !matches.get(row.importId)?.imported;
  const chosen = visible.filter((r) => selected.has(r.importId) && selectable(r));
  const categoryOf = (row: CalRow) => {
    const id = rowCategory[row.importId] ?? defaultCategory;
    return id && categories.some((c) => c.id === id) ? id : null;
  };
  const total = chosen.reduce((sum, r) => sum + r.amountAgorot, 0);
  const missingCategory = chosen.some((r) => !categoryOf(r));
  const flagged = chosen.filter((r) => (matches.get(r.importId)?.possible.length ?? 0) > 0).length;

  const charged = statement.rows.filter((r) => r.billingDate !== null);
  const processing = statement.rows.filter((r) => r.billingDate === null);

  const toggle = (row: CalRow) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(row.importId)) next.delete(row.importId);
      else next.add(row.importId);
      return next;
    });

  const selectUnflagged = () =>
    setSelected(new Set(visible.filter((r) => selectable(r) && matches.get(r.importId)?.possible.length === 0).map((r) => r.importId)));

  const runImport = async () => {
    setBusy(true);
    setDone(null);
    setFailed(null);
    try {
      const outcomes = await importStatementRows(
        dispatch,
        chosen.map((row) => ({ row, categoryId: categoryOf(row)! })),
      );
      const ok = outcomes.filter((o) => o.ok);
      const bad = outcomes.filter((o) => !o.ok);
      setSelected((current) => new Set([...current].filter((id) => !ok.some((o) => o.importId === id))));
      if (ok.length > 0) setDone(format(strings.STATEMENT_DONE, { count: ok.length }));
      if (bad.length > 0) setFailed(format(strings.STATEMENT_FAILED, { count: bad.length, error: bad[0]!.ok ? "" : bad[0]!.error }));
    } catch (e) {
      setFailed(messageFromUnknown(e));
    } finally {
      await reload();
      setBusy(false);
    }
  };

  const confirm = () => {
    if (busy || chosen.length === 0 || missingCategory) return;
    Alert.alert(
      format(strings.STATEMENT_CONFIRM_TITLE, { count: chosen.length, total: formatAgorot(total) }),
      flagged > 0 ? format(strings.STATEMENT_CONFIRM_FLAGGED, { count: flagged }) : undefined,
      [
        { text: strings.CANCEL, style: "cancel" },
        { text: strings.STATEMENT_CONFIRM_ACTION, onPress: () => void runImport() },
      ],
    );
  };

  return (
    <>
      <Card testID="statement-summary">
        <SectionTitle>{rtl(format(strings.STATEMENT_CARD, { last4: isolate(statement.cardLast4) }))}</SectionTitle>
        <BodyText>
          {rtl(
            format(strings.STATEMENT_CHARGED, {
              date: isolate(display(statement.billingDate)),
              count: charged.length,
              total: isolate(formatAgorot(statement.chargedTotalAgorot)),
            }),
          )}
        </BodyText>
        {processing.length > 0 ? (
          <BodyText>
            {rtl(
              format(strings.STATEMENT_PROCESSING, {
                count: processing.length,
                total: isolate(formatAgorot(statement.processingTotalAgorot)),
              }),
            )}
          </BodyText>
        ) : null}
        <MutedText>{strings.STATEMENT_TOTALS_NOTE}</MutedText>
      </Card>

      <Card>
        <DateRow>
          <DateCell>
            <DateField label={strings.STATEMENT_FROM} value={from} onChange={setFrom} />
          </DateCell>
          <DateCell>
            <DateField label={strings.STATEMENT_TO} value={to} onChange={setTo} />
          </DateCell>
        </DateRow>
        <MutedText>{strings.STATEMENT_FILTER_NOTE}</MutedText>
      </Card>

      <Card>
        <SectionTitle>{strings.STATEMENT_DEFAULT_CATEGORY}</SectionTitle>
        <ChipGroup
          options={categories.map((c) => ({ value: c.id, label: c.name }))}
          selected={defaultCategory}
          onSelect={setDefaultCategory}
        />
      </Card>

      <Card>
        <SectionTitle>{format(strings.STATEMENT_ROWS, { count: visible.length })}</SectionTitle>
        {matchError ? <ErrorBanner message={`${strings.STATEMENT_MATCHES_ERROR} (${matchError})`} onRetry={() => void reload()} /> : null}
        {expenses === null && !matchError ? <LoadingView /> : null}
        <Actions>
          <Button label={strings.STATEMENT_SELECT_CLEAR} variant="secondary" compact onPress={selectUnflagged} testID="statement-select-unflagged" />
          <Button label={strings.STATEMENT_CLEAR} variant="secondary" compact onPress={() => setSelected(new Set())} testID="statement-clear" />
        </Actions>
        {visible.length === 0 ? <MutedText>{strings.STATEMENT_NO_ROWS}</MutedText> : null}
        {visible.map((row) => (
          <StatementRow
            key={row.importId}
            row={row}
            match={matches.get(row.importId)}
            selectable={selectable(row)}
            selected={selected.has(row.importId) && selectable(row)}
            categoryName={categories.find((c) => c.id === categoryOf(row))?.name ?? null}
            categoryOptions={categories.map((c) => ({ value: c.id, label: c.name }))}
            onToggle={() => toggle(row)}
            onCategory={(id) => setRowCategory((current) => ({ ...current, [row.importId]: id }))}
          />
        ))}
      </Card>

      <Card>
        <BodyText testID="statement-selected">
          {rtl(format(strings.STATEMENT_SELECTED, { count: chosen.length, total: isolate(formatAgorot(total)) }))}
        </BodyText>
        {missingCategory ? <MutedText>{strings.STATEMENT_NEEDS_CATEGORY}</MutedText> : null}
        <InfoBanner message={done} />
        <ErrorBanner message={failed} />
        <Button
          label={format(strings.STATEMENT_IMPORT_BUTTON, { count: chosen.length })}
          loading={busy}
          disabled={busy || chosen.length === 0 || missingCategory}
          onPress={confirm}
          testID="statement-import-confirm"
        />
      </Card>
    </>
  );
}

interface StatementRowProps {
  row: CalRow;
  match: RowMatch | undefined;
  selectable: boolean;
  selected: boolean;
  categoryName: string | null;
  categoryOptions: { value: string; label: string }[];
  onToggle: () => void;
  onCategory: (categoryId: string) => void;
}

function StatementRow({ row, match, selectable, selected, categoryName, categoryOptions, onToggle, onCategory }: StatementRowProps) {
  const [editing, setEditing] = useState(false);
  const notes: string[] = [];
  if (match?.imported) notes.push(strings.STATEMENT_ALREADY);
  else if (row.status === "unsupported") notes.push(format(strings.STATEMENT_UNSUPPORTED[row.reason!]!, { type: isolate(row.type) }));
  for (const possible of match?.possible ?? []) notes.push(matchText(possible));

  return (
    <RowBox $selected={selected} testID={`statement-row-${row.row}`}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: selected, disabled: !selectable }}
        disabled={!selectable}
        onPress={onToggle}
      >
        <RowLine>
          <CheckMark>{selectable ? (selected ? "☑" : "☐") : ""}</CheckMark>
          <Merchant>{rtl(row.merchant)}</Merchant>
          <Amount>{rtl(formatAgorot(row.amountAgorot))}</Amount>
        </RowLine>
        <MutedText>{rtl(format(strings.STATEMENT_TX_DATE, { date: isolate(display(row.transactionDate)) }))}</MutedText>
        <MutedText>
          {rtl(
            row.billingDate
              ? format(strings.STATEMENT_BILL_DATE, { date: isolate(display(row.billingDate)) })
              : strings.STATEMENT_BILL_PENDING,
          )}
        </MutedText>
      </Pressable>
      {notes.map((note) => (
        <MutedText key={note} testID="statement-row-note">
          {rtl(note)}
        </MutedText>
      ))}
      {selected ? (
        <>
          <SpaceBetweenRow>
            <MutedText style={{ flexShrink: 1 }}>
              {rtl(categoryName ? format(strings.STATEMENT_ROW_CATEGORY, { name: isolate(categoryName) }) : strings.STATEMENT_ROW_NO_CATEGORY)}
            </MutedText>
            <Button label={strings.STATEMENT_CHANGE_CATEGORY} variant="link" compact onPress={() => setEditing((v) => !v)} />
          </SpaceBetweenRow>
          {editing ? (
            <ChipGroup
              options={categoryOptions}
              selected={null}
              onSelect={(id) => {
                onCategory(id);
                setEditing(false);
              }}
            />
          ) : null}
        </>
      ) : null}
    </RowBox>
  );
}

function matchText(possible: PossibleMatch): string {
  switch (possible.kind) {
    case "expense":
      return format(possible.fromNotification ? strings.STATEMENT_MATCH_NOTIFICATION : strings.STATEMENT_MATCH_EXPENSE, {
        description: isolate(possible.transaction.description ?? ""),
        date: isolate(display(possible.transaction.transactionDate)),
      });
    case "pendingNotification":
      return format(strings.STATEMENT_MATCH_PENDING, {
        description: isolate(possible.payment.merchant),
        date: isolate(display(possible.payment.date)),
      });
    case "sameInFile":
      return format(strings.STATEMENT_MATCH_SAME_FILE, { count: possible.count });
  }
}
