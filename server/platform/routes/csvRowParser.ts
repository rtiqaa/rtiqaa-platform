/**
 * The existing CSV endpoint supports single-line records with comma, semicolon,
 * or tab delimiters. Reject malformed quoting rather than shifting emails or
 * accidentally importing the wrong identity. Multiline quoted fields are not
 * part of this endpoint's documented contract.
 */
export class CsvParseError extends Error {
  constructor(message = 'Malformed CSV quoting') {
    super(message);
    this.name = 'CsvParseError';
  }
}

export function splitCsvRow(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let inQuotes = false;
  let closedQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes) {
        if (line[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
          closedQuotes = true;
        }
      } else if (!closedQuotes && !cell.trim()) {
        inQuotes = true;
        cell = '';
      } else {
        throw new CsvParseError();
      }
    } else if (!inQuotes && (char === ',' || char === ';' || char === '\t')) {
      cells.push(cell.trim().replace(/^'|'$/g, ''));
      cell = '';
      closedQuotes = false;
    } else if (closedQuotes && !inQuotes) {
      if (!/\s/.test(char)) throw new CsvParseError();
    } else {
      cell += char;
    }
  }

  if (inQuotes) throw new CsvParseError('Unterminated CSV quote');
  cells.push(cell.trim().replace(/^'|'$/g, ''));
  return cells;
}
