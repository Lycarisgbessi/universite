import { describe, expect, it } from 'vitest';
import { toCsv } from '../../server/lib/csv.ts';

/**
 * Un export CSV doit rester fidèle une fois ouvert dans un tableeur : champs cités quand
 * il faut, formules neutralisées, accents lisibles par tous les logiciels.
 */

describe('écriture CSV', () => {
  it('cite les champs qui contiennent une virgule, un guillemet ou une fin de ligne', () => {
    const csv = toCsv(['nom', 'commentaire'], [['Mariama Ba', 'A dit : « vient, on va »'], ['ligne1\nligne2']]);
    expect(csv.split('\r\n')).toEqual([
      '\uFEFFnom,commentaire',
      'Mariama Ba,"A dit : « vient, on va »"',
      '"ligne1\nligne2"',
      '',
    ]);
  });

  it('double les guillemets présents dans une valeur', () => {
    expect(toCsv(['x'], [['dit "bonjour"']])).toBe('\uFEFFx\r\n"dit ""bonjour"""\r\n');
  });

  it('empêche une valeur de se déguiser en formule', () => {
    const csv = toCsv(['v'], [['=1+1'], ['+Cmd'], ['-2'], ['@risque'], ['5']]);
    const rows = csv.split('\r\n').slice(1, -1);
    expect(rows).toEqual(["'=1+1", "'+Cmd", "'-2", "'@risque", '5']);
  });

  it('écrit les nombres tels quels et les vides sans rien', () => {
    expect(toCsv(['a', 'b', 'c'], [[12, null, undefined]])).toBe('\uFEFFa,b,c\r\n12,,\r\n');
    expect(toCsv([], [])).toBe('\uFEFF\r\n');
  });

  it('commence par la marque d’ordre des octets, pour qu’Excel lise l’UTF-8', () => {
    expect(toCsv(['n'], [['Amadou Diallo']]).charCodeAt(0)).toBe(0xfeff);
    expect(toCsv(['n'], [['Amadou Diallo']])).toContain('Amadou Diallo');
  });
});
