import { NumberInput, type NumberInputProps } from '@mantine/core';

/** Two-decimal amount (euro or percent) with German grouping, e.g. 1.234,56. Limits stay explicit. */
export function AmountInput(props: NumberInputProps) {
  return <NumberInput decimalScale={2} thousandSeparator="." {...props} />;
}
