import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Group,
  Loader,
  Modal,
  MultiSelect,
  SimpleGrid,
  Stack,
  Text,
} from '@mantine/core';
import { api, ErrorBox, type Row, useConfirm, useConfirmVisible } from './core';
import { useDirtyGuard } from './dirty-guard';
import { projectID } from './project-context';
import { useAsyncAction } from './use-async-action';
import {
  groupTargets,
  linkChanges,
  shortLabel,
  targetKey,
  type LinkTarget,
} from './photo-link-groups';

const MAX_CHANGES = 100;
const toSource = (key: string) => {
  const [type, id] = key.split(':');
  return { source_type: type, source_id: Number(id) };
};

/** Chooses every link of one photo at once; saving changes only what differs. */
export function PhotoLinkDialog({
  photo,
  onClose,
  onSaved,
}: {
  photo: Row;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const sources = useQuery({
    queryKey: ['photo-sources', projectID],
    queryFn: () => api('/api/photos/sources'),
  });
  const targets: LinkTarget[] = useMemo(
    () => (sources.data?.sources || []).filter(Boolean),
    [sources.data],
  );
  const groups = useMemo(() => groupTargets(targets), [targets]);
  // Links to removed objects are not offered and therefore never changed here.
  const current = useMemo(() => {
    const offered = new Set(targets.map(targetKey));
    return (photo.links as LinkTarget[])
      .map((link) => targetKey(link))
      .filter((key) => offered.has(key));
  }, [photo.links, targets]);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const selection = chosen ?? current;
  const changes = linkChanges(current, selection);
  const dirty = changes.add.length + changes.remove.length > 0;
  const tooMany = changes.add.length > MAX_CHANGES || changes.remove.length > MAX_CHANGES;
  useDirtyGuard(dirty);
  const ask = useConfirm(),
    confirming = useConfirmVisible();
  const { busy, failure, run } = useAsyncAction();
  async function close() {
    if (!busy && (!dirty || (await ask('Geänderte Verknüpfungen verwerfen?')))) onClose();
  }
  function setGroup(keys: string[], values: string[]) {
    const own = new Set(keys);
    setChosen([...selection.filter((key) => !own.has(key)), ...values]);
  }
  return (
    <Modal
      opened
      title="Foto verknüpfen"
      size="xl"
      zIndex={450}
      closeOnClickOutside={false}
      closeOnEscape={!busy && !confirming}
      trapFocus={!confirming}
      closeButtonProps={{ disabled: busy }}
      onClose={() => void close()}
    >
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          Verknüpfungen zeigen das Foto beim jeweiligen Eintrag. Das Foto selbst wird nicht kopiert
          oder verändert.
        </Text>
        <ErrorBox value={failure || sources.error} />
        {sources.isPending ? (
          <Loader size="sm" />
        ) : (
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" className="photo-link-groups">
            {groups.map(({ group, items }) => {
              const keys = items.map(targetKey),
                own = new Set(keys);
              return (
                <MultiSelect
                  key={group.key}
                  label={group.label}
                  placeholder={'Keine ' + group.label}
                  searchable
                  clearable
                  hidePickedOptions
                  maxDropdownHeight={260}
                  comboboxProps={{ zIndex: 480, withinPortal: true }}
                  disabled={busy}
                  data={items.map((item) => ({ value: targetKey(item), label: shortLabel(item) }))}
                  value={selection.filter((key) => own.has(key))}
                  onChange={(values) => setGroup(keys, values)}
                />
              );
            })}
          </SimpleGrid>
        )}
        {!sources.isPending && !groups.length && (
          <Text size="sm" c="dimmed">
            Im Projekt gibt es noch keine Einträge zum Verknüpfen.
          </Text>
        )}
        {tooMany && (
          <Alert color="orange">
            Bitte höchstens {MAX_CHANGES} Verknüpfungen auf einmal hinzufügen oder lösen.
          </Alert>
        )}
        <Group justify="space-between">
          <Text size="xs" c="dimmed" role="status">
            {dirty
              ? `${changes.add.length} hinzufügen · ${changes.remove.length} lösen`
              : 'Keine Änderungen'}
          </Text>
          <Group>
            <Button variant="default" disabled={busy} onClick={() => void close()}>
              Abbrechen
            </Button>
            <Button
              loading={busy}
              disabled={!dirty || tooMany}
              onClick={() =>
                void run(async () => {
                  // One transaction: either every change is stored or none.
                  await api('/api/photos/bulk', 'POST', {
                    photo_ids: [photo.id],
                    add_sources: changes.add.map(toSource),
                    remove_sources: changes.remove.map(toSource),
                  });
                  await onSaved();
                  onClose();
                })
              }
            >
              Verknüpfungen speichern
            </Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}
