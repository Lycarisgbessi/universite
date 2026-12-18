import { readFileSync } from 'node:fs';
import QRCode from 'qrcode';
import type { CertificateDocType } from '../../shared/examRules.ts';
import { formatScoreOutOf20 } from '../../shared/academicRules.ts';
import type { Settings } from '../../shared/settings.ts';
import {
  BORDER,
  build,
  CONTENT_WIDTH,
  formatClockTime,
  formatLongDate,
  formatLongDateTime,
  GREEN,
  header,
  infoBlock,
  MARGIN,
  MUTED,
  pdfText,
  signOff,
  TEXT,
  twoColumns,
  WIDTH,
  type Doc,
} from './pdf.ts';

/**
 * Documents officiels de la scolarité : diplômes, certificats et attestations signés,
 * convocations aux examens, feuilles d'émargement.
 * Un diplôme porte son numéro, un code de vérification et l'empreinte de la clé qui le signe :
 * quiconque le lit peut en faire vérifier l'authenticité sans passer par l'établissement.
 */

// ---------------------------------------------------------------------------
// Police de l'établissement
// ---------------------------------------------------------------------------

const BRAND_FONT_URL = new URL(
  '../../node_modules/@fontsource/cormorant-garamond/files/cormorant-garamond-latin-600-normal.woff2',
  import.meta.url,
);

let brandFont: Buffer | null | undefined;

/** Fichier de la police de marque ; absente d'une installation, les titres restent en Helvetica. */
function brandFontBuffer(): Buffer | null {
  if (brandFont !== undefined) return brandFont;
  try {
    brandFont = readFileSync(BRAND_FONT_URL);
  } catch {
    brandFont = null;
  }
  return brandFont;
}

/** Signes que connaît le sous-ensemble latin de la police de marque. */
const BRAND_PRINTABLE = /^[\u0020-\u00FF\u2018\u2019\u201C\u201D\u2013\u2014\u2026\u20AC]*$/;

/** Titre dans la police de l'établissement, si elle est là et si elle sait l'écrire. */
function brandFontFor(doc: Doc, text: string): Doc {
  const buffer = brandFontBuffer();
  return buffer && BRAND_PRINTABLE.test(text) ? doc.font(buffer) : doc.font('Helvetica-Bold');
}

// ---------------------------------------------------------------------------
// Diplôme, certificat, attestation
// ---------------------------------------------------------------------------

export interface CertificatePdfInput {
  certificateNumber: string;
  /** Numéro et suffixe, à saisir ou à flasher. */
  verificationCode: string;
  verificationUrl: string;
  docType: CertificateDocType;
  docTitle: string;
  holderName: string;
  programTitle: string;
  programLevel: string;
  issuedAt: Date;
  mention: string | null;
  finalScore: number | null;
  totalHours: number;
  attendanceRate: number;
  hoursFollowed: number | null;
  examDate: Date | null;
  keyFingerprint: string;
  /** Empreinte SHA-256 du contenu signé, pour contrôle manuel. */
  contentHash: string;
  settings: Settings;
}

function frenchHours(hours: number): string {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(hours);
}

/** Phrase officielle, selon la nature du document : elle ne dit que ce que la plateforme a constaté. */
function certificateSentence(input: CertificatePdfInput): string {
  const formation = `« ${input.programTitle} »`;
  const volume = `${frenchHours(input.totalHours)} heures`;
  if (input.docType === 'attestation_assiduite') {
    const followed = frenchHours(input.hoursFollowed ?? 0);
    return `a suivi, en auditorat libre, ${followed} heures de la formation ${formation} (${input.programLevel}, ${volume} au total), avec un taux d’assiduité webcam vérifié de ${input.attendanceRate} %.`;
  }
  const kind = input.docType === 'diplome' ? 'diplômante' : 'certifiante';
  const exam = input.examDate ? formatLongDate(input.examDate) : 'date non constatée';
  return `a suivi avec assiduité la formation ${kind} ${formation} (${input.programLevel}, ${volume}) et a obtenu, à l’examen final passé en présentiel le ${exam}, la note de ${formatScoreOutOf20(input.finalScore ?? 0)}, avec la mention ${pdfText(input.mention ?? 'Passable')}.`;
}

const QR_SIZE = 104;

export async function renderCertificatePdf(input: CertificatePdfInput): Promise<Buffer> {
  const settings = input.settings;
  const organization = pdfText(settings.organizationName.toUpperCase());
  const sentence = certificateSentence(input);
  const qr = await QRCode.toBuffer(input.verificationUrl, {
    type: 'png',
    width: QR_SIZE * 3,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: { dark: GREEN, light: '#FFFFFF' },
  });
  return build((doc) => {
    doc.info.Subject = pdfText(`${input.docTitle} — ${input.holderName} — ${input.programTitle}`);
    doc.info.Author = pdfText(settings.organizationName);
    doc.info.Creator = doc.info.Producer = pdfText(settings.organizationName);
    doc.info.Keywords = pdfText(`${input.certificateNumber} ${input.docType} ${input.verificationCode}`);

    // Cadre : filet double, sobre.
    doc
      .lineWidth(1.6)
      .strokeColor(GREEN)
      .rect(28, 28, WIDTH - 56, doc.page.height - 56)
      .stroke();
    doc
      .lineWidth(0.5)
      .rect(36, 36, WIDTH - 72, doc.page.height - 72)
      .stroke();

    // En-tête : établissement.
    brandFontFor(doc, organization).fontSize(19).fillColor(GREEN);
    doc.text(organization, 70, 84, { width: WIDTH - 140, align: 'center', characterSpacing: 3 });
    doc.font('Helvetica').fontSize(8.5).fillColor(MUTED);
    doc.text(pdfText([settings.contactAddress, settings.contactPhone].filter(Boolean).join(' · ')), 70, 112, {
      width: WIDTH - 140,
      align: 'center',
    });
    doc.rect(WIDTH / 2 - 36, 138, 72, 1.6).fill(GREEN);

    // Intitulé du document.
    const title = pdfText(input.docTitle.toUpperCase());
    brandFontFor(doc, title).fontSize(31).fillColor(GREEN);
    doc.text(title, 70, 166, { width: WIDTH - 140, align: 'center', characterSpacing: 1.5 });

    doc.font('Helvetica-Oblique').fontSize(11).fillColor(MUTED);
    doc.text('Le présent document atteste que', 70, 226, { width: WIDTH - 140, align: 'center' });

    const holder = pdfText(input.holderName);
    brandFontFor(doc, holder).fontSize(30).fillColor(TEXT);
    doc.text(holder, 70, 252, { width: WIDTH - 140, align: 'center' });

    doc.font('Helvetica').fontSize(11.5).fillColor(TEXT);
    doc.text(sentence, WIDTH / 2 - 220, 306, { width: 440, align: 'center', lineGap: 5 });

    // Ce que la plateforme a constaté, en une ligne.
    const facts = [
      `Délivré le ${formatLongDate(input.issuedAt)}`,
      `${frenchHours(input.totalHours)} heures`,
      `Assiduité vérifiée ${input.attendanceRate} %`,
    ];
    if (input.docType !== 'attestation_assiduite' && input.finalScore !== null) {
      facts.push(`Note finale ${formatScoreOutOf20(input.finalScore)}`);
    }
    doc.font('Helvetica-Bold').fontSize(9).fillColor(GREEN);
    doc.text(pdfText(facts.join('   ·   ')), 70, Math.max(430, doc.y + 30), { width: WIDTH - 140, align: 'center' });

    // Signature de l'établissement.
    doc.lineWidth(0.8).strokeColor(TEXT).moveTo(70, 700).lineTo(250, 700).stroke();
    doc.font('Helvetica').fontSize(9.5).fillColor(TEXT);
    doc.text(`Fait à ${pdfText(settings.contactAddress)}, le ${formatLongDate(input.issuedAt)}`, 70, 646, {
      width: 200,
    });
    doc.font('Helvetica-Bold').text('Pour la direction pédagogique', 70, 708, { width: 180 });
    doc.font('Helvetica').fontSize(8).fillColor(MUTED);
    doc.text('Signature électronique Ed25519 apposée par la plateforme', 70, 722, { width: 200, lineGap: 2 });

    // Code de vérification.
    const qrX = WIDTH - MARGIN - QR_SIZE - 6;
    doc.image(qr, qrX, 612, { fit: [QR_SIZE, QR_SIZE] });
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(TEXT);
    doc.text(pdfText(input.verificationCode), qrX - 30, 722, { width: QR_SIZE + 60, align: 'center' });
    doc.font('Helvetica').fontSize(7.5).fillColor(MUTED);
    doc.text(pdfText(`Vérifiable sur ${input.verificationUrl}`), qrX - 46, 736, {
      width: QR_SIZE + 92,
      align: 'center',
      lineGap: 2,
    });

    // Pied : numéro, clé, empreinte.
    doc
      .lineWidth(0.5)
      .strokeColor(BORDER)
      .moveTo(70, 770)
      .lineTo(WIDTH - 70, 770)
      .stroke();
    doc.font('Helvetica').fontSize(7).fillColor(MUTED);
    doc.text(
      pdfText(
        `N° ${input.certificateNumber} · Document signé électroniquement (Ed25519) · Clé publique : ${input.keyFingerprint}`,
      ),
      70,
      778,
      { width: WIDTH - 140, align: 'center' },
    );
    doc.text(pdfText(`Empreinte du contenu signé (SHA-256) : ${input.contentHash}`), 70, 790, {
      width: WIDTH - 140,
      align: 'center',
    });
  }, `${input.docTitle} ${input.certificateNumber}`);
}

// ---------------------------------------------------------------------------
// Convocation
// ---------------------------------------------------------------------------

export interface ConvocationPdfInput {
  convocationNumber: string;
  examTitle: string;
  programTitle: string;
  sessionAt: Date;
  durationMinutes: number;
  locationCampus: string;
  roomNumber: string;
  supervisorName: string;
  candidate: { name: string; email: string };
  arrivalMinutes: number;
  /** Adresse de l'espace personnel, où le candidat retrouve sa convocation. */
  accountUrl: string;
  settings: Settings;
}

export function renderConvocationPdf(input: ConvocationPdfInput): Promise<Buffer> {
  return build((doc) => {
    doc.info.Subject = pdfText(`Convocation à l’examen — ${input.candidate.name}`);
    header(doc, input.settings, 'Convocation à l’examen', input.convocationNumber);
    let y = 124;
    y = twoColumns(
      doc,
      [
        ['Convocation numéro', input.convocationNumber],
        ['Examen', input.examTitle],
        ['Formation', input.programTitle],
      ],
      [
        ['Candidat', input.candidate.name],
        ['Adresse e-mail', input.candidate.email],
      ],
      ['Épreuve', 'Candidat'],
      y,
    );
    y += 24;
    y = infoBlock(
      doc,
      [
        ['Date', formatLongDate(input.sessionAt)],
        ['Heure de début', formatClockTime(input.sessionAt)],
        ['Durée', `${input.durationMinutes} minutes`],
        ['Campus', input.locationCampus],
        ['Salle', input.roomNumber || '—'],
        ['Surveillant', input.supervisorName],
      ],
      y,
      { title: 'Date et lieu' },
    );
    y += 22;
    doc.font('Helvetica-Bold').fontSize(10).fillColor(GREEN);
    doc.text('CONSIGNES', MARGIN, y, { width: CONTENT_WIDTH });
    doc.font('Helvetica').fontSize(10).fillColor(TEXT);
    const instructions = [
      `Présentez-vous ${input.arrivalMinutes} minutes avant le début de l’épreuve.`,
      'Munissez-vous d’une pièce d’identité en cours de validité et de cette convocation, imprimée ou sur votre téléphone.',
      'Cette convocation est nominative : elle ne peut être cédée ni échangée.',
      'Les consignes de l’établissement sur les objets autorisés en salle s’appliquent.',
    ];
    y += 18;
    for (const instruction of instructions) {
      doc.text(`•  ${pdfText(instruction)}`, MARGIN, y, { width: CONTENT_WIDTH, lineGap: 3 });
      y += doc.heightOfString(pdfText(instruction), { width: CONTENT_WIDTH - 12, lineGap: 3 }) + 6;
    }
    y += 10;
    const phone = input.settings.contactPhone ? ` ou au ${input.settings.contactPhone}` : '';
    doc.font('Helvetica').fontSize(9.5).fillColor(MUTED);
    const help = `En cas d’empêchement, prévenez la scolarité avant l’épreuve : ${input.settings.contactEmail}${phone}.`;
    doc.text(pdfText(help), MARGIN, y, { width: CONTENT_WIDTH, lineGap: 3 });
    signOff(doc, [
      `Convocation ${input.convocationNumber} — émise le ${formatLongDate(new Date())}.`,
      `Retrouvez-la dans votre espace personnel : ${pdfText(input.accountUrl)}`,
    ]);
  }, `Convocation ${input.convocationNumber}`);
}

// ---------------------------------------------------------------------------
// Feuille d'émargement
// ---------------------------------------------------------------------------

export interface AttendanceSheetRow {
  convocationNumber: string;
  name: string;
}

export interface AttendanceSheetPdfInput {
  sessionTitle: string;
  programTitle: string;
  sessionAt: Date;
  durationMinutes: number;
  locationCampus: string;
  roomNumber: string;
  supervisorName: string;
  rows: AttendanceSheetRow[];
  /** Nom du membre de l'équipe qui édite la feuille. */
  issuedBy: string;
  settings: Settings;
}

const SHEET_ROW_HEIGHT = 27;
const SHEET_COLUMNS = { number: 22, convocation: 92, name: 181, signature: 116 };
const SHEET_PRESENCE_WIDTH = CONTENT_WIDTH - Object.values(SHEET_COLUMNS).reduce((sum, width) => sum + width, 0);
const SHEET_HEADERS = ['N°', 'CONVOCATION', 'NOM ET PRÉNOMS', 'SIGNATURE', 'PRÉSENT', 'ABSENT'];

/** Colonnes du tableau : en-têtes et cases de présence comprises. */
function sheetColumns(): Array<{ x: number; width: number; label: string }> {
  const widths = [...Object.values(SHEET_COLUMNS), SHEET_PRESENCE_WIDTH / 2, SHEET_PRESENCE_WIDTH / 2];
  let x = MARGIN;
  return widths.map((width, index) => {
    const column = { x, width, label: SHEET_HEADERS[index]! };
    x += width;
    return column;
  });
}

/** Case à cocher dessinée (les polices standard n'ont pas de case à cocher). */
function checkBox(doc: Doc, x: number, y: number): void {
  doc.lineWidth(0.7).strokeColor(TEXT).rect(x, y, 9, 9).stroke();
}

/** Ligne d'en-tête du tableau, renvoyée pour être reproduite en haut de chaque page. */
function sheetTableHead(doc: Doc, y: number): number {
  const columns = sheetColumns();
  doc.rect(MARGIN, y, CONTENT_WIDTH, 22).fill(GREEN);
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#FFFFFF');
  for (const column of columns) doc.text(column.label, column.x + 6, y + 7.5, { width: column.width - 12 });
  return y + 22;
}

export function renderAttendanceSheetPdf(input: AttendanceSheetPdfInput): Promise<Buffer> {
  return build((doc) => {
    doc.info.Subject = pdfText(`Feuille d’émargement — ${input.sessionTitle}`);
    const reference = `Session du ${formatLongDateTime(input.sessionAt)}`;
    const openPage = (first: boolean): number => {
      if (!first) doc.addPage();
      header(doc, input.settings, 'Feuille d’émargement', reference);
      return 124;
    };
    let y = openPage(true);
    y = twoColumns(
      doc,
      [
        ['Examen', input.sessionTitle],
        ['Formation', input.programTitle],
        ['Début', formatLongDateTime(input.sessionAt)],
        ['Durée', `${input.durationMinutes} minutes`],
      ],
      [
        ['Campus', input.locationCampus],
        ['Salle', input.roomNumber || '—'],
        ['Surveillant', input.supervisorName],
        ['Inscrits', String(input.rows.length)],
      ],
      ['Épreuve', 'Lieu et encadrement'],
      y,
    );
    y += 22;

    const pageBottom = doc.page.height - MARGIN - 96;
    const columns = sheetColumns();
    let index = 0;
    while (index < input.rows.length) {
      y = sheetTableHead(doc, y);
      while (index < input.rows.length && y + SHEET_ROW_HEIGHT <= pageBottom) {
        const row = input.rows[index]!;
        doc.lineWidth(0.5).strokeColor(BORDER);
        doc.rect(MARGIN, y, CONTENT_WIDTH, SHEET_ROW_HEIGHT).stroke();
        for (const column of columns.slice(1)) {
          doc
            .moveTo(column.x, y)
            .lineTo(column.x, y + SHEET_ROW_HEIGHT)
            .stroke();
        }
        doc.font('Helvetica').fontSize(9).fillColor(TEXT);
        const cells = [String(index + 1), row.convocationNumber, row.name];
        columns.slice(0, 3).forEach((column, cell) => {
          doc.text(pdfText(cells[cell] ?? ''), column.x + 6, y + 8, { width: column.width - 12, ellipsis: true });
        });
        // Une case par colonne : présent, absent.
        checkBox(doc, columns[4]!.x + 9, y + 9);
        checkBox(doc, columns[5]!.x + 9, y + 9);
        y += SHEET_ROW_HEIGHT;
        index += 1;
      }
      if (index < input.rows.length) y = openPage(false);
    }
    if (input.rows.length === 0) {
      y = sheetTableHead(doc, y);
      doc.font('Helvetica-Oblique').fontSize(9.5).fillColor(MUTED);
      doc.text('Aucun inscrit à cette session.', MARGIN + 6, y + 10, { width: CONTENT_WIDTH - 12 });
      y += SHEET_ROW_HEIGHT;
    }

    // Bilan et signature du surveillant, en bas de la dernière page.
    if (y > pageBottom - 86) y = openPage(false);
    y += 26;
    doc.lineWidth(0.8).strokeColor(TEXT);
    doc.rect(MARGIN, y, 150, 24).stroke();
    doc.rect(MARGIN + 220, y, 150, 24).stroke();
    doc.font('Helvetica').fontSize(9).fillColor(MUTED);
    doc.text('Nombre de présents', MARGIN, y + 30, { width: 150 });
    doc.text('Nombre d’absents', MARGIN + 220, y + 30, { width: 150 });
    y += 66;
    doc
      .lineWidth(0.8)
      .moveTo(MARGIN, y)
      .lineTo(MARGIN + 260, y)
      .stroke();
    doc.text('Nom, qualité et signature du surveillant', MARGIN, y + 6, { width: 260 });

    signOff(doc, [
      `${input.settings.organizationName} — feuille d’émargement, session du ${formatLongDateTime(input.sessionAt)}.`,
      `Éditée le ${formatLongDate(new Date())} par ${pdfText(input.issuedBy)} — à conserver avec les copies.`,
    ]);
  }, `Feuille d’émargement — ${input.sessionTitle}`);
}
