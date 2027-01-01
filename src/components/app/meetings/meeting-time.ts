// Reuse the formatters across the visible rows. The absolute time remains
// available on hover, including when a relative label crosses midnight.
export function meetingTimeFormatter(locale: string) {
  const relative = new Intl.RelativeTimeFormat(locale);
  const short = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' });
  const full = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' });
  const exact = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });

  return {
    exact: exact.format,
    label(timestamp: number, now: number, justNow: string) {
      const minutes = Math.floor((now - timestamp) / 60_000);

      if (minutes === 0) return justNow;
      if (minutes > 0 && minutes < 60) return relative.format(-minutes, 'minute');
      if (minutes >= 60 && minutes < 1440) return relative.format(-Math.floor(minutes / 60), 'hour');
      return new Date(timestamp).getFullYear() === new Date(now).getFullYear()
        ? short.format(timestamp)
        : full.format(timestamp);
    },
  };
}
