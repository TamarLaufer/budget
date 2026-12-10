import { Stack } from "expo-router";

import StatementImportScreen from "../screens/StatementImportScreen/StatementImportScreen";
import { strings } from "../strings/he";

export default function StatementImportRoute() {
  return (
    <>
      <Stack.Screen options={{ title: strings.STATEMENT_IMPORT }} />
      <StatementImportScreen />
    </>
  );
}
