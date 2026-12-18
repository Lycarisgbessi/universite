import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../shared/settings.ts';
import { applyBrand, brand, brandSignature, resetBrand } from '../../server/lib/brand.ts';
import { buildOtpEmail, renderEmail } from '../../server/email/templates.ts';

/**
 * Le nom de l'établissement n'est écrit nulle part : il vient des réglages et se retrouve
 * dans tout ce qui quitte la plateforme (e-mails, documents).
 */

afterEach(() => {
  resetBrand();
});

const INSTITUTE = {
  organizationName: 'Institut Sangaran',
  organizationTagline: 'Centre de Conakry',
  contactEmail: 'contact@sangaran.gn',
};

describe('identité de l’établissement', () => {
  it('porte le nom et la mention des réglages dans l’en-tête et le pied de page', () => {
    applyBrand(INSTITUTE);
    const mail = renderEmail({ title: 'Objet', greetingName: 'Mariama', intro: 'Bonjour.' });
    expect(mail.htmlBody).toContain('INSTITUT SANGARAN');
    expect(mail.htmlBody).not.toContain('VALMONT');
    expect(mail.htmlBody).toContain('Institut Sangaran — Centre de Conakry. Si vous n’êtes pas à l’origine');
    // L'avertissement clôt aussi la version texte, en dernière ligne.
    const lines = mail.textBody.split('\n');
    expect(lines.at(-1)).toBe(
      'Institut Sangaran — Centre de Conakry. Si vous n’êtes pas à l’origine de ce message, contactez la scolarité.',
    );
    expect(brand()).toEqual({
      name: 'Institut Sangaran',
      tagline: 'Centre de Conakry',
      contactEmail: 'contact@sangaran.gn',
    });
  });

  it('signe du seul nom quand aucune mention n’est réglée', () => {
    applyBrand({ ...INSTITUTE, organizationTagline: '   ' });
    expect(brandSignature()).toBe('Institut Sangaran');
    expect(renderEmail({ title: 'Objet', greetingName: 'Mariama', intro: 'Bonjour.' }).textBody).toContain(
      'Institut Sangaran. Si vous n’êtes pas',
    );
  });

  it('échappe le nom dans le HTML', () => {
    applyBrand({ ...INSTITUTE, organizationName: '<b>Atelier</b> & Fils' });
    const mail = renderEmail({ title: 'Objet', greetingName: 'Mariama', intro: 'Bonjour.' });
    expect(mail.htmlBody).toContain('&lt;B&gt;ATELIER&lt;/B&gt; &amp; FILS');
    expect(mail.htmlBody).not.toContain('<b>Atelier</b>');
  });

  it('nomme l’établissement dans les messages à code, et décrit une invitation quand il y en a une', () => {
    applyBrand(INSTITUTE);
    const plain = buildOtpEmail({
      recipientName: 'Mariama Ba',
      code: '123456',
      purpose: 'password_reset',
      appUrl: 'https://exemple.gn',
    });
    expect(plain.subject).toBe('Récupération de votre mot de passe');
    expect(plain.textBody).toContain("aucun membre de l'équipe ne vous le demandera");
    expect(plain.textBody).toContain('Établissement : Institut Sangaran');

    const invitation = buildOtpEmail({
      recipientName: 'Mariama Ba',
      code: '654321',
      purpose: 'password_reset',
      appUrl: 'https://exemple.gn',
      invitation: { roleName: 'Enseignant' },
    });
    expect(invitation.subject).toBe('Votre compte Enseignant est créé : choisissez votre mot de passe');
    expect(invitation.textBody).toContain("L'administration vient d'ouvrir votre compte Enseignant.");
    expect(invitation.textBody).toContain('Votre code : 654321');
    expect(invitation.textBody).toContain('Rôle du compte : Enseignant');
    // Le code n'est jamais dans l'objet.
    expect(invitation.subject).not.toContain('654321');
  });

  it('revient aux valeurs par défaut', () => {
    applyBrand(INSTITUTE);
    resetBrand();
    expect(brand()).toEqual({
      name: DEFAULT_SETTINGS.organizationName,
      tagline: DEFAULT_SETTINGS.organizationTagline,
      contactEmail: DEFAULT_SETTINGS.contactEmail,
    });
  });
});
