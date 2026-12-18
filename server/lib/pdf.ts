import PDFDocument from 'pdfkit';
import { formatCurrencyGnf } from '../../shared/academicRules.ts';
import type { Settings } from '../../shared/settings.ts';
import { brand } from './brand.ts';

/**
 * Documents PDF officiels (reçus, factures, convocations, certificats).
 * Présentation unique : en-tête de l'établissement, blocs d'information, montants alignés,
 * pied de page avec la référence et le moyen de vérification.
 */

export const GREEN = '#114B36';
export const TEXT = '#131B16';
export const MUTED = '#5B6760';
export const BORDER = '#D9DED8';
export const WIDTH = 595.28;
export const MARGIN = 48;
export const CONTENT_WIDTH = WIDTH - MARGIN * 2;

const LONG_DATE = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Africa/Conakry' });
const LONG_TIME = new Intl.DateTimeFormat('fr-FR', { timeStyle: 'short', timeZone: 'Africa/Conakry' });

export function formatLongDate(value: Date | string): string {
  return LONG_DATE.format(new Date(value));
}

/** « jeudi 21 janvier 2027 à 09:00 », dans le fuseau de l'établissement. */
export function formatLongDateTime(value: Date | string): string {
  return `${formatLongDate(value)} à ${formatClockTime(value)}`;
}

/** « 09:00 », dans le fuseau de l'établissement. */
export function formatClockTime(value: Date | string): string {
  return LONG_TIME.format(new Date(value));
}

/**
 * Caractères que savent imprimer les polices standard des PDF (encodage WinAnsi) : Latin
 * moderne, français compris. Tout autre signe est remplacé, sans quoi il sortirait mal
 * encodé : un document officiel doit toujours rester lisible.
 */
const PRINTABLE =
  /^[\u0020-\u007E\u00A0-\u00FF\u0152\u0153\u0160\u0161\u017D\u017E\u0192\u02C6\u02DC\u2013\u2014\u2018\u2019\u201C\u201D\u2020\u2021\u2022\u2026\u2030\u2039\u203A\u20AC]$/u;

/**
 * Les polices standard des PDF encodent les caractères d'Europe de l'Ouest, mais pas les
 * espaces insécables fines utilisées par le formatage français des nombres.
 */
export function pdfText(value: string): string {
  return Array.from(value.replace(/[\u202f\u00a0\u2009]/g, ' '))
    .map((character) => (character === '\n' || PRINTABLE.test(character) ? character : '?'))
    .join('');
}

const gnf = (amount: number): string => pdfText(formatCurrencyGnf(amount));

export type Doc = InstanceType<typeof PDFDocument>;

export function build(buildContent: (doc: Doc) => void, title: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: MARGIN,
      info: { Title: pdfText(title), Creator: pdfText(brand().name), Producer: pdfText(brand().name) },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    buildContent(doc);
    doc.end();
  });
}

export function header(doc: Doc, settings: Settings, documentTitle: string, reference: string): void {
  doc.rect(0, 0, WIDTH, 96).fill(GREEN);
  doc
    .fillColor('#FFFFFF')
    .font('Helvetica-Bold')
    .fontSize(11)
    .text(settings.organizationName.toUpperCase(), MARGIN, 30, {
      width: CONTENT_WIDTH - 200,
      characterSpacing: 1.5,
    });
  doc
    .font('Helvetica')
    .fontSize(8.5)
    .fillColor('#D5E3DB')
    .text(pdfText(settings.contactAddress), MARGIN, 52, {
      width: CONTENT_WIDTH - 200,
    });
  doc.text(pdfText([settings.contactEmail, settings.contactPhone].filter(Boolean).join(' · ')), MARGIN, 66, {
    width: CONTENT_WIDTH - 200,
  });

  doc
    .font('Helvetica-Bold')
    .fontSize(15)
    .fillColor('#FFFFFF')
    .text(pdfText(documentTitle), WIDTH - MARGIN - 200, 36, {
      width: 200,
      align: 'right',
    });
  doc
    .font('Helvetica')
    .fontSize(9.5)
    .fillColor('#D5E3DB')
    .text(reference, WIDTH - MARGIN - 200, 60, {
      width: 200,
      align: 'right',
    });
  doc.fillColor(TEXT);
}

/** Pied de page final, avec la référence et la date d'émission. */
export function signOff(doc: Doc, lines: string[]): void {
  const bottom = doc.page.height - MARGIN;
  let y = bottom - 14 * lines.length - 34;
  doc.rect(MARGIN, y - 14, CONTENT_WIDTH, 1).fill(BORDER);
  doc.fillColor(MUTED).font('Helvetica').fontSize(8.5);
  for (const line of lines) {
    doc.text(pdfText(line), MARGIN, y, { width: CONTENT_WIDTH });
    y += 12;
  }
}

/** Bloc « étiquette : valeur » sur deux colonnes. Renvoie la position verticale atteinte. */
export function infoBlock(
  doc: Doc,
  rows: Array<[label: string, value: string]>,
  y: number,
  options: { title?: string; x?: number; width?: number } = {},
): number {
  const x = options.x ?? MARGIN;
  const width = options.width ?? CONTENT_WIDTH;
  if (options.title) {
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor(GREEN)
      .text(pdfText(options.title.toUpperCase()), x, y, { width });
    y += 18;
  }
  doc.font('Helvetica').fontSize(9.5);
  for (const [label, value] of rows) {
    doc.fillColor(MUTED).text(pdfText(label), x, y, { width: width * 0.38 });
    doc
      .fillColor(TEXT)
      .font('Helvetica-Bold')
      .text(pdfText(value), x + width * 0.38, y, { width: width * 0.62 });
    y += Math.max(14, doc.heightOfString(pdfText(value), { width: width * 0.62 }) + 4);
    doc.font('Helvetica');
  }
  return y;
}

export function twoColumns(
  doc: Doc,
  left: Array<[string, string]>,
  right: Array<[string, string]>,
  titles: [string, string],
  y: number,
): number {
  const gap = 16;
  const width = (CONTENT_WIDTH - gap) / 2;
  const leftEnd = infoBlock(doc, left, y, { title: titles[0], x: MARGIN, width });
  const rightEnd = infoBlock(doc, right, y, { title: titles[1], x: MARGIN + width + gap, width });
  return Math.max(leftEnd, rightEnd);
}

interface AmountLine {
  label: string;
  amountGnf: number;
}

/** Tableau des lignes de montant, avec le total en evidence. Renvoie la position atteinte. */
function amountTable(doc: Doc, lines: AmountLine[], y: number): number {
  doc.rect(MARGIN, y, CONTENT_WIDTH, 24).fill('#F3F5F2');
  doc.font('Helvetica-Bold').fontSize(9).fillColor(MUTED);
  doc.text('DÉSIGNATION', MARGIN + 12, y + 8, { width: CONTENT_WIDTH * 0.62 });
  doc.text('MONTANT (GNF)', MARGIN + CONTENT_WIDTH * 0.62, y + 8, { width: CONTENT_WIDTH * 0.38 - 12, align: 'right' });
  y += 24;
  doc.font('Helvetica').fontSize(10);
  for (const line of lines) {
    doc.fillColor(TEXT).text(pdfText(line.label), MARGIN + 12, y + 8, { width: CONTENT_WIDTH * 0.62 - 12 });
    doc.text(gnf(line.amountGnf), MARGIN + CONTENT_WIDTH * 0.62, y + 8, {
      width: CONTENT_WIDTH * 0.38 - 12,
      align: 'right',
    });
    const height = Math.max(26, doc.heightOfString(pdfText(line.label), { width: CONTENT_WIDTH * 0.62 - 12 }) + 16);
    y += height;
    doc.rect(MARGIN, y, CONTENT_WIDTH, 0.5).fill(BORDER);
  }
  return y;
}

function totalRow(doc: Doc, label: string, amountGnf: number, y: number): number {
  doc.rect(MARGIN, y, CONTENT_WIDTH, 30).fill(GREEN);
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(11);
  doc.text(pdfText(label).toUpperCase(), MARGIN + 12, y + 9, { width: CONTENT_WIDTH * 0.5 });
  doc.text(gnf(amountGnf), MARGIN + CONTENT_WIDTH * 0.5, y + 9, { width: CONTENT_WIDTH * 0.5 - 12, align: 'right' });
  doc.fillColor(TEXT);
  return y + 30;
}

export function paragraph(doc: Doc, text: string, y: number, options: { size?: number; color?: string } = {}): number {
  doc
    .font('Helvetica')
    .fontSize(options.size ?? 10)
    .fillColor(options.color ?? TEXT);
  const height = doc.heightOfString(pdfText(text), { width: CONTENT_WIDTH, lineGap: 4 });
  doc.text(pdfText(text), MARGIN, y, { width: CONTENT_WIDTH, lineGap: 4 });
  return y + height;
}

export interface ReceiptPdfInput {
  receiptNumber: string;
  issuedAt: Date;
  purposeLabel: string;
  methodLabel: string;
  payer: { name: string; email: string; phone?: string };
  programTitle: string;
  invoiceNumber: string;
  amountGnf: number;
  receivedBy: string;
  settings: Settings;
}

export function renderReceiptPdf(input: ReceiptPdfInput): Promise<Buffer> {
  return build((doc) => {
    header(doc, input.settings, 'Reçu officiel de paiement', input.receiptNumber);
    let y = 124;
    y = twoColumns(
      doc,
      [
        ['Reçu numéro', input.receiptNumber],
        ['Date d’encaissement', formatLongDate(input.issuedAt)],
        ['Facture référencée', input.invoiceNumber],
        ['Mode de règlement', pdfText(input.methodLabel)],
      ],
      [
        ['Reçu de', input.payer.name],
        ['Adresse e-mail', input.payer.email],
        ['Téléphone', input.payer.phone ?? '—'],
      ],
      ['Règlement', 'Payeur'],
      y,
    );
    y += 24;
    y = amountTable(doc, [{ label: `${input.purposeLabel} — ${input.programTitle}`, amountGnf: input.amountGnf }], y);
    y = totalRow(doc, 'Montant reçu', input.amountGnf, y + 10);
    y = paragraph(
      doc,
      `La somme de ${formatCurrencyGnf(input.amountGnf)} a été effectivement reçue par ${input.settings.organizationName} au titre du paiement mentionné ci-dessus. Ce reçu tient lieu de justificatif comptable.`,
      y + 28,
    );
    paragraph(doc, `Encaissé par : ${input.receivedBy}`, y + 18);
    signOff(doc, [
      `Document émis le ${formatLongDate(new Date())} — référence ${input.receiptNumber}.`,
      `Vérification : ${input.settings.contactEmail}`,
    ]);
  }, `Reçu ${input.receiptNumber}`);
}

export interface InvoicePdfInput {
  invoiceNumber: string;
  issuedAt: Date;
  dueAt: Date | null;
  statusLabel: string;
  customer: { name: string; email: string; phone?: string };
  programTitle: string;
  lines: AmountLine[];
  paidAmountGnf: number;
  settings: Settings;
  transfer: { beneficiary: string; bank: string; account: string } | null;
}

export function renderInvoicePdf(input: InvoicePdfInput): Promise<Buffer> {
  const total = input.lines.reduce((sum, line) => sum + line.amountGnf, 0);
  return build((doc) => {
    header(doc, input.settings, 'Facture', input.invoiceNumber);
    let y = 124;
    y = twoColumns(
      doc,
      [
        ['Facture numéro', input.invoiceNumber],
        ['Date d’émission', formatLongDate(input.issuedAt)],
        ['Échéance', input.dueAt ? formatLongDate(input.dueAt) : '—'],
        ['Statut', pdfText(input.statusLabel)],
      ],
      [
        ['Facturé à', input.customer.name],
        ['Adresse e-mail', input.customer.email],
        ['Téléphone', input.customer.phone ?? '—'],
      ],
      ['Facture', 'Client'],
      y,
    );
    y += 24;
    y = amountTable(doc, input.lines, y);
    y = totalRow(doc, 'Total à régler', total, y + 8);
    y = infoBlock(
      doc,
      [
        ['Déjà réglé', gnf(input.paidAmountGnf)],
        ['Reste à payer', gnf(Math.max(0, total - input.paidAmountGnf))],
      ],
      y + 16,
      { title: 'Situation du règlement', width: CONTENT_WIDTH / 2 },
    );
    if (input.transfer) {
      y = infoBlock(
        doc,
        [
          ['Bénéficiaire', input.transfer.beneficiary],
          ['Banque', input.transfer.bank || '—'],
          ['Compte (RIB / IBAN)', input.transfer.account || '—'],
          ['Référence à indiquer', input.invoiceNumber],
        ],
        y + 8,
        { title: 'Virement bancaire', width: CONTENT_WIDTH / 2 },
      );
    }
    paragraph(
      doc,
      `Facture relative à la formation « ${input.programTitle} ». Le règlement est considéré comme effectué à la date d'encaissement effectif. Toute question : ${input.settings.contactEmail}.`,
      Math.max(y, 470) + 20,
    );
    signOff(doc, [
      `${input.settings.organizationName} — ${input.settings.contactAddress}`,
      `Facture ${input.invoiceNumber} — document émis le ${formatLongDate(input.issuedAt)}.`,
    ]);
  }, `Facture ${input.invoiceNumber}`);
}
