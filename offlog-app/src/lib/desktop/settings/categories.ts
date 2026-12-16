import { ICON } from '../../shared/iconPaths';

export type Category = 'appearance' | 'notifications' | 'sync' | 'organize' | 'data' | 'security' | 'privacy' | 'advanced';

export const CATEGORIES: { key: Category; label: string; icon: string; vb?: string }[] = [
  { key: 'appearance',    label: 'Appearance',           icon: ICON.sun, vb: '0 0 24 24' },
  { key: 'notifications', label: 'Notifications',        icon: ICON.bell, vb: '0 0 24 24' },
  { key: 'sync',          label: 'Sync',                 icon: ICON.sync, vb: '0 0 24 24' },
  { key: 'organize',      label: 'Organize',             icon: ICON.organize, vb: '0 0 24 24' },
  { key: 'data',          label: 'Backup & restore',     icon: ICON.backup, vb: '0 0 24 24' },
  { key: 'security',      label: 'App lock',             icon: ICON.lock, vb: '0 0 24 24' },
  { key: 'privacy',       label: 'Privacy',              icon: ICON.shield, vb: '0 0 24 24' },
  { key: 'advanced',      label: 'Advanced',             icon: ICON.sliders, vb: '0 0 24 24' },
];

/** The line under each topic's title. */
export const CATEGORY_SUB: Record<Category, string> = {
  appearance: 'How Offlog looks on this device.',
  notifications: 'When and how Offlog reminds you.',
  sync: 'Keep your devices in step.',
  organize: 'Spaces, tags, fields and archived projects.',
  data: 'Save a copy of your tasks, or bring one back.',
  security: 'Ask for a PIN when Offlog opens.',
  privacy: 'What stays on this device, and what leaves it.',
  advanced: 'Updates, your own server and maintenance.',
};
