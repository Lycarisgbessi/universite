import { useEffect, useState } from 'react';
import { KeyRound, MailCheck, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useSession } from '../lib/session';
import { validateInternationalPhone, validatePasswordPolicy } from '../lib/academicRules';

interface AuthViewProps {
  onSuccess: () => void;
}

type AuthTab = 'login' | 'register' | 'forgot';

export function AuthView({ onSuccess }: AuthViewProps) {
  const { refresh } = useSession();
  const [tab, setTab] = useState<AuthTab>('login');
  const [step, setStep] = useState<'credentials' | 'otp' | 'reset_confirm'>('credentials');
  // Les comptes de démonstration ne sont montrés qu'en mode démonstration : en production,
  // la page de connexion ne divulgue aucune adresse existante.
  const [modeDemo, setModeDemo] = useState(false);

  useEffect(() => {
    fetch('/api/health/live')
      .then((r) => (r.ok ? r.json() : { mode: 'production' }))
      .then((infos: { mode?: string }) => setModeDemo(infos.mode === 'demo'))
      .catch(() => setModeDemo(false));
  }, []);

  // Login fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Register fields
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('+224622451890');
  const [accountIntent, setAccountIntent] = useState<'student' | 'auditor'>('student');
  const [consentRgpd, setConsentRgpd] = useState(false);

  // OTP state
  const [otpCode, setOtpCode] = useState('');
  const [otpPurpose, setOtpPurpose] = useState<'register' | 'login_2fa' | 'password_reset'>('login_2fa');
  const [sandboxPreview, setSandboxPreview] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const resetMessages = () => {
    setError(null);
    setInfoMsg(null);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      const res = await apiRequest<{
        purpose: 'login_2fa' | 'register';
        demoOtpCode?: string;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setEmail(email);
      setOtpPurpose(res.purpose);
      setSandboxPreview(res.demoOtpCode || null);
      setInfoMsg(
        res.demoOtpCode
          ? 'Mode démonstration : votre code de vérification est affiché ci-dessous.'
          : 'Un code à usage unique vient de partir à votre adresse e-mail.',
      );
      setStep('otp');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Échec de connexion.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (!validateInternationalPhone(phone)) {
      setError('Numéro de téléphone invalide. Exemple Guinée : +224622451890');
      return;
    }
    const pwdCheck = validatePasswordPolicy(password);
    if (!pwdCheck.valid) {
      setError(pwdCheck.errors.join(' '));
      return;
    }
    if (!consentRgpd) {
      setError('Veuillez accepter le recueil de consentement RGPD et le contrôle d’assiduité webcam.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ demoOtpCode?: string }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          firstName,
          lastName,
          phone,
          email,
          password,
          accountIntent,
          consentWebcamRgpd: consentRgpd,
        }),
      });
      setEmail(email);
      setOtpPurpose('register');
      setSandboxPreview(res.demoOtpCode || null);
      setInfoMsg(
        res.demoOtpCode
          ? 'Mode démonstration : votre code d’activation est affiché ci-dessous.'
          : 'Compte créé : un code d’activation part à votre adresse e-mail.',
      );
      setStep('otp');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la création du compte.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      await apiRequest('/api/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ email, code: otpCode.trim(), purpose: otpPurpose }),
      });
      // La session est ouverte par cookie : on la lit pour le profil et le jeton CSRF.
      const user = await refresh();
      if (!user) throw new Error('Session non ouverte : réessayez.');
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Code invalide ou expiré.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    resetMessages();
    setLoading(true);
    try {
      const res = await apiRequest<{ demoOtpCode?: string }>('/api/auth/resend-otp', {
        method: 'POST',
        body: JSON.stringify({ email, purpose: otpPurpose }),
      });
      setSandboxPreview(res.demoOtpCode || null);
      setInfoMsg(res.demoOtpCode ? 'Nouveau code (démonstration) affiché ci-dessous.' : 'Nouveau code envoyé par e-mail.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de renvoyer un code.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      const res = await apiRequest<{ demoOtpCode?: string; message?: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setOtpPurpose('password_reset');
      setSandboxPreview(res.demoOtpCode || null);
      setInfoMsg(res.message ?? 'Si un compte existe à cette adresse, un code de récupération y est parti.');
      setStep('reset_confirm');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la demande.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    const pwdCheck = validatePasswordPolicy(newPassword);
    if (!pwdCheck.valid) {
      setError(pwdCheck.errors.join(' '));
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ email, code: otpCode.trim(), newPassword }),
      });
      setTab('login');
      setStep('credentials');
      setOtpCode('');
      setPassword('');
      setNewPassword('');
      setSandboxPreview(null);
      setInfoMsg(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de réinitialiser le mot de passe.');
    } finally {
      setLoading(false);
    }
  };

  const fillDemo = (demoEmail: string) => {
    resetMessages();
    setTab('login');
    setStep('credentials');
    setEmail(demoEmail);
    setPassword('Valmont!Demo#2026');
  };

  return (
    <div className="max-w-[1280px] mx-auto px-6 py-12 grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
      {/* Left Institutional Security Explanation */}
      <div className="lg:col-span-5 space-y-6">
        <p className="text-xs font-medium text-[#114B36]">
          Authentification stricte sans tiers externe
        </p>
        <h1 className="font-academic text-4xl font-semibold text-slate-900 text-balance">
          Accédez à votre espace académique sécurisé.
        </h1>
        <p className="text-sm text-slate-600 leading-relaxed">
          Conformément aux exigences universitaires, l’accès s’effectue exclusivement par adresse e-mail et mot de
          passe robuste, complété par un double facteur obligatoire à six chiffres envoyé par e-mail via Resend.
        </p>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs text-slate-600">
          <p className="font-semibold text-slate-900">Garanties de protection du compte</p>
          <p>• Politique stricte : 12 caractères minimum (majuscules, minuscules, chiffres et spéciaux).</p>
          <p>• Code 2FA à usage unique valable 10 minutes (3 régénérations max par tranche de 15 minutes).</p>
          <p>• Verrouillage temporaire progressif après 5 échecs consécutifs et révocation des sessions actives.</p>
        </div>

        {/* Demo Quick-Fill for Evaluation (still enforces full 2FA flow!) */}
        {modeDemo && (
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-5 space-y-3">
          <p className="text-xs font-semibold text-slate-900">Comptes de démonstration (2FA requis à l’étape suivante)</p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => fillDemo('mariama.etudiante@exemple.gn')}
              className="px-3 py-2 text-left text-xs bg-white border border-slate-200 rounded hover:border-[#114B36] cursor-pointer"
            >
              <span className="font-semibold block text-slate-900">Étudiante admise (Conakry)</span>
              <span className="text-slate-500 truncate block">mariama.etudiante@exemple.gn</span>
            </button>
            <button
              type="button"
              onClick={() => fillDemo('aminata.auditrice@exemple.gn')}
              className="px-3 py-2 text-left text-xs bg-white border border-slate-200 rounded hover:border-[#114B36] cursor-pointer"
            >
              <span className="font-semibold block text-slate-900">Auditrice (Atelier comptable)</span>
              <span className="text-slate-500 truncate block">aminata.auditrice@exemple.gn</span>
            </button>
            <button
              type="button"
              onClick={() => fillDemo('o.kaba@universite-valmont.edu')}
              className="px-3 py-2 text-left text-xs bg-white border border-slate-200 rounded hover:border-[#114B36] cursor-pointer"
            >
              <span className="font-semibold block text-slate-900">Enseignant</span>
              <span className="text-slate-500 truncate block">o.kaba@universite-valmont.edu</span>
            </button>
            <button
              type="button"
              onClick={() => fillDemo('admin@universite-valmont.edu')}
              className="px-3 py-2 text-left text-xs bg-white border border-slate-200 rounded hover:border-[#114B36] cursor-pointer"
            >
              <span className="font-semibold block text-slate-900">Administration</span>
              <span className="text-slate-500 truncate block">admin@universite-valmont.edu</span>
            </button>
          </div>
        </div>
        )}
      </div>

      {/* Right Interactive Auth Card */}
      <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-6 sm:p-8 space-y-6">
        {step === 'credentials' && (
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200 w-fit">
            <button
              type="button"
              onClick={() => {
                setTab('login');
                resetMessages();
              }}
              className={`px-4 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                tab === 'login' ? 'bg-white text-[#114B36] shadow-xs' : 'text-slate-600'
              }`}
            >
              Connexion
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('register');
                resetMessages();
              }}
              className={`px-4 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                tab === 'register' ? 'bg-white text-[#114B36] shadow-xs' : 'text-slate-600'
              }`}
            >
              Créer un compte
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('forgot');
                resetMessages();
              }}
              className={`px-4 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                tab === 'forgot' ? 'bg-white text-[#114B36] shadow-xs' : 'text-slate-600'
              }`}
            >
              Mot de passe oublié
            </button>
          </div>
        )}

        {error && (
          <div role="alert" className="p-3.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {infoMsg && (
          <div role="status" className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-800 flex items-start gap-2">
            <MailCheck className="w-4 h-4 text-[#114B36] shrink-0 mt-0.5" />
            <span>{infoMsg}</span>
          </div>
        )}

        {/* Sandbox transactional email preview when RESEND_API_KEY is not configured */}
        {sandboxPreview && (step === 'otp' || step === 'reset_confirm') && (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-md space-y-1">
            <p className="text-xs font-semibold text-amber-900">
              Copie du courriel transactionnel envoyé (mode aperçu Resend sans clé API)
            </p>
            <p className="text-xs text-amber-800">
              Destinataire : <span className="font-medium">{email}</span> — Code à 6 chiffres :{' '}
              <button
                type="button"
                onClick={() => setOtpCode(sandboxPreview)}
                className="font-mono-tabular font-bold underline cursor-pointer ml-1"
              >
                {sandboxPreview}
              </button>
            </p>
          </div>
        )}

        {step === 'otp' ? (
          <form onSubmit={handleVerifyOtp} className="space-y-5">
            <div className="space-y-1">
              <h2 className="font-academic text-2xl font-semibold text-slate-900">
                Vérification par code e-mail (2FA)
              </h2>
              <p className="text-xs text-slate-600">
                Saisissez le code à 6 chiffres envoyé à <strong>{email}</strong> (validité : 10 minutes).
              </p>
            </div>

            <div>
              <label htmlFor="otp-code" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Code à 6 chiffres
              </label>
              <input
                id="otp-code"
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                className="w-full px-4 py-3 text-center font-mono-tabular text-2xl tracking-[0.4em] border border-slate-300 rounded-md focus:outline-none focus:border-[#114B36]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setStep('credentials');
                  setOtpCode('');
                  setSandboxPreview(null);
                  resetMessages();
                }}
                className="text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Modifier l’adresse e-mail
              </button>
              <button
                type="button"
                onClick={handleResendOtp}
                disabled={loading}
                className="text-xs font-semibold text-[#114B36] hover:underline cursor-pointer disabled:opacity-50"
              >
                Renvoyer un code
              </button>
            </div>

            <button
              type="submit"
              disabled={loading || otpCode.length !== 6}
              className="w-full py-3 bg-[#114B36] hover:bg-[#0B3526] text-white text-sm font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-50"
            >
              {loading ? 'Vérification…' : 'Valider le code et ouvrir la session'}
            </button>
          </form>
        ) : step === 'reset_confirm' ? (
          <form onSubmit={handleResetConfirm} className="space-y-4">
            <h2 className="font-academic text-2xl font-semibold text-slate-900">
              Définir un nouveau mot de passe
            </h2>
            <div>
              <label htmlFor="reset-otp" className="block text-xs font-semibold text-slate-700 mb-1">
                Code reçu par e-mail (6 chiffres)
              </label>
              <input
                id="reset-otp"
                type="text"
                required
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                className="w-full px-3.5 py-2.5 text-sm font-mono-tabular border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label htmlFor="reset-new-pwd" className="block text-xs font-semibold text-slate-700 mb-1">
                Nouveau mot de passe (12 caractères min., maj., min., chiffre, spécial)
              </label>
              <input
                id="reset-new-pwd"
                type="password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 bg-[#114B36] hover:bg-[#0B3526] text-white text-sm font-semibold rounded-md cursor-pointer"
            >
              Enregistrer le nouveau mot de passe
            </button>
          </form>
        ) : tab === 'login' ? (
          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <h2 className="font-academic text-2xl font-semibold text-slate-900">Connexion par e-mail</h2>
            <div>
              <label htmlFor="login-email" className="block text-xs font-semibold text-slate-700 mb-1">
                Adresse e-mail universitaire ou personnelle
              </label>
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nom@domaine.edu"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-[#114B36]"
              />
            </div>
            <div>
              <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700 mb-1">
                Mot de passe
              </label>
              <input
                id="login-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-[#114B36]"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 bg-[#114B36] hover:bg-[#0B3526] text-white text-sm font-semibold rounded-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <KeyRound className="w-4 h-4" />
              {loading ? 'Envoi du code 2FA…' : 'Continuer et recevoir le code 2FA'}
            </button>
          </form>
        ) : tab === 'register' ? (
          <form onSubmit={handleRegisterSubmit} className="space-y-4">
            <h2 className="font-academic text-2xl font-semibold text-slate-900">Création de compte</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="reg-first" className="block text-xs font-semibold text-slate-700 mb-1">
                  Prénom
                </label>
                <input
                  id="reg-first"
                  type="text"
                  required
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="reg-last" className="block text-xs font-semibold text-slate-700 mb-1">
                  Nom
                </label>
                <input
                  id="reg-last"
                  type="text"
                  required
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="reg-phone" className="block text-xs font-semibold text-slate-700 mb-1">
                  Téléphone (format international)
                </label>
                <input
                  id="reg-phone"
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+224 622 45 18 90"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="reg-intent" className="block text-xs font-semibold text-slate-700 mb-1">
                  Parcours souhaité
                </label>
                <select
                  id="reg-intent"
                  value={accountIntent}
                  onChange={(e) => setAccountIntent(e.target.value as 'student' | 'auditor')}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="student">Étudiant (Cursus diplômant)</option>
                  <option value="auditor">Auditeur (Formation ponctuelle)</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="reg-email" className="block text-xs font-semibold text-slate-700 mb-1">
                Adresse e-mail
              </label>
              <input
                id="reg-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label htmlFor="reg-pwd" className="block text-xs font-semibold text-slate-700 mb-1">
                Mot de passe (12 car. min., majuscule, minuscule, chiffre, caractère spécial)
              </label>
              <input
                id="reg-pwd"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={consentRgpd}
                onChange={(e) => setConsentRgpd(e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-[#114B36]"
              />
              <span>
                J’accepte explicitement la collecte sécurisée de mon image par webcam pour le contrôle d’assiduité et le
                traitement de mes données conformément au RGPD et aux réglementations académiques locales.
              </span>
            </label>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 bg-[#114B36] hover:bg-[#0B3526] text-white text-sm font-semibold rounded-md cursor-pointer disabled:opacity-50"
            >
              {loading ? 'Création et envoi du code…' : 'Créer le compte et vérifier par e-mail'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleForgotSubmit} className="space-y-4">
            <h2 className="font-academic text-2xl font-semibold text-slate-900">Récupération de mot de passe</h2>
            <div>
              <label htmlFor="forgot-email" className="block text-xs font-semibold text-slate-700 mb-1">
                Adresse e-mail associée au compte
              </label>
              <input
                id="forgot-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 bg-[#114B36] hover:bg-[#0B3526] text-white text-sm font-semibold rounded-md cursor-pointer"
            >
              Envoyer un code de récupération
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
