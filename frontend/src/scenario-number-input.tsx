import { useEffect, useRef, useState } from 'react';
import { NumberInput, type NumberInputProps } from '@mantine/core';
import { useDisplaySettings } from './presentation';

// Keep an unfinished decimal entry intact while derived values recalculate elsewhere.
export function ScenarioNumberInput(props: NumberInputProps) {
  const { language } = useDisplaySettings();
  const parts = new Intl.NumberFormat(language).formatToParts(1234.5);
  const decimal = parts.find((part) => part.type === 'decimal')?.value || ',';
  const group = parts.find((part) => part.type === 'group')?.value || '.';
  const editing = useRef(false);
  const [entry, setEntry] = useState<string | number>(props.value ?? '');
  useEffect(() => {
    if (!editing.current) setEntry(props.value ?? '');
  }, [props.value]);
  return (
    <NumberInput
      {...props}
      decimalSeparator={decimal}
      thousandSeparator={group}
      allowedDecimalSeparators={[decimal]}
      decimalScale={2}
      hideControls
      withKeyboardEvents={false}
      value={entry}
      onFocus={(event) => {
        editing.current = true;
        props.onFocus?.(event);
      }}
      onBlur={(event) => {
        editing.current = false;
        setEntry(props.value ?? '');
        props.onBlur?.(event);
      }}
      onChange={(value) => {
        setEntry(value);
        props.onChange?.(value);
      }}
    />
  );
}
