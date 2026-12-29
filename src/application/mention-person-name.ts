/** Cloud may use an address as a display name. Keep it out of labels shared with guests. */
export function mentionPersonName(name?: string | null, email?: string | null): string {
  const label = name?.trim() ?? '';

  return label.toLowerCase() === email?.trim().toLowerCase() || /^[^\s@]+@[^\s@]+$/.test(label) ? '' : label;
}
