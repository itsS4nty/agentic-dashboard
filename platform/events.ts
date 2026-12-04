/** Synchronous event bus. A failing subscriber does not affect the others. */
import type { EventBus, PlatformEvent } from './contracts.ts';

export function createEventBus(): EventBus {
  const listeners = new Set<(event: PlatformEvent) => void>();

  return {
    emit(event) {
      for (const listener of [...listeners]) {
        try {
          listener(event);
        } catch (err) {
          console.error('[events] Error in a subscriber:', err);
        }
      }
    },
    on(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
