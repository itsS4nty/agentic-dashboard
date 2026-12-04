/**
 * Public types of the base components (docs/DESIGN.md § 4).
 */

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

export type BadgeVariant = 'neutral' | 'inverted' | 'outline' | 'success' | 'warning' | 'danger';

/** Visual state: colour of the `StatusDot` dot and of the `TimelineItem` marker. */
export type Status = 'success' | 'warning' | 'danger' | 'neutral' | 'pending';

export type StatTone = 'default' | 'success' | 'warning' | 'danger';
export type StatSize = 'sm' | 'md';

export interface TabItem {
  id: string;
  label: string;
  /** Small grey number next to the label (omitted when `undefined` or `null`). */
  count?: number | null;
}

export interface SegmentedOption<V extends string = string> {
  value: V;
  label: string;
  disabled?: boolean;
  /** Help text in `title`. */
  title?: string;
}

export interface KeyValueItem {
  label: string;
  value?: string | number | null;
  /** Value in Geist Mono (IDs, technical names). */
  mono?: boolean;
  /** Name of the slot that replaces the value. */
  slot?: string;
}
