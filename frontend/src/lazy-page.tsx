import { Alert, Button, Center, Loader, Text } from '@mantine/core';
import { Component, lazy, Suspense, type ComponentType, type ReactNode } from 'react';

/** Loads one named page export on demand. */
export function lazyPage<K extends string, P extends object>(
  load: () => Promise<Record<K, ComponentType<P>>>,
  name: K,
) {
  return lazy(async () => ({ default: (await load())[name] }));
}

type BoundaryState = { failed: boolean };

/**
 * Shows a loader while a page chunk downloads. If the chunk cannot be loaded (for
 * example after an update replaced the build), it offers a reload instead of a blank page.
 * Only rendering errors are caught here; form data lives in the server and recovery drafts.
 */
export class PageBoundary extends Component<
  { resetKey: string; children: ReactNode },
  BoundaryState
> {
  state: BoundaryState = { failed: false };
  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }
  componentDidUpdate(previous: { resetKey: string }) {
    if (previous.resetKey !== this.props.resetKey && this.state.failed)
      this.setState({ failed: false });
  }
  render() {
    if (this.state.failed)
      return (
        <Alert color="red" m="lg" title="Ansicht konnte nicht geladen werden">
          <Text size="sm">
            Möglicherweise wurde die Anwendung aktualisiert. Gespeicherte Daten sind nicht
            betroffen.
          </Text>
          <Button mt="sm" variant="light" onClick={() => window.location.reload()}>
            Seite neu laden
          </Button>
        </Alert>
      );
    return (
      <Suspense
        fallback={
          <Center p="xl">
            <Loader size="sm" aria-label="Ansicht wird geladen" />
          </Center>
        }
      >
        {this.props.children}
      </Suspense>
    );
  }
}
