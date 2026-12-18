/**
 * Écriture CSV. Champs cités selon les règles CSV (guillemets doublés), séparateur virgule,
 *fin de ligne CRLF, et marque d'ordre des octets pour que Microsoft Excel lise l'UTF-8.
 */

const escapeCell = (value: unknown): string => {
  const text =
    value === null || value === undefined
      ? ''
      : typeof value === 'number' || typeof value === 'bigint'
        ? String(value)
        : String(value);
  // Un début de « = », « + », « - » ou « @ » se déguise en formule dans un tableeur :
  // on le préfixe d'une apostrophe pour qu'il reste du texte.
  const guarded = /^[=+@-]/.test(text) ? `'${text}` : text;
  return /[",\r\n;]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
};

export function toCsv(headers: readonly string[], rows: ReadonlyArray<ReadonlyArray<unknown>>): string {
  const lines = [headers, ...rows].map((line) => line.map(escapeCell).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
