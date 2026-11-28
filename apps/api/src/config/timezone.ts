/**
 * Klantmelding 26/11/2026 (Swatt, uren-export): "We hadden ingevuld van 7u30
 * tot 16u en er staat 6u30 tot 15u." Render draait in UTC; elke
 * `toLocaleTimeString()`/`getHours()` zonder expliciete tijdzone toonde dus
 * UTC-tijden (in de winter 1 uur, in de zomer 2 uur te vroeg).
 *
 * Alle gebruikers van de app werken in België. We zetten daarom de
 * procestijdzone zo vroeg mogelijk (eerste import in server.ts, worker.ts en
 * app.ts), en geven formatters daarnaast ook expliciet `timeZone: APP_TIME_ZONE`
 * mee — dubbel, zodat een vergeten import of een andere hostingomgeving het
 * niet stilletjes opnieuw kan breken. Node reageert op een gewijzigde
 * `process.env.TZ` tijdens runtime.
 */
export const APP_TIME_ZONE = 'Europe/Brussels';

process.env.TZ = APP_TIME_ZONE;

const DATE_KEY_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: APP_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** "YYYY-MM-DD" van de Belgische kalenderdag (niet de UTC-dag, zoals `toISOString().slice(0, 10)`). */
export function localDateKey(date: Date): string {
  return DATE_KEY_FORMATTER.format(date);
}
