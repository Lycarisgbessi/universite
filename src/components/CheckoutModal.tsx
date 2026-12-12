import { useState } from 'react';
import { CreditCard, Smartphone, X } from 'lucide-react';
import { formatCurrencyXof, formatPaymentMethodLabel, type PaymentMethod } from '../lib/academicRules';

export interface CheckoutContext {
  programId: number;
  programTitle: string;
  programType: 'cursus' | 'ponctuelle';
  purpose: 'ponctuelle' | 'registration_fee' | 'tuition' | 'installment_pay';
  amountXof: number;
  installmentId?: number;
  defaultPhone?: string;
}

interface CheckoutModalProps {
  context: CheckoutContext;
  onClose: () => void;
  onConfirmPayment: (payload: {
    programId: number;
    purpose: string;
    method: PaymentMethod;
    payerAccount: string;
    paymentPlan: 'full' | 'installments';
    installmentId?: number;
  }) => Promise<{ receiptNumber: string; amountXof: number }>;
}

const METHODS: Array<{ id: PaymentMethod; label: string; hint: string }> = [
  { id: 'orange_money', label: 'Orange Money Guinée', hint: 'Numéro +224 62x…' },
  { id: 'mtn_momo', label: 'MTN MoMo Guinée', hint: 'Numéro +224 66x…' },
  { id: 'moov_money', label: 'Moov Money', hint: 'Numéro Moov Africa' },
  { id: 'wave', label: 'Wave / PayCard', hint: 'Compte Wave ou PayCard Guinée' },
  { id: 'virement', label: 'Virement bancaire', hint: 'RIB / IBAN Guinée (GN82…)' },
  { id: 'carte_stripe', label: 'Carte bancaire (Stripe)', hint: 'Visa / Mastercard' },
];

export function CheckoutModal({ context, onClose, onConfirmPayment }: CheckoutModalProps) {
  const [method, setMethod] = useState<PaymentMethod>('orange_money');
  const [paymentPlan, setPaymentPlan] = useState<'full' | 'installments'>('full');
  const [payerAccount, setPayerAccount] = useState(context.defaultPhone || '+224622451890');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ receiptNumber: string; amountXof: number } | null>(null);

  const allowInstallments = context.programType === 'cursus' && context.purpose === 'tuition';
  const displayedAmount =
    allowInstallments && paymentPlan === 'installments'
      ? Math.round(context.amountXof / 3)
      : context.amountXof;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const result = await onConfirmPayment({
        programId: context.programId,
        purpose: context.purpose,
        method,
        payerAccount,
        paymentPlan,
        installmentId: context.installmentId,
      });
      setReceipt(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Échec du paiement.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkout-title"
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-6 space-y-5 shadow-xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2 id="checkout-title" className="font-academic text-2xl font-semibold text-slate-900">
              Règlement sécurisé
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">{context.programTitle}</p>
          </div>
          <button
            type="button"
            aria-label="Fermer la fenêtre de paiement"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {receipt ? (
          <div className="space-y-4 py-2">
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-md space-y-2">
              <p className="text-sm font-semibold text-emerald-900">Transaction confirmée</p>
              <p className="text-xs text-emerald-800">
                Reçu officiel : <span className="font-mono-tabular font-semibold">{receipt.receiptNumber}</span> · Montant
                réglé : <span className="font-mono-tabular font-semibold">{formatCurrencyXof(receipt.amountXof)}</span>
              </p>
              <p className="text-xs text-emerald-800">
                Une copie du reçu a été envoyée à votre adresse e-mail via la messagerie transactionnelle.
              </p>
            </div>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => window.print()}
                className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-md text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                Imprimer le reçu
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 text-xs font-semibold bg-[#114B36] text-white rounded-md hover:bg-[#0B3526] cursor-pointer"
              >
                Terminer
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            {allowInstallments && (
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-slate-700">Modalité de règlement</span>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setPaymentPlan('full')}
                    className={`p-3 text-left border rounded-md transition-colors cursor-pointer ${
                      paymentPlan === 'full' ? 'border-[#114B36] bg-slate-50' : 'border-slate-200'
                    }`}
                  >
                    <p className="text-xs font-semibold text-slate-900">Paiement intégral</p>
                    <p className="font-mono-tabular text-xs text-slate-600 mt-0.5">
                      {formatCurrencyXof(context.amountXof)}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentPlan('installments')}
                    className={`p-3 text-left border rounded-md transition-colors cursor-pointer ${
                      paymentPlan === 'installments' ? 'border-[#114B36] bg-slate-50' : 'border-slate-200'
                    }`}
                  >
                    <p className="text-xs font-semibold text-slate-900">Échéancier (3 tranches)</p>
                    <p className="font-mono-tabular text-xs text-slate-600 mt-0.5">
                      {formatCurrencyXof(Math.round(context.amountXof / 3))} aujourd’hui
                    </p>
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-2">
              <span className="block text-xs font-semibold text-slate-700">Moyen de paiement</span>
              <div className="grid grid-cols-2 gap-2.5">
                {METHODS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setMethod(m.id);
                      if (m.id === 'carte_stripe') setPayerAccount('•••• •••• •••• 4242');
                      else if (m.id === 'virement') setPayerAccount('GN82 0010 0042 8899 1020 45');
                      else setPayerAccount(context.defaultPhone || '+224622451890');
                    }}
                    className={`px-3 py-2.5 text-left border rounded-md text-xs flex items-center gap-2 transition-colors cursor-pointer ${
                      method === m.id
                        ? 'border-[#114B36] bg-slate-50 font-semibold text-[#114B36]'
                        : 'border-slate-200 text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    {m.id === 'carte_stripe' || m.id === 'virement' ? (
                      <CreditCard className="w-4 h-4 shrink-0" />
                    ) : (
                      <Smartphone className="w-4 h-4 shrink-0" />
                    )}
                    <span className="truncate">{m.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="payer-account" className="block text-xs font-semibold text-slate-700 mb-1">
                {formatPaymentMethodLabel(method)} — Compte / Numéro / Référence
              </label>
              <input
                id="payer-account"
                type="text"
                required
                value={payerAccount}
                onChange={(e) => setPayerAccount(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-[#114B36]"
              />
            </div>

            {error && <p className="text-xs text-red-700 bg-red-50 border border-red-200 p-3 rounded-md">{error}</p>}

            <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs text-slate-500">Montant à régler</p>
                <p className="font-mono-tabular text-lg font-semibold text-slate-900">
                  {formatCurrencyXof(displayedAmount)}
                </p>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2.5 bg-[#114B36] hover:bg-[#0B3526] text-white text-sm font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                {submitting ? 'Traitement…' : 'Valider le paiement'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
