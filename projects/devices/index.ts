/**
 * Devices project: payment terminals, printers and routers in the shops (docs/CONTRACTS.md § 6.1).
 *
 * Deterministic rules for the repetitive work (restarting, notifying the shop) and the `devices`
 * agent for what the rules cannot resolve (persistent faults and waves).
 */
import type { ProjectModule } from '../../platform/contracts.ts';
import { devicesMock } from './mock.ts';
import { DEVICE_AGENT, devicesPredicates, devicesRules } from './rules.ts';
import { devicesScenarios } from './scenarios.ts';
import { PROJECT_ID, simulator } from './simulator.ts';
import { devicesTools } from './tools.ts';

export const devicesProject: ProjectModule = {
  id: PROJECT_ID,
  name: 'Devices',
  description:
    'Payment terminals, printers and routers in the shops: rules that restart and notify within seconds, and an agent for the faults the rules cannot resolve.',
  tools: devicesTools,
  rules: devicesRules,
  predicates: devicesPredicates,
  mocks: { [DEVICE_AGENT]: devicesMock },
  scenarios: devicesScenarios,

  async init(platform) {
    simulator.attach(platform);
    simulator.load();
  },

  async reset(platform) {
    simulator.attach(platform);
    simulator.resetState();
  },

  snapshot(platform) {
    simulator.attach(platform);
    return simulator.snapshot();
  },

  stop() {
    simulator.stop();
  },
};
