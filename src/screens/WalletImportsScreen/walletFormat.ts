import { styled } from "styled-components/native";

import type { WalletEventStatus } from "../../../modules/payment-capture-test";
import { colors, fontSize, radius, spacing } from "../../theme";

const pad = (value: number) => String(value).padStart(2, "0");

/** e.g. "08/12/2026 14:05", in the device's time zone. */
export function formatPaymentTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const StatusPill = styled.Text<{ $state: WalletEventStatus }>`
  font-size: ${fontSize.caption}px;
  font-weight: 700;
  color: ${({ $state }) => ($state === "imported" ? colors.success : $state === "rejected" ? colors.danger : colors.text)};
  background-color: ${({ $state }) =>
    $state === "imported" ? colors.selected : $state === "rejected" ? colors.dangerSurface : colors.border};
  border-radius: ${radius.pill}px;
  padding-vertical: ${spacing.xs / 2}px;
  padding-horizontal: ${spacing.sm}px;
  overflow: hidden;
`;
