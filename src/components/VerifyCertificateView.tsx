import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Award, CheckCircle2, Printer, Search, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { CertificateVerificationDto } from '../../shared/api/exams.ts';

interface VerifyCertificateViewProps {
  initialCode?: string;
}

export function VerifyCertificateView({ initialCode = '' }: VerifyCertificateViewProps) {
  const [codeInput, setCodeInput] = useState(initialCode);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<CertificateVerificationDto | { error: string } | null>(null);
  const [qrSvgUrl, setQrSvgUrl] = useState<string>('');
  // L'exemple proposé au visiteur sort du registre réel : plus jamais une référence muette.
  const [exemple, setExemple] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ reference: string | null }>('/api/verify/exemple')
      .then((res) => setExemple(res.reference))
      .catch(() => setExemple(null));
  }, []);

  const runVerification = async (targetCode: string) => {
    const clean = targetCode.trim().toUpperCase();
    if (!clean) return;
    setLoading(true);
    setResult(null);
    try {
      const res = await apiRequest<CertificateVerificationDto>(`/api/verify/${encodeURIComponent(clean)}`);
      setResult(res);
      const number = res.certificate?.certificateNumber ?? '';
      const verifyUrl = `${window.location.origin}/verifier?code=${encodeURIComponent(number)}`;
      const dataUrl = await QRCode.toDataURL(verifyUrl, {
        width: 148,
        margin: 1,
        color: { dark: '#114B36', light: '#FFFFFF' },
      });
      setQrSvgUrl(dataUrl);
    } catch (err) {
      setResult({
        error: err instanceof Error ? err.message : 'Aucun document ne correspond à ce code.',
      });
      setQrSvgUrl('');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialCode) {
      setCodeInput(initialCode);
      void runVerification(initialCode);
    }
  }, [initialCode]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runVerification(codeInput);
  };

  const docTypeLabel = (t: string) => {
    if (t === 'diplome') return 'Diplôme Universitaire';
    if (t === 'attestation_assiduite') return 'Attestation d’Assiduité Vérifiée';
    return 'Certificat Universitaire de Formation';
  };

  return (
    <div className="max-w-[1040px] mx-auto px-6 py-12 space-y-10">
      <div className="space-y-3 border-b border-slate-200 pb-6 no-print">
        <p className="text-xs font-medium text-[#114B36]">
          Registre public anti-fraude
        </p>
        <h1 className="font-academic text-4xl font-semibold text-slate-900">
          Vérifier l’authenticité d’un certificat ou diplôme
        </h1>
        <p className="text-sm text-slate-600 max-w-2xl">
          Saisissez le numéro unique figurant sur le document ou scannez son QR code pour confirmer sa validité
          académique et sa signature électronique auprès de l’Université Valmont.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4 no-print">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="flex-1 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="verify-code" className="sr-only">
              Numéro du certificat
            </label>
            <input
              id="verify-code"
              type="text"
              required
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder="Ex. VAL-2026-FIN-00418"
              className="w-full pl-10 pr-4 py-2.5 text-sm font-mono-tabular uppercase border border-slate-300 rounded-md focus:outline-none focus:border-[#114B36]"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="px-6 py-2.5 bg-[#114B36] hover:bg-[#0B3526] text-white text-sm font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {loading ? 'Vérification…' : 'Vérifier l’authenticité'}
          </button>
        </div>
        {exemple && (
          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
            <span>Exemple vérifiable :</span>
            <button
              type="button"
              onClick={() => {
                setCodeInput(exemple);
                void runVerification(exemple);
              }}
              className="font-mono-tabular font-semibold text-[#114B36] underline cursor-pointer"
            >
              {exemple}
            </button>
          </div>
        )}
      </form>

      {result && 'error' in result && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-6 flex items-start gap-3 text-red-900">
          <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold">Document non reconnu</p>
            <p className="text-xs mt-1">{result.error}</p>
          </div>
        </div>
      )}

      {result && !('error' in result) && result.status !== 'valid' && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-6 flex items-start gap-3 text-red-900">
          <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold">
              {result.status === 'revoked' ? 'Document retiré : il n’est plus en vigueur' : 'Authenticité non confirmée'}
            </p>
            <p className="text-xs mt-1">
              {result.status === 'revoked'
                ? 'Ce document figure au registre mais a été retiré par l’administration : il ne certifie plus rien.'
                : 'Le contenu enregistré ne vérifie plus contre la clé de signature de l’établissement. Contactez la scolarité.'}
            </p>
          </div>
        </div>
      )}

      {result && !('error' in result) && result.status === 'valid' && result.certificate && result.payload && result.signature && (
        <div className="space-y-6">
          <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4 no-print">
            <div className="flex items-center gap-2.5 text-emerald-900">
              <CheckCircle2 className="w-5 h-5 text-emerald-700" />
              <span className="text-sm font-semibold">
                Authenticité confirmée · Document valide et signé cryptographiquement
              </span>
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-white border border-emerald-300 text-emerald-900 rounded-md hover:bg-emerald-100/50 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              Imprimer / Enregistrer en PDF
            </button>
          </div>

          {/* Official Printable Certificate Document */}
          <article className="bg-white border-2 border-[#114B36] rounded-lg overflow-hidden shadow-xs">
            <div className="h-1 w-full grid grid-cols-3" aria-hidden="true">
              <div className="bg-[#A82820]" />
              <div className="bg-[#C48B1A]" />
              <div className="bg-[#114B36]" />
            </div>
            <div className="p-8 sm:p-12 space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-6 border-b border-slate-200 pb-6">
              <div>
                <p className="text-xs font-semibold tracking-wide text-[#114B36]">
                  Université Valmont · Campus Numérique Guinée · Rectorat
                </p>
                <h2 className="font-academic text-3xl sm:text-4xl font-semibold text-slate-900 mt-2">
                  {docTypeLabel(result.certificate.docType)}
                </h2>
              </div>
              <Award className="w-10 h-10 text-amber-700 shrink-0" />
            </div>

            <div className="space-y-4">
              {result.certificate.holderName ? (
                <>
                  <p className="text-sm text-slate-600">Il est officiellement attesté que</p>
                  <p className="font-academic text-3xl font-semibold text-[#114B36]">
                    {result.certificate.holderName}
                  </p>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    a satisfait aux exigences théoriques en ligne, au contrôle d’assiduité supervisé et à l’évaluation
                    présentielle du programme :
                  </p>
                  <p className="text-lg font-semibold text-slate-900">
                    {result.payload.program.title} ({result.payload.program.code})
                  </p>
                </>
              ) : (
                <>
                  <p className="text-sm text-slate-600">
                    Le document n° <span className="font-mono-tabular font-semibold">{result.certificate.certificateNumber}</span>{' '}
                    existe au registre, est authentique et en vigueur.
                  </p>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    Formation : <span className="font-semibold text-slate-900">{result.payload.program.title}</span>.
                    Le nom de sa titulaire et ses résultats ne s’affichent qu’avec le code complet imprimé sur le
                    document (numéro suivi du suffixe de vérification) : ce dernier protège les données personnelles.
                  </p>
                </>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 py-5 border-y border-slate-200 text-sm">
              <div>
                <p className="text-xs text-slate-500">Numéro unique</p>
                <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                  {result.certificate.certificateNumber}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Mention obtenue</p>
                <p className="font-semibold text-slate-900 mt-0.5">{result.certificate.mention || 'Validé'}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Volume horaire</p>
                <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                  {result.certificate.totalHours} heures
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Assiduité webcam vérifiée</p>
                <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                  {result.certificate.attendanceRate}%
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6">
              <div className="space-y-1.5 text-xs text-slate-500">
                <p>
                  Délivré le{' '}
                  <span className="font-medium text-slate-800">
                    {new Date(result.certificate.issuedAt).toLocaleDateString('fr-FR', {
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                    })}
                  </span>
                </p>
                <p>
                  Signature électronique Ed25519 (base 64) :{' '}
                  <span className="font-mono-tabular text-slate-700 break-all">{result.signature.slice(0, 43)}…</span>
                </p>
              </div>
              {qrSvgUrl && (
                <div className="flex flex-col items-center gap-1">
                  <img
                    src={qrSvgUrl}
                    alt={`QR Code de vérification pour ${result.certificate.certificateNumber}`}
                    className="w-28 h-28 border border-slate-200 p-1 rounded bg-white"
                  />
                  <span className="font-mono-tabular text-[10px] text-slate-500">Vérification publique</span>
                </div>
              )}
            </div>
            </div>
          </article>
        </div>
      )}
    </div>
  );
}
