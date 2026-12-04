import type { InjectionKey, Ref } from 'vue';
import type { StatSize } from './types.ts';

/** Size that `StatGrid` passes on to its `Stat`s. */
export const STAT_SIZE_KEY: InjectionKey<Ref<StatSize>> = Symbol('stat-size');
