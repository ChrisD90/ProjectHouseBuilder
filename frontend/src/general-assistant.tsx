import { useEffect, useRef, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Button,
  Group,
  Loader,
  Select,
  Text,
  Textarea,
  Tooltip,
} from '@mantine/core';
import { IconPlus, IconSend, IconX } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ErrorBox, useConfirm } from './core';
import { projectID } from './project-context';
import './general-assistant.css';

type Message = { role: 'user' | 'assistant'; content: string };
export function GeneralAssistant({
  connected,
  model,
  modelLabel,
  theme,
}: {
  connected: boolean;
  model: string;
  modelLabel: string;
  theme: string;
}) {
  const [opened, setOpened] = useState(false),
    [messages, setMessages] = useState<Message[]>([]),
    [draft, setDraft] = useState(''),
    [context, setContext] = useState('none'),
    [extra, setExtra] = useState(''),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState<unknown>(null);
  const cache = useQueryClient();
  const lock = useRef(false),
    end = useRef<HTMLDivElement>(null),
    ask = useConfirm();
  const contexts = useQuery({
    queryKey: ['assistant-contexts', projectID],
    queryFn: () => api('/api/ai/assistant/contexts'),
    enabled: connected && opened,
    staleTime: 30000,
  });
  useEffect(() => {
    if (opened) end.current?.scrollIntoView({ block: 'nearest' });
  }, [opened, messages, busy]);
  async function send() {
    if (lock.current || !draft.trim() || !connected || !model || messages.length >= 40) return;
    lock.current = true;
    setBusy(true);
    setFailure(null);
    const question = draft.trim();
    try {
      const next: Message[] = [...messages, { role: 'user', content: question }];
      const result = await api(
        '/api/ai/assistant/chat',
        'POST',
        {
          messages: next,
          context,
          context_text: extra,
          model,
          plan_only: true,
        },
        true,
        {},
        { readOnly: true },
      );
      setMessages([...next, { role: 'assistant', content: result.answer }]);
      setDraft('');
      void cache.invalidateQueries({ queryKey: ['ai'] });
    } catch (error) {
      setFailure(error);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (!connected) return null;
  return (
    <div className="general-assistant">
      {opened && (
        <section
          className="general-assistant-panel"
          role="dialog"
          aria-modal="false"
          aria-label="ChatGPT-Assistent"
        >
          <header className="general-assistant-header">
            <div>
              <Text fw={600} size="sm">
                ChatGPT-Assistent
              </Text>
              <Text size="xs" c="dimmed">
                {modelLabel || model}
              </Text>
            </div>
            <Group gap={4}>
              <Tooltip label="Neuer Chat">
                <ActionIcon
                  variant="subtle"
                  aria-label="Neuer Chat"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      (messages.length || draft || extra) &&
                      !(await ask('Den aktuellen Chat verwerfen und neu beginnen?'))
                    )
                      return;
                    setMessages([]);
                    setDraft('');
                    setContext('none');
                    setExtra('');
                    setFailure(null);
                  }}
                >
                  <IconPlus size={18} />
                </ActionIcon>
              </Tooltip>
              <ActionIcon
                variant="subtle"
                aria-label="Chat schließen"
                onClick={() => setOpened(false)}
              >
                <IconX size={18} />
              </ActionIcon>
            </Group>
          </header>
          <div className="general-assistant-context">
            <Select
              label="Kontext"
              size="xs"
              searchable
              allowDeselect={false}
              value={context}
              onChange={(value) => setContext(value || 'none')}
              disabled={busy || messages.length > 0}
              data={[
                { value: 'none', label: 'Allgemeine Fragen · ohne Projektdaten' },
                ...(contexts.data?.contexts || []),
              ]}
              comboboxProps={{ zIndex: 195 }}
              nothingFoundMessage="Kein Eintrag gefunden"
            />
            <ErrorBox value={contexts.error} />
            <Textarea
              label="Eigene Angaben (optional)"
              size="xs"
              minRows={2}
              maxRows={3}
              autosize
              maxLength={8000}
              value={extra}
              disabled={busy || messages.length > 0}
              onChange={(event) => setExtra(event.currentTarget.value)}
              placeholder="Zum Beispiel Raumgröße, Vorhaben oder vorhandene Materialien"
            />
            <Text size="xs" c="dimmed">
              Nur der gewählte Kontext, eigene Angaben und dieser Chat werden gesendet. Keine
              Änderungen an Projektdaten.
            </Text>
          </div>
          <div
            className="general-assistant-messages"
            role="log"
            aria-label="Chatverlauf"
            aria-live="polite"
            aria-busy={busy}
          >
            {!messages.length && !busy && (
              <Text size="sm" c="dimmed">
                Frag zum Beispiel: Welche Werkzeuge brauche ich zum Fliesenlegen?
              </Text>
            )}
            {messages.map((message, index) => (
              <div key={index} className={'general-assistant-message ' + message.role}>
                <Text size="xs" fw={600}>
                  {message.role === 'user' ? 'Du' : 'ChatGPT'}
                </Text>
                <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {message.content}
                </Text>
              </div>
            ))}
            {busy && (
              <>
                <div className="general-assistant-message user">
                  <Text size="xs" fw={600}>
                    Du
                  </Text>
                  <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                    {draft}
                  </Text>
                </div>
                <Group gap="xs">
                  <Loader size="xs" />
                  <Text size="xs">ChatGPT antwortet …</Text>
                </Group>
              </>
            )}
            <ErrorBox value={failure} />
            <div ref={end} />
          </div>
          <form
            className="general-assistant-compose"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            {messages.length >= 40 && (
              <Alert color="yellow" p="xs">
                Bitte beginne einen neuen Chat.
              </Alert>
            )}
            <Textarea
              aria-label="Deine Frage"
              placeholder="Deine Frage …"
              autosize
              minRows={2}
              maxRows={5}
              maxLength={10000}
              value={draft}
              disabled={busy}
              onChange={(event) => setDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void send();
                }
              }}
            />
            <Group justify="space-between">
              <Text size="xs" c="dimmed">
                Enter sendet · Shift+Enter neue Zeile
              </Text>
              <Button
                size="xs"
                type="submit"
                leftSection={<IconSend size={14} />}
                loading={busy}
                disabled={!draft.trim() || !model || messages.length >= 40}
              >
                Senden
              </Button>
            </Group>
          </form>
        </section>
      )}
      <Tooltip label={opened ? 'Chat schließen' : 'ChatGPT fragen'} position="left">
        <ActionIcon
          className="general-assistant-toggle"
          size={48}
          radius="xl"
          variant="default"
          aria-label="ChatGPT fragen"
          aria-expanded={opened}
          onClick={() => setOpened(!opened)}
        >
          <img
            src={'/static/branding/logo-active-' + theme + '.svg'}
            alt=""
            width={28}
            height={28}
          />
        </ActionIcon>
      </Tooltip>
    </div>
  );
}
