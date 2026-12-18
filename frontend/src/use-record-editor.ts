import { useForm, type FormValidateInput, type UseFormReturnType } from '@mantine/form';
import { useState } from 'react';
import { useDirtyGuard } from './dirty-guard';

/** Loads values into a form as its clean starting state (no unsaved changes). */
export function loadForm<Values>(form: UseFormReturnType<Values>, values: Values) {
  form.setValues(values);
  form.setInitialValues(values);
  form.resetDirty(values);
}

/**
 * Form state for one "edit record in a dialog" flow.
 *
 * `open(record)` fills the form from the record (or `empty` for a new one) and marks that
 * state as clean, so only real changes count as unsaved. Unsaved changes block navigation
 * while the dialog is open. Spread `editorProps` onto `<Editor>`.
 */
export function useRecordEditor<Values extends Record<string, unknown>, Source = Values>(options: {
  empty: Values;
  validate?: FormValidateInput<Values>;
  /** Maps a stored record to form values. Defaults to using the record's matching fields. */
  toValues?: (record: Source) => Partial<Values>;
}) {
  const { empty, validate, toValues } = options;
  const form = useForm<Values>({ initialValues: empty, validate });
  const [state, setState] = useState<{ opened: boolean; record: Source | null }>({
    opened: false,
    record: null,
  });
  const dirty = state.opened && form.isDirty();
  useDirtyGuard(dirty);
  function open(record: Source | null = null) {
    const values = {
      ...empty,
      ...(record ? (toValues ? toValues(record) : (record as unknown as Partial<Values>)) : {}),
    } as Values;
    loadForm(form, values);
    setState({ opened: true, record });
  }
  function close() {
    setState((current) => ({ ...current, opened: false }));
  }
  return {
    form,
    opened: state.opened,
    record: state.record,
    dirty,
    open,
    close,
    editorProps: {
      opened: state.opened,
      dirty: form.isDirty(),
      changes: form.values as Record<string, unknown>,
      original: form.getInitialValues() as Record<string, unknown>,
    },
  };
}
