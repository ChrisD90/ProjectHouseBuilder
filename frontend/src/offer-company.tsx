import { Button, Group, Modal, Select, Stack, Text, TextInput } from '@mantine/core';
import { useEffect, useState } from 'react';
import { api } from './core';
import { useAsyncAction } from './use-async-action';

export type Contractor = { id: number; name: string; trade?: string | null };
const NEW_COMPANY = '__new__';

/** Company choice of an offer; the last option asks to create a missing company explicitly. */
export function CompanySelect({
  label,
  recognized,
  contractors,
  value,
  onChange,
  onCreate,
  description,
}: {
  label: string;
  recognized: string;
  contractors: Contractor[];
  value: string;
  onChange: (value: string) => void;
  onCreate: () => void;
  description?: string;
}) {
  return (
    <Select
      label={label}
      required
      searchable
      description={description}
      placeholder={
        recognized
          ? 'Erkannt: ' + recognized + ' – Firma auswählen oder anlegen'
          : 'Keine Firma erkannt – Firma auswählen oder anlegen'
      }
      data={[
        ...[...contractors]
          .sort((a, b) => a.name.localeCompare(b.name, 'de'))
          .map((c) => ({
            value: String(c.id),
            label: c.name + (c.trade ? ' · ' + c.trade : ''),
          })),
        { value: NEW_COMPANY, label: '+ Neue Firma in den Stammdaten anlegen …' },
      ]}
      value={value || null}
      onChange={(next) => {
        if (next === NEW_COMPANY) onCreate();
        else onChange(next || '');
      }}
    />
  );
}

/** Links the offer to a company of the master data; an existing name is reused, not duplicated. */
export function CompanyDialog({
  opened,
  recognized,
  trade,
  contractors,
  onClose,
  onChosen,
}: {
  opened: boolean;
  recognized: string;
  trade: string;
  contractors: Contractor[];
  onClose: () => void;
  onChosen: (contractor: Contractor) => Promise<void>;
}) {
  const [name, setName] = useState(''),
    [tradeText, setTradeText] = useState(''),
    [failure, setFailure] = useState('');
  const action = useAsyncAction({ onError: (e) => setFailure('Fehler: ' + (e as Error).message) });
  useEffect(() => {
    if (!opened) return;
    setName(recognized);
    setTradeText(trade);
    setFailure('');
  }, [opened]);
  return (
    <Modal
      opened={opened}
      onClose={() => !action.busy && onClose()}
      title="Firma für das Angebot anlegen?"
      centered
      zIndex={300}
      closeOnClickOutside={false}
      closeButtonProps={{ 'aria-label': 'Abbrechen', disabled: action.busy }}
    >
      <Stack
        gap="sm"
        component="form"
        aria-label="Firma anlegen"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return setFailure('Bitte einen Firmennamen eingeben.');
          void action.run(async () => {
            const existing = contractors.find(
              (c) =>
                c.name.trim().localeCompare(name.trim(), 'de', { sensitivity: 'accent' }) === 0,
            );
            const contractor =
              existing ||
              (
                await api<{ contractor: Contractor }>('/api/contractors', 'POST', {
                  name,
                  trade: tradeText,
                })
              ).contractor;
            await onChosen(contractor);
          });
        }}
      >
        <Text size="sm">
          {recognized
            ? '„' +
              recognized +
              '“ ist noch nicht mit den Stammdaten verknüpft. Soll diese Firma jetzt angelegt und dem Angebot zugeordnet werden?'
            : 'Es wurde keine Firma erkannt. Du kannst abbrechen und eine vorhandene Firma auswählen oder jetzt eine neue Firma anlegen.'}
        </Text>
        <TextInput
          label="Firmenname"
          required
          maxLength={200}
          autoComplete="organization"
          data-autofocus
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
        <TextInput
          label="Gewerk"
          maxLength={140}
          value={tradeText}
          onChange={(event) => setTradeText(event.currentTarget.value)}
        />
        {failure && (
          <Text size="sm" c="red" role="alert">
            {failure}
          </Text>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={action.busy}>
            Abbrechen
          </Button>
          <Button type="submit" loading={action.busy}>
            Firma anlegen und auswählen
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
