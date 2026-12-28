import { StreamableFile } from '@nestjs/common';

export type CsvRow = (string | number | null)[];

/**
 * Text for a spreadsheet. A name that begins like a formula gets an apostrophe in front, because
 * spreadsheets would run it on the computer of whoever opens the file.
 */
export function toCsv(rows: CsvRow[]): string {
  const cell = (value: string | number | null) => {
    if (value === null) return '';
    if (typeof value === 'number') return String(value);
    const safe = /^[\s]*[=+\-@]|^[\t\r\n]/.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  // The mark at the start tells Excel that the text is UTF-8.
  return `\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}

export const csvFile = (name: string, rows: CsvRow[]) =>
  new StreamableFile(Buffer.from(toCsv(rows)), {
    type: 'text/csv; charset=utf-8',
    disposition: `attachment; filename="${name}.csv"`,
  });
