/**
 * A YYYY-MM-DD date the given number of days from today in Nairobi, so booking
 * tests do not expire when fixed calendar dates slip into the past.
 */
export function daysFromToday(offset: number): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());
  const date = new Date(`${today}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
