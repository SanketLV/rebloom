// A date in the user's own format; stored as UTC.
export const formatDay = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(iso));

// Show the time as well so an afternoon visit isn't mistaken for a missed morning check.
export const formatCheck = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
