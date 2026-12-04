/**
 * Readable site names ("Panaderías Horno Real · Centro") for views whose snapshot
 * only carries ids. Requested once from /api/policies, which includes the directory.
 */
import { ref } from 'vue';
import { api } from '../../api.ts';

const siteNames = ref<Record<string, string>>({});
let requested = false;

export function useSiteNames() {
  if (!requested) {
    requested = true;
    api
      .policies()
      .then((info) => {
        siteNames.value = Object.fromEntries(
          info.clients.flatMap((c) => c.sites.map((s) => [s.id, `${c.name} · ${s.name}`] as const)),
        );
      })
      .catch(() => {
        requested = false; // retried on the next mount
      });
  }
  return siteNames;
}
