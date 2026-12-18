import type { DashboardDto } from '../../shared/api/admin.ts';
import { formatCurrencyGnf } from '../../shared/academicRules.ts';
import type { Settings } from '../../shared/settings.ts';
import { build, formatLongDateTime, header, infoBlock, paragraph, signOff } from './pdf.ts';

/**
 * Synthèse du tableau de bord au format PDF : la même photographie que l'écran, datée,
 * prête à être jointe à un compte rendu. Les chiffres valent à la minute où ils ont été établis.
 */

const gnf = (amount: number): string => formatCurrencyGnf(amount);

export async function renderDashboardPdf(input: {
  dashboard: DashboardDto;
  viewerName: string;
  settings: Settings;
}): Promise<Buffer> {
  const { dashboard: view, settings } = input;
  return build((doc) => {
    header(doc, settings, 'Tableau de bord', formatLongDateTime(view.generatedAt));
    paragraph(
      doc,
      `Synthèse de la plateforme, arrêtée au ${formatLongDateTime(view.generatedAt)} — établie pour ${input.viewerName}.`,
      122,
      { size: 9.5 },
    );

    let y = 160;
    const revenue: Array<[string, string]> =
      view.revenue.paymentsCount > 0 || view.revenue.totalGnf > 0
        ? [
            ['Encaissé au total', gnf(view.revenue.totalGnf)],
            ['Encaissé ce mois', gnf(view.revenue.monthGnf)],
            ['Encaissements', `${view.revenue.paymentsCount}`],
            ['Commandes en attente', `${view.revenue.pendingOrders}`],
            ['Justificatifs à examiner', `${view.revenue.proofsToReview}`],
            ...view.revenue.byMethod.map(
              (line) => [`    ${line.method}`, `${line.count} — ${gnf(line.totalGnf)}`] as [string, string],
            ),
          ]
        : [['Encaissements', 'Données réservées au service financier.']];
    y = infoBlock(doc, revenue, y, { title: 'Revenus' });

    const enrollments: Array<[string, string]> =
      view.enrollments.active > 0 || view.enrollments.byProgram.length > 0
        ? [
            ['Inscriptions actives', `${view.enrollments.active}`],
            ['Terminées', `${view.enrollments.completed}`],
            ['Voie d’audit', `${view.enrollments.auditors}`],
            ['Accès suspendus (paiement)', `${view.enrollments.blockedPayment}`],
            ['Progression moyenne', `${view.enrollments.averageProgressPercent} %`],
            ...view.enrollments.byProgram
              .slice(0, 8)
              .map(
                (line) =>
                  [`    ${line.code}`, `${line.students} inscrits — ${line.averageProgressPercent} %`] as [
                    string,
                    string,
                  ],
              ),
          ]
        : [['Inscriptions', 'Données réservées à la direction pédagogique.']];
    y = infoBlock(doc, enrollments, y, { title: 'Inscriptions et progression' });

    y = infoBlock(
      doc,
      [
        ['Taux vérifié, tous suivis', `${view.attendance.averageVerifiedPercent} %`],
        ['Séances en cours', `${view.attendance.liveSessions}`],
        ['Contrôles en attente', `${view.attendance.pendingChallenges}`],
        ['Séances suspectes', `${view.attendance.flaggedSessions}`],
      ],
      y,
      { title: 'Assiduité vérifiée' },
    );

    infoBlock(
      doc,
      [
        ['Comptes actifs', `${view.activity.users}`],
        ['Comptes d’équipe', `${view.activity.staff}`],
        ['Nouveaux ce mois', `${view.activity.newThisMonth}`],
        ['Sessions d’examen à venir', `${view.activity.upcomingExamSessions}`],
        ['Copies attendues', `${view.activity.registrationsAwaitingGrade}`],
        ['Documents en vigueur', `${view.activity.certificatesIssued}`],
        ['E-mails en attente', `${view.activity.emailsQueued}`],
        ['E-mails en échec', `${view.activity.emailsFailed}`],
      ],
      y,
      { title: 'Activité' },
    );

    signOff(doc, [
      'Document interne établi automatiquement par la plateforme.',
      'Les chiffres ci-dessus valent à la minute où ils ont été établis.',
    ]);
  }, 'Tableau de bord');
}
