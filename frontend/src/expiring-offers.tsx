import {
  ActionIcon,
  Badge,
  Button,
  Group,
  Modal,
  Paper,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { IconCalendarExclamation } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ActionCount } from './ui';
import { api, ErrorBox, type Row } from './core';
import { projectID } from './project-context';
import { displayDate, useDisplaySettings } from './presentation';
import { expiringOffers } from './runtime/offer-dates';

export function ExpiringOffers() {
  const [opened, setOpened] = useState(false);
  const navigate = useNavigate();
  useDisplaySettings();
  const query = useQuery({
    queryKey: ['expiring-offers', projectID],
    queryFn: () => api('/api/offers'),
    staleTime: 30000,
    refetchInterval: 60000,
  });
  const rows: Row[] = expiringOffers<Row & { id: number }>(query.data?.offers || []);
  if (!rows.length && !opened && !query.isError) return null;
  return (
    <>
      <Tooltip
        label={
          query.isError
            ? 'Angebotsfristen konnten nicht geladen werden'
            : 'Angebote laufen bald ab: ' + rows.length
        }
      >
        <ActionIcon
          variant="default"
          size={36}
          className="phb-corner-action"
          aria-label="Angebote laufen bald ab"
          aria-haspopup="dialog"
          onClick={() => {
            setOpened(true);
            void query.refetch();
          }}
        >
          <IconCalendarExclamation size={19} />
          <ActionCount count={rows.length} attention />
        </ActionIcon>
      </Tooltip>
      <Modal
        opened={opened}
        onClose={() => setOpened(false)}
        title="Angebote laufen bald ab"
        size="lg"
        centered
        closeOnClickOutside={false}
        closeButtonProps={{ 'aria-label': 'Schließen' }}
      >
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            Offene Angebote mit Gültigkeit bis heute oder innerhalb der nächsten sieben Tage.
          </Text>
          <ErrorBox value={query.error} />
          <ScrollArea.Autosize mah="calc(65dvh / var(--phb-ui-zoom, 1))">
            <Stack gap="xs">
              {!rows.length && !query.isError && (
                <Text size="sm">Keine Angebote mit bevorstehendem Ablauf.</Text>
              )}
              {rows.map((row) => (
                <Paper key={row.id} withBorder p="sm">
                  <Group justify="space-between" wrap="nowrap">
                    <div style={{ minWidth: 0 }}>
                      <Text size="sm" fw={600} truncate>
                        {row.vendor}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {[row.number, 'Gültig bis ' + displayDate(row.expiryDate)]
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                    </div>
                    <Group gap="xs" wrap="nowrap">
                      <Badge color={row.expiryDays <= 1 ? 'red' : 'orange'} variant="light">
                        {row.expiryDays === 0
                          ? 'Heute'
                          : row.expiryDays === 1
                            ? 'Morgen'
                            : 'In ' + row.expiryDays + ' Tagen'}
                      </Badge>
                      <Button
                        size="xs"
                        variant="light"
                        onClick={() => {
                          setOpened(false);
                          navigate('/angebote/' + row.id);
                        }}
                      >
                        Öffnen
                      </Button>
                    </Group>
                  </Group>
                </Paper>
              ))}
            </Stack>
          </ScrollArea.Autosize>
        </Stack>
      </Modal>
    </>
  );
}
