import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { CreditCard, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';

/**
 * Page du prestataire de paiement simulé : l'utilisateur règle sa commande d'essai,
 * la plateforme reçoit la notification comme avec un vrai prestataire (webhook signé).
 */

interface SandboxSummary {
  publicId: string;
  amountGnf: number;
  currency: string;
  status: string;
  label: string;
  programTitle: string;
  merchantName: string;
  isTest: boolean;
}

export function SandboxPaymentView() {
  const { publicId } = useParams();
  const [summary, setSummary] = useState<SandboxSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paying, setPaying] = useState<'paid' | 'failed' | 'cancelled' | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);

  useEffect(() => {
    void apiRequest<SandboxSummary>(`/api/payments/sandbox/${publicId}`)
      .then(setSummary)
      .catch((err) => setError(err instanceof Error ? err.message : 'Paiement d’essai introuvable.'));
  }, [publicId]);

  const choose = async (chosen: 'paid' | 'failed' | 'cancelled'): Promise<void> => {
    setPaying(chosen);
    try {
      await apiRequest(`/api/payments/sandbox/${publicId}`, {
        method: 'POST',
        body: JSON.stringify({ outcome: chosen }),
      });
      setOutcome(chosen);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Le paiement d’essai a échoué.');
      setPaying(null);
    }
  };

  if (error) {
    return (
      <div className="max-w-[620px] mx-auto px-6 py-16 space-y-3 text-center">
        <h1 className="font-academic text-2xl font-semibold text-slate-900">Paiement indisponible</h1>
        <p className="text-sm text-red-700">{error}</p>
        <a href="/" className="text-sm text-[#114B36] underline">
          Retour au catalogue
        </a>
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="max-w-[620px] mx-auto px-6 py-16" aria-busy="true">
        <div className="h-64 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  if (outcome === 'paid') {
    return (
      <div className="max-w-[620px] mx-auto px-6 py-16 space-y-4 text-center">
        <ShieldCheck className="w-10 h-10 text-emerald-600 mx-auto" />
        <h1 className="font-academic text-2xl font-semibold text-slate-900">Paiement accepté</h1>
        <p className="text-sm text-slate-600">
          {summary.merchantName} a reçu {formatAmount(summary.amountGnf)} pour « {summary.label} ». Votre reçu et votre
          statut sont mis à jour dans votre espace personnel.
        </p>
        <a href="/espace-personnel" className="inline-block px-4 py-2 bg-[#114B36] text-white text-xs font-semibold rounded-md">
          Retourner à mon espace
        </a>
      </div>
    );
  }

  return (
    <div className="max-w-[620px] mx-auto px-6 py-12 space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <p className="text-xs font-semibold text-slate-500">{summary.merchantName}</p>
          {summary.isTest && (
            <span className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
              Paiement d’essai
            </span>
          )}
        </div>
        <div className="flex items-center justify-between">
          <span className="text-sm text-slate-600">{summary.label}</span>
          <span className="font-mono-tabular text-xl font-semibold text-slate-900">
            {formatAmount(summary.amountGnf)} {summary.currency}
          </span>
        </div>
        {error && (
          <div role="alert" className="bg-red-50 border border-red-200 text-red-900 rounded-md p-3 text-xs">
            {error}
          </div>
        )}
        {outcome === null && (
          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={paying !== null}
              onClick={() => void choose('paid')}
              className="w-full py-3 px-4 bg-[#114B36] hover:bg-[#0B3526] text-white text-sm font-semibold rounded-md cursor-pointer disabled:opacity-50"
            >
              {paying === 'paid' ? 'Traitement…' : 'Payer maintenant'}
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={paying !== null}
                onClick={() => void choose('failed')}
                className="w-full py-2 px-3 border border-slate-300 text-slate-700 text-xs font-semibold rounded-md cursor-pointer disabled:opacity-50"
              >
                Simuler un échec
              </button>
              <button
                type="button"
                disabled={paying !== null}
                onClick={() => void choose('cancelled')}
                className="w-full py-2 px-3 border border-slate-300 text-slate-700 text-xs font-semibold rounded-md cursor-pointer disabled:opacity-50"
              >
                Annuler
              </button>
            </div>
          </div>
        )}
        {outcome !== null && outcome !== 'paid' && (
          <div role="status" className="bg-amber-50 border border-amber-200 text-amber-900 rounded-md p-3 text-xs">
            {outcome === 'failed' ? 'Paiement refusé par le prestataire.' : 'Paiement annulé.'} Vous pouvez réessayer
            depuis votre espace personnel.
          </div>
        )}
      </div>
      <p className="text-center text-[11px] text-slate-500">
        <CreditCard className="inline w-3 h-3 mr-1" />
        Page tenue par le prestataire de paiement — la plateforme reçoit une notification signée, jamais les
        données de carte.
      </p>
    </div>
  );
}

function formatAmount(amount: number): string {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(amount);
}
