import { RecoveryNotice, SaveStatus, type RecoveryDraft } from './recovery-draft';
import { SourcePhotos, type PhotoSource } from './photos';
import { usePhotoOverlay } from './photo-context';
import { Alert, Button, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
import { createPortal } from 'react-dom';
import { notifications } from '@mantine/notifications';
import React, { createContext, useContext, useRef, useState } from 'react';
import { projectID } from './project-context';
import { ChangePreview } from './ui';
import { displayMoney } from './presentation';
export type Row = Record<string, any>;
let writes = 0;
export async function api<T = Row>(
  path: string,
  method = 'GET',
  body?: unknown,
  ai = false,
  extraHeaders: Record<string, string> = {},
  options: { readOnly?: boolean } = {},
): Promise<T> {
  method = method.toUpperCase();
  const readOnly =
    method === 'POST' &&
    (/^\/api\/finance-scenarios\/\d+\/preview$/.test(path) ||
      path === '/api/calendar-hours/preview');
  const form = body instanceof FormData;
  const headers: Record<string, string> = { 'X-PHB-Project': String(projectID), ...extraHeaders };
  if (body !== undefined && !form) headers['Content-Type'] = 'application/json';
  if (ai) headers['X-PHB-AI'] = '1';
  const mutation = !options.readOnly && !readOnly && !['GET', 'HEAD', 'OPTIONS'].includes(method);
  if (mutation) writes++;
  try {
    const r = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers,
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    });
    let data;
    try {
      data = await r.json();
    } catch {
      throw Error(
        r.status === 413
          ? 'Die Dateien sind zu groß. Bitte Dateigröße und Anzahl reduzieren.'
          : 'Der Server konnte die Anfrage nicht abschließen (HTTP ' +
              r.status +
              '). Bitte den aktuellen Stand prüfen.',
      );
    }
    if (!r.ok) throw Error(data.error || 'Anfrage fehlgeschlagen.');
    return data;
  } finally {
    if (mutation) writes--;
  }
}
export const hasWrites = () => writes > 0;
export const money = displayMoney;
export const error = (e: unknown) =>
  notifications.show({
    color: 'red',
    title: 'Aktion fehlgeschlagen',
    message: e instanceof Error ? e.message : String(e),
    autoClose: false,
  });
export const success = (message: string) => notifications.show({ color: 'teal', message });
type Question = {
  message: string;
  title?: string;
  initial?: string;
  cancel?: boolean;
  confirmLabel?: string;
};
const ConfirmVisibleContext = createContext(false);
const ModalLayerContext = createContext({ blocked: false, setExternal: (_value: boolean) => {} });
export const useModalLayer = () => useContext(ModalLayerContext);
export const useConfirmVisible = () => useContext(ConfirmVisibleContext);
const ConfirmContext = createContext<(q: Question | string) => Promise<string | boolean>>(() =>
  Promise.resolve(false),
);
export function DialogProvider({ children }: { children: React.ReactNode }) {
  const [external, setExternal] = useState(false);
  const [requestNotice, setRequestNotice] = useState(false);
  React.useEffect(() => {
    const opened = () => setRequestNotice(true),
      closed = () => setRequestNotice(false);
    document.addEventListener('phb-request-conflict', opened);
    document.addEventListener('phb-request-uncertain', opened);
    document.addEventListener('phb-request-notice-closed', closed);
    return () => {
      document.removeEventListener('phb-request-conflict', opened);
      document.removeEventListener('phb-request-uncertain', opened);
      document.removeEventListener('phb-request-notice-closed', closed);
    };
  }, []);
  const [question, setQuestion] = useState<Question | null>(null),
    [text, setText] = useState('');
  type PendingQuestion = { question: Question; resolve: (value: string | boolean) => void };
  const queue = useRef<PendingQuestion[]>([]),
    active = useRef<PendingQuestion | null>(null);
  const showNext = () => {
    if (active.current || !queue.current.length) return;
    active.current = queue.current.shift()!;
    setText(active.current.question.initial || '');
    setQuestion(active.current.question);
  };
  const ask = (q: Question | string) =>
    new Promise<string | boolean>((resolve) => {
      queue.current.push({ question: typeof q === 'string' ? { message: q } : q, resolve });
      showNext();
    });
  const finish = (value: string | boolean) => {
    const current = active.current;
    active.current = null;
    setQuestion(null);
    current?.resolve(value);
    showNext();
  };
  React.useEffect(
    () => () => {
      active.current?.resolve(false);
      queue.current.splice(0).forEach((q) => q.resolve(false));
    },
    [],
  );
  return (
    <ConfirmContext.Provider value={ask}>
      <ConfirmVisibleContext.Provider value={!!question}>
        <ModalLayerContext.Provider
          value={{ blocked: !!question || external || requestNotice, setExternal }}
        >
          {children}
          <Modal
            zIndex={500}
            opened={!!question}
            onClose={() => finish(false)}
            title={question?.title || 'Bitte bestätigen'}
            closeOnClickOutside={false}
            centered
          >
            <Stack>
              <Text size="sm">{question?.message}</Text>
              {question?.initial !== undefined && (
                <TextInput autoFocus value={text} onChange={(e) => setText(e.target.value)} />
              )}
              <Group justify="flex-end">
                {question?.cancel !== false && (
                  <Button variant="default" onClick={() => finish(false)}>
                    Abbrechen
                  </Button>
                )}
                <Button onClick={() => finish(question?.initial !== undefined ? text : true)}>
                  {question?.confirmLabel || (question?.cancel === false ? 'OK' : 'Bestätigen')}
                </Button>
              </Group>
            </Stack>
          </Modal>
        </ModalLayerContext.Provider>
      </ConfirmVisibleContext.Provider>
    </ConfirmContext.Provider>
  );
}
export const useConfirm = () => useContext(ConfirmContext);
export const EditorCoveredContext = createContext(false);
export function Editor({
  opened,
  title,
  dirty,
  busy,
  onClose,
  children,
  zIndex,
  suspended,
  changes,
  original,
  closeOnEscape = true,
  size = 'lg',
  className,
  headerActions,
  photoSource,
  snapshotRevision,
  recovery,
  saveError,
}: {
  opened: boolean;
  title: string;
  dirty?: boolean;
  busy?: boolean;
  onClose: () => void;
  children: React.ReactNode;
  zIndex?: number;
  suspended?: boolean;
  changes?: Record<string, unknown>;
  original?: Record<string, unknown>;
  closeOnEscape?: boolean;
  size?: string | number;
  className?: string;
  headerActions?: React.ReactNode;
  photoSource?: PhotoSource | null;
  snapshotRevision?: number;
  recovery?: RecoveryDraft;
  saveError?: unknown;
}) {
  const photoOverlay = usePhotoOverlay();
  const ask = useConfirm(),
    confirming = useModalLayer().blocked,
    covered = useContext(EditorCoveredContext) || photoOverlay || suspended;
  const hasActions = !!headerActions || !!photoSource;
  const fieldset = useRef<HTMLFieldSetElement | null>(null);
  const [header, setHeader] = useState<HTMLElement | null>(null);
  const bindFieldset = React.useCallback(
    (node: HTMLFieldSetElement | null) => {
      fieldset.current = node;
      setHeader(
        node && hasActions
          ? node.closest('[role=dialog]')?.querySelector<HTMLElement>('.mantine-Modal-header') ||
              null
          : null,
      );
    },
    [hasActions],
  );
  React.useEffect(() => {
    if (opened && !dirty)
      (window as any).PHBRequests?.snapshot(fieldset.current?.closest('[role=dialog]'), original);
  }, [opened, JSON.stringify(original), snapshotRevision, header]);
  return (
    <Modal
      classNames={{ content: className }}
      styles={hasActions ? { title: { flex: 1 }, close: { order: 2 } } : undefined}
      trapFocus={!confirming && !covered}
      zIndex={zIndex}
      opened={opened}
      onClose={async () => {
        if (!busy && (!dirty || (await ask('Ungespeicherte Änderungen verwerfen?')))) {
          recovery?.clear();
          onClose();
        }
      }}
      title={title}
      closeOnClickOutside={false}
      closeOnEscape={closeOnEscape && !busy && !confirming && !covered}
      withCloseButton
      closeButtonProps={{ 'aria-label': 'Schließen', disabled: busy || covered }}
      size={size}
      centered
    >
      {header &&
        hasActions &&
        createPortal(
          <Group gap={6} style={{ order: 1, marginLeft: 'auto', marginRight: 8 }}>
            {photoSource && opened && <SourcePhotos {...photoSource} />}
            {headerActions}
          </Group>,
          header,
        )}
      {recovery && <RecoveryNotice draft={recovery} />}
      {dirty !== undefined && (
        <SaveStatus busy={busy} dirty={dirty} failure={saveError} localAt={recovery?.localAt} />
      )}
      {dirty && changes && original && <ChangePreview original={original} changes={changes} />}
      <fieldset
        ref={bindFieldset}
        disabled={busy || !!recovery?.pending}
        style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
      >
        {children}
      </fieldset>
    </Modal>
  );
}
export function ErrorBox({ value }: { value: unknown }) {
  return value ? (
    <Alert color="red">{value instanceof Error ? value.message : String(value)}</Alert>
  ) : null;
}
