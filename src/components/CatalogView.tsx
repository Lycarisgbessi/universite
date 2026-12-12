import { useMemo, useState } from 'react';
import { ArrowRight, BookOpen, Check, Search, ShieldCheck } from 'lucide-react';
import { formatCurrencyXof } from '../lib/academicRules';
import type { ProgramItem } from '../types';

interface CatalogViewProps {
  programs: ProgramItem[];
  loading: boolean;
  onSelectProgram: (program: ProgramItem) => void;
  onOpenVerify: () => void;
}

export function CatalogView({
  programs,
  loading,
  onSelectProgram,
  onOpenVerify,
}: CatalogViewProps) {
  const [typeFilter, setTypeFilter] = useState<'all' | 'cursus' | 'ponctuelle'>('all');
  const [domainFilter, setDomainFilter] = useState<string>('all');
  const [onlyAudit, setOnlyAudit] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');

  const domains = useMemo(() => {
    const set = new Set(programs.map((p) => p.domain));
    return Array.from(set).sort();
  }, [programs]);

  const filteredPrograms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return programs.filter((p) => {
      if (typeFilter !== 'all' && p.type !== typeFilter) return false;
      if (domainFilter !== 'all' && p.domain !== domainFilter) return false;
      if (onlyAudit && !p.auditEligible) return false;
      if (q) {
        const hay = `${p.title} ${p.code} ${p.domain} ${p.level} ${p.summary}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [programs, typeFilter, domainFilter, onlyAudit, searchQuery]);

  const scrollToCatalog = () => {
    document.getElementById('catalogue')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="space-y-20 pb-20">
      {/* Hero Section: Asymmetric 2-column academic split */}
      <section className="border-b border-slate-200 bg-white">
        <div className="max-w-[1280px] mx-auto px-6 py-14 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
            <p className="text-xs font-medium text-[#114B36]">
              Campus numérique Guinée · Enseignement supérieur hybride
            </p>
            <h1 className="font-academic text-4xl sm:text-5xl lg:text-[3.5rem] leading-[1.08] font-semibold text-slate-900 text-balance">
              L’excellence universitaire africaine, suivie en ligne et certifiée en présentiel.
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-xl">
              Suivez vos enseignements théoriques à distance depuis Conakry, Kindia, Labé, Kankan ou Nzérékoré avec un
              encadrement professoral continu, puis validez vos diplômes lors d’épreuves supervisées sur campus.
            </p>
            <div className="pt-2 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={scrollToCatalog}
                className="inline-flex items-center gap-2 px-6 py-3 bg-[#114B36] hover:bg-[#0B3526] text-white text-sm font-semibold rounded-md transition-colors cursor-pointer"
              >
                Explorer les formations
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onOpenVerify}
                className="inline-flex items-center gap-2 px-5 py-3 border border-slate-300 hover:border-slate-400 bg-white text-slate-800 text-sm font-medium rounded-md transition-colors cursor-pointer"
              >
                Vérifier un certificat
              </button>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="h-72 sm:h-96 lg:h-full min-h-[340px] rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
              <img
                src="/src/assets/images/real_hero_students_library.jpg"
                alt="Étudiants universitaires africains travaillant sur ordinateur portable en salle d’étude"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          </div>
        </div>

        {/* 4-Column Academic Pillars Strip */}
        <div className="border-t border-slate-200 bg-[#FAF9F5]">
          <div className="max-w-[1280px] mx-auto px-6 py-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
            <div>
              <p className="text-sm font-semibold text-slate-900">Streaming adaptatif 480p–1080p</p>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                Lecture optimisée pour les réseaux guinéens sans téléchargement, avec filigrane nominatif et webcam.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">Voie d’audit gratuite 14 jours</p>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                Découvrez les modules d’ouverture avant admission, avec conservation intégrale de votre avancée.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">Évaluations sur campus en Guinée</p>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                Les quiz en ligne restent formatifs ; seuls les examens surveillés à Conakry et en régions certifient.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">Paiements en francs guinéens (GNF)</p>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                Orange Money Guinée, MTN MoMo, PayCard / Wave, virement bancaire et cartes internationales en 3 tranches.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Catalog Section */}
      <section id="catalogue" className="max-w-[1280px] mx-auto px-6 space-y-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 border-b border-slate-200 pb-6">
          <div>
            <h2 className="font-academic text-3xl sm:text-4xl font-semibold text-slate-900">
              Catalogue des formations
            </h2>
            <p className="mt-2 text-sm text-slate-600 max-w-2xl">
              Choisissez un cursus diplômant sur plusieurs semestres ou une formation ponctuelle à accès direct.
            </p>
          </div>

          {/* Segmented typology tabs */}
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg border border-slate-200 self-start">
            <button
              type="button"
              onClick={() => setTypeFilter('all')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                typeFilter === 'all' ? 'bg-white text-[#114B36] shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Toutes ({programs.length})
            </button>
            <button
              type="button"
              onClick={() => setTypeFilter('cursus')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                typeFilter === 'cursus' ? 'bg-white text-[#114B36] shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Cursus diplômants
            </button>
            <button
              type="button"
              onClick={() => setTypeFilter('ponctuelle')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                typeFilter === 'ponctuelle' ? 'bg-white text-[#114B36] shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Formations ponctuelles
            </button>
          </div>
        </div>

        {/* Search & Filters */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
          <div className="md:col-span-5 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="catalog-search" className="sr-only">
              Rechercher une formation
            </label>
            <input
              id="catalog-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher par discipline, niveau ou code (ex. Architecture, OHADA)…"
              className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#114B36]"
            />
          </div>

          <div className="md:col-span-4">
            <label htmlFor="catalog-domain" className="sr-only">
              Filtrer par domaine
            </label>
            <select
              id="catalog-domain"
              value={domainFilter}
              onChange={(e) => setDomainFilter(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-md text-slate-800 focus:outline-none focus:border-[#114B36]"
            >
              <option value="all">Tous les domaines académiques</option>
              {domains.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3 flex items-center justify-start md:justify-end">
            <label className="inline-flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyAudit}
                onChange={(e) => setOnlyAudit(e.target.checked)}
                className="w-4 h-4 accent-[#114B36] rounded"
              />
              <span>Voie d’audit gratuite (14 j)</span>
            </label>
          </div>
        </div>

        {/* Program Cards Grid */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-96 bg-white border border-slate-200 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : filteredPrograms.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg p-12 text-center space-y-3">
            <p className="text-base font-semibold text-slate-900">Aucune formation ne correspond à votre recherche.</p>
            <p className="text-sm text-slate-600">Modifiez vos filtres ou réinitialisez les critères ci-dessus.</p>
            <button
              type="button"
              onClick={() => {
                setTypeFilter('all');
                setDomainFilter('all');
                setOnlyAudit(false);
                setSearchQuery('');
              }}
              className="mt-2 px-4 py-2 text-xs font-semibold text-[#114B36] border border-[#114B36] rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Réinitialiser les filtres
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {filteredPrograms.map((prog) => (
              <article
                key={prog.id}
                className="bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col justify-between transition-colors hover:border-slate-300"
              >
                <div>
                  {/* Image or refined typographic architectural plate */}
                  <div className="aspect-[4/3] bg-slate-100 border-b border-slate-200 overflow-hidden">
                    {prog.imageUrl ? (
                      <img
                        src={prog.imageUrl}
                        alt={prog.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-[#114B36] text-white p-8 flex flex-col justify-between">
                        <div className="flex items-center justify-between text-xs font-mono-tabular text-slate-300">
                          <span>{prog.code}</span>
                          <span>{prog.totalHours} heures</span>
                        </div>
                        <div>
                          <BookOpen className="w-7 h-7 text-amber-200/90 mb-3" />
                          <p className="font-academic text-2xl font-medium leading-snug">{prog.domain}</p>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="p-6 space-y-3">
                    {/* Zero-pill quiet metadata line */}
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                      <span className="font-mono-tabular font-medium text-[#114B36]">{prog.code}</span>
                      <span aria-hidden="true">·</span>
                      <span>{prog.type === 'cursus' ? 'Cursus diplômant' : 'Formation ponctuelle'}</span>
                      {prog.auditEligible && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-amber-800">Audit gratuit {prog.auditDays}j</span>
                        </>
                      )}
                    </div>

                    <h3 className="font-academic text-2xl font-semibold text-slate-900 leading-snug">
                      {prog.title}
                    </h3>

                    <p className="text-sm text-slate-600 leading-relaxed line-clamp-3">{prog.summary}</p>
                  </div>
                </div>

                <div className="px-5 py-4 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs text-slate-500 whitespace-nowrap truncate">
                      {prog.durationLabel} · {prog.totalHours} h
                    </p>
                    <p className="font-mono-tabular text-sm font-semibold text-slate-900 whitespace-nowrap">
                      {formatCurrencyXof(prog.priceXof)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectProgram(prog)}
                    className="px-3.5 py-2 text-xs font-semibold text-[#114B36] border border-[#114B36] rounded-md hover:bg-[#114B36] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Consulter le programme
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Hybrid Pedagogical Model & Comparison Table */}
      <section id="modele-hybride" className="max-w-[1280px] mx-auto px-6 space-y-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start border-t border-slate-200 pt-14">
          <div className="lg:col-span-5 space-y-4">
            <p className="text-xs font-medium text-[#114B36]">
              Garantie de valeur académique
            </p>
            <h2 className="font-academic text-3xl font-semibold text-slate-900 text-balance">
              Un modèle pédagogique hybride sans compromis contre la fraude.
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Les cours magistraux, fascicules annotés et classes virtuelles sont suivis en ligne à votre rythme.
              Les quiz interactifs servent exclusivement à l’auto-évaluation : aucune validation académique n’est
              accordée à distance. Toutes les épreuves certifiantes se tiennent en présentiel devant surveillant.
            </p>
            <ul className="space-y-2.5 pt-2 text-sm text-slate-700">
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#114B36] mt-0.5 shrink-0" />
                <span>Contrôle d’assiduité webcam obligatoire pendant les séances vidéo.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#114B36] mt-0.5 shrink-0" />
                <span>Authentification e-mail + double facteur (2FA) sans tiers externe.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#114B36] mt-0.5 shrink-0" />
                <span>Certificats et diplômes signés et vérifiables publiquement par QR code.</span>
              </li>
            </ul>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-academic text-xl font-semibold text-slate-900">
                Comparatif des deux typologies d’offre
              </h3>
              <ShieldCheck className="w-5 h-5 text-[#114B36]" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-3 px-6 font-semibold">Critère</th>
                    <th className="py-3 px-6 font-semibold">Cursus diplômant</th>
                    <th className="py-3 px-6 font-semibold">Formation ponctuelle</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-slate-700">
                  <tr>
                    <td className="py-3.5 px-6 font-medium text-slate-900">Admission</td>
                    <td className="py-3.5 px-6">Dossier complet, pièces justificatives et validation administrative</td>
                    <td className="py-3.5 px-6">Compte simplifié et achat direct sans dossier</td>
                  </tr>
                  <tr>
                    <td className="py-3.5 px-6 font-medium text-slate-900">Facturation</td>
                    <td className="py-3.5 px-6">Frais de dossier, inscription annuelle, puis cursus (comptant ou 3 tranches)</td>
                    <td className="py-3.5 px-6">Paiement unique à la formation</td>
                  </tr>
                  <tr>
                    <td className="py-3.5 px-6 font-medium text-slate-900">Voie d’audit</td>
                    <td className="py-3.5 px-6">Gratuite 14 jours sur cursus éligibles (progression conservée)</td>
                    <td className="py-3.5 px-6">Disponible sur parcours sélectionnés</td>
                  </tr>
                  <tr>
                    <td className="py-3.5 px-6 font-medium text-slate-900">Validation</td>
                    <td className="py-3.5 px-6">Examens et soutenances en présentiel menant au diplôme</td>
                    <td className="py-3.5 px-6">Évaluation présentielle menant au certificat & attestation d’assiduité</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
