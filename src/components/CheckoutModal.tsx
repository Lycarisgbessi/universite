import { useState } from 'react';
import { CreditCard, Landmark, ShieldCheck, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatCurrencyGnf } from '../../shared/academicRules.ts';
import type { OrderDto } from '../../shared/api/payments.ts';

/**
 * Bandeau de règlement : l'utilisateur choisit le moyen et, pour les cursus, le plan ;
 * la commande est créée par le serveur, qui fixe seul le montant. En démonstration, la
 * carte mène à la page du prestataire simulé ; le virement affiche les coordonnées et la
 * référence à faire figurer sur le virement.
 */

export interface CheckoutContext {
  programId: number;
  programTitle: string;
  purpose: 'application_fee' | 'registration_fee' | 'tuition' | 'ponctuelle' | 'installment';
  /** Montant indicatif, pour l'affichage ; le montant réel vient de la commande. */
  amountGnf: number;
  defaultPhone?: string;
  /** Échéancier en trois tranches proposé (scolarité de cursus seulement). */
  installmentsAllowed?: boolean;
  /** Échéance précise visée (paiement d'une tranche depuis l'espace personnel). */
  installmentId?: number;
}

interface CheckoutModalProps {
  context: CheckoutContext;
  onClose: () => void;
  onConfirmPayment: (payload: {
    programId: number;
    purpose: CheckoutContext['purpose'];
    method: 'virement' | 'carte_bancaire';
    payerAccount?: string;
    paymentPlan: 'full' | 'installments';
    installmentId?: number;
  }) => Promise<{ order: OrderDto }>;
}

const METHODS: Array<{
  id: 'carte_bancaire' | 'virement';
  label: string;
  hint: string;
  icon: typeof CreditCard;
}> = [
  { id: 'carte_bancaire', label: 'Carte bancaire', hint: 'Visa / Mastercard — page sécurisée', icon: CreditCard },
  {
    id: 'virement',
    label: 'Virement bancaire',
    hint: 'Coordonnées et référence remises après la commande',
    icon: Landmark,
  },
];

const PURPOSE_LABELS: Record<CheckoutContext['purpose'], string> = {
  installment: 'Tranche d’échéancier',
  application_fee: 'Frais de dossier',
  registration_fee: 'Frais d’inscription annuels',
  tuition: 'Scolarité du cursus',
  ponctuelle: 'Formation ponctuelle',
};

export function CheckoutModal({ context, onClose, onConfirmPayment }: CheckoutModalProps) {
  const [method, setMethod] = useState<'carte_bancaire' | 'virement'>('carte_bancaire');
  const [paymentPlan, setPaymentPlan] = useState<'full' | 'installments'>('full');
  const [payerAccount, setPayerAccount] = useState(context.defaultPhone || '');
  const [order, setOrder] = useState<OrderDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const result = await onConfirmPayment({
        programId: context.programId,
        purpose: context.purpose,
        method,
        payerAccount: payerAccount.trim() || undefined,
        paymentPlan,
        ...(context.installmentId ? { installmentId: context.installmentId } : {}),
      });
      setOrder(result.order);
      if (result.order.paymentUrl) {
        // Page du prestataire (simulée en démonstration, Stripe en production).
        window.location.href = result.order.paymentUrl;
        return;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'La commande n’a pas pu être créée.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Régler ${PURPOSE_LABELS[context.purpose]}`}
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
    >
      <div className="bg-white rounded-lg border border-slate-200 max-w-[560px] w-full max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-4 p-5 border-b border-slate-200">
          <div>
            <p className="text-xs font-medium text-[#114B36]">{PURPOSE_LABELS[context.purpose]}</p>
            <h2 className="font-academic text-xl font-semibold text-slate-900">{context.programTitle}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {order ? (
          <div className="p-5 space-y-4 text-sm">
            <div
              role="status"
              className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-md p-3 flex items-start gap-2"
            >
              <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0" />
              <p>
                Commande <span className="font-mono-tabular font-semibold">{order.publicId}</span> créée — à régler :{' '}
                <span className="font-mono-tabular font-semibold">{formatCurrencyGnf(order.amountGnf)}</span>.
              </p>
            </div>
            {order.transfer && (
              <dl className="space-y-2 border border-slate-200 rounded-md p-4 text-slate-700">
                <dt className="text-xs font-semibold text-slate-500">Coordonnées du virement</dt>
                <div>
                  <dt className="text-xs text-slate-500 inline">Bénéficiaire : </dt>
                  <dd className="inline font-semibold">{order.transfer.beneficiary}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500 inline">Banque : </dt>
                  <dd className="inline font-semibold">{order.transfer.bank}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500 inline">Compte : </dt>
                  <dd className="inline font-mono-tabular font-semibold">{order.transfer.account}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500 inline">Référence à rappeler : </dt>
                  <dd className="inline font-mono-tabular font-semibold">{order.transfer.reference}</dd>
                </div>
                <p className="text-xs text-slate-500 pt-1 border-t border-slate-100">
                  Dès le virement constaté par le service financier, votre accès s'ouvre automatiquement. Transmettez
                  votre justificatif depuis « Mon espace » pour un traitement plus rapide.
                </p>
              </dl>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-full py-2.5 px-4 bg-[#114B36] hover:bg-[#0B3526] text-white text-xs font-semibold rounded-md cursor-pointer"
            >
              Retourner à la formation
            </button>
          </div>
        ) : (
          <div className="p-5 space-y-5 text-sm">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <span className="text-slate-600">Montant indicatif</span>
              <span className="font-mono-tabular text-lg font-semibold text-slate-900">
                {formatCurrencyGnf(context.amountGnf)}
              </span>
            </div>

            {context.installmentsAllowed && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-700">Plan de règlement</p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPaymentPlan('full')}
                    className={`px-3 py-2 border rounded-md text-xs cursor-pointer ${
                      paymentPlan === 'full'
                        ? 'border-[#114B36] bg-slate-50 font-semibold text-[#114B36]'
                        : 'border-slate-200 text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    En une fois
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentPlan('installments')}
                    className={`px-3 py-2 border rounded-md text-xs cursor-pointer ${
                      paymentPlan === 'installments'
                        ? 'border-[#114B36] bg-slate-50 font-semibold text-[#114B36]'
                        : 'border-slate-200 text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    En 3 tranches
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-700">Moyen de règlement</p>
              <div className="space-y-2">
                {METHODS.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => {
                      setMethod(entry.id);
                      if (entry.id === 'virement') setPayerAccount('');
                    }}
                    className={`w-full px-3 py-2.5 border rounded-md text-xs flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                      method === entry.id
                        ? 'border-[#114B36] bg-slate-50 font-semibold text-[#114B36]'
                        : 'border-slate-200 text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    {entry.icon === CreditCard ? (
                      <CreditCard className="w-4 h-4 shrink-0" />
                    ) : (
                      <Landmark className="w-4 h-4 shrink-0" />
                    )}
                    <span className="flex-1">
                      {entry.label}
                      <span className="block font-normal text-slate-500">{entry.hint}</span>
                    </span>
                  </button>
                ))}
                <p className="text-[11px] text-slate-500">
                  Mobile money (Orange, MTN, Moov, Wave) ouvrira à l'activation des comptes professionnels de
                  l'établissement.
                </p>
              </div>
            </div>

            {error && (
              <div role="alert" className="bg-red-50 border border-red-200 text-red-900 rounded-md p-3 text-xs">
                {error}
              </div>
            )}

            <button
              type="button"
              disabled={loading}
              onClick={() => void handleConfirm()}
              className="w-full py-3 px-4 bg-[#114B36] hover:bg-[#0B3526] text-white text-sm font-semibold rounded-md cursor-pointer disabled:opacity-50"
            >
              {loading
                ? 'Création de la commande…'
                : `Créer la commande et régler (${formatCurrencyGnf(context.amountGnf)})`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
