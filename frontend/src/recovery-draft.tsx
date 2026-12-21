import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Group, Text } from '@mantine/core';
import { projectID } from './project-context';
import { recoveryStore } from './runtime/recovery-store';

type Values = Record<string, any>;
const store = () => recoveryStore;
export function useRecoveryDraft(
  key: string,
  values: Values,
  enabled: boolean,
  dirty: boolean,
  onRestore: (values: Values) => void,
) {
  const [pending, setPending] = useState<any>(null),
    [localAt, setLocalAt] = useState<number | null>(null),
    [failure, setFailure] = useState<unknown>(null);
  const state = useRef<any>(null),
    latest = useRef({ key, values, enabled, dirty, onRestore });
  latest.current = { key, values, enabled, dirty, onRestore };
  if (state.current?.key === key && enabled) {
    state.current.values = values;
    state.current.dirty = dirty;
    if (JSON.stringify(values) !== state.current.clearedSignature) state.current.cleared = false;
  }
  function flush() {
    const item = state.current;
    if (!item || !item.dirty || item.cleared) return;
    try {
      item.own = store().save(projectID, item.key, item.values, item.baseline);
      setLocalAt(item.own.at);
      setFailure(null);
    } catch (error) {
      setFailure(error);
    }
  }
  useEffect(() => {
    if (!enabled) return;
    state.current = {
      key,
      baseline: JSON.parse(JSON.stringify(values)),
      values,
      dirty,
      own: null,
      cleared: false,
    };
    setLocalAt(null);
    setFailure(null);
    try {
      const saved = store().read(projectID, key);
      setPending(saved && JSON.stringify(saved.values) !== JSON.stringify(values) ? saved : null);
    } catch (error) {
      setFailure(error);
    }
    return () => {
      flush();
      state.current = null;
    };
  }, [key, enabled]);
  const signature = JSON.stringify(values);
  useEffect(() => {
    if (!enabled || !dirty) return;
    const timer = setTimeout(flush, 650);
    return () => clearTimeout(timer);
  }, [signature, enabled, dirty]);
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);
  function clear() {
    const item = state.current;
    if (!item) return;
    item.cleared = true;
    item.baseline = JSON.parse(JSON.stringify(item.values));
    item.clearedSignature = JSON.stringify(item.values);
    try {
      store().remove(item.own?.slot);
    } catch (error) {
      setFailure(error);
    }
    item.own = null;
    setLocalAt(null);
  }
  useEffect(() => {
    if (enabled && !dirty) clear();
  }, [enabled, dirty, signature]);
  const conflicts = pending ? (store().merge(pending, values).conflicts as string[]) : [];
  return {
    pending,
    localAt,
    failure,
    conflicts,
    clear,
    restore() {
      if (!pending || !state.current) return;
      const merged = store().merge(pending, latest.current.values).values;
      try {
        state.current.own = store().save(projectID, key, merged, state.current.baseline);
        store().remove(pending.slot);
        setLocalAt(state.current.own.at);
      } catch (error) {
        setFailure(error);
      }
      setPending(null);
      latest.current.onRestore(merged);
    },
    discard() {
      try {
        store().remove(pending?.slot);
        setPending(null);
      } catch (error) {
        setFailure(error);
      }
    },
  };
}
export type RecoveryDraft = ReturnType<typeof useRecoveryDraft>;
export function RecoveryNotice({ draft }: { draft: RecoveryDraft }) {
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => setConfirmed(false), [draft.pending?.slot]);
  return (
    <>
      {draft.pending && (
        <Alert color="yellow" title="Lokaler Entwurf gefunden" mb="sm">
          <Text size="sm">
            Ungesicherte Eingaben vom {new Date(draft.pending.at).toLocaleString()}. Es wird nichts
            automatisch gebucht.
          </Text>
          {!!draft.conflicts.length && (
            <Checkbox
              mt="xs"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.currentTarget.checked)}
              label={
                'Zwischenzeitlich geänderte Felder bewusst überschreiben: ' +
                draft.conflicts.join(', ')
              }
            />
          )}
          <Group mt="xs">
            <Button
              size="xs"
              disabled={!!draft.conflicts.length && !confirmed}
              onClick={draft.restore}
            >
              Entwurf übernehmen
            </Button>
            <Button size="xs" variant="default" onClick={draft.discard}>
              Entwurf verwerfen
            </Button>
          </Group>
        </Alert>
      )}
      {!!draft.failure && (
        <Alert color="red" mb="sm">
          Lokale Sicherung nicht verfügbar:{' '}
          {draft.failure instanceof Error ? draft.failure.message : String(draft.failure)}. Bitte
          regulär speichern.
        </Alert>
      )}
    </>
  );
}
export function SaveStatus({
  busy = false,
  dirty = false,
  failure,
  localAt,
}: {
  busy?: boolean;
  dirty?: boolean;
  failure?: unknown;
  localAt?: number | null;
}) {
  const [saved, setSaved] = useState(false),
    previous = useRef(dirty);
  useEffect(() => {
    if (!busy) {
      if (previous.current && !dirty) setSaved(true);
      previous.current = dirty;
    } else if (dirty) previous.current = true;
  }, [dirty, busy]);
  return (
    <Text size="xs" c={failure ? 'red' : dirty ? 'yellow' : 'dimmed'} role="status" mb="xs">
      {busy
        ? 'Wird gespeichert …'
        : failure
          ? 'Nicht gespeichert · Eingaben bleiben erhalten'
          : dirty
            ? 'Ungespeichert'
            : saved
              ? 'Gespeichert'
              : 'Keine offenen Änderungen'}
      {!busy && dirty && localAt
        ? ' · lokal gesichert um ' + new Date(localAt).toLocaleTimeString()
        : ''}
    </Text>
  );
}
