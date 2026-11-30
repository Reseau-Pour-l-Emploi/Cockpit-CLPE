/*!
 * ============================================================================
 *  ÉVALUATION D'UNE FICHE ACTION RPE
 *  Module autonome pour l'outil de consultation des fiches action
 *  (https://pilotage-rpe-fafr.francetravail.org/pilotage-rpe/)
 * ============================================================================
 *
 *  Ce qu'il fait
 *  -------------
 *  Ajoute un bouton « Évaluer la fiche » dans l'en-tête de la modale de détail
 *  d'une fiche (.fiche-dialog). Au clic, il lit la fiche affichée à l'écran,
 *  calcule 20 critères de qualité et affiche dans un panneau latéral : le score
 *  global, 3 sous-scores, 3 points forts, 3 axes de progrès et le détail des critères.
 *  Même référentiel et mêmes règles que l'outil evaluation-fiche-action.html.
 *  Aucune dépendance, aucun appel réseau : tout est calculé dans le navigateur.
 *
 *  Intégration : <script src="evaluation-fiche-action-module.js" defer></script>
 *  ou favori « Évaluer la fiche action » installé depuis evaluation-fiche-action.html
 *  (le favori embarque ce fichier : le réinstaller après chaque évolution de l'algorithme).
 *  API (console) : EvaluationFicheAction.lire()     données lues sur la fiche ouverte
 *                  EvaluationFicheAction.evaluer()  résultat complet du calcul
 *                  EvaluationFicheAction.ouvrir()   ouvre le panneau
 *                  EvaluationFicheAction.calculer(fiche, date)  calcul sur un objet fiche
 *
 *  Organisation du fichier
 *  -----------------------
 *   1. PARAMÈTRES GÉNÉRAUX ........ durées, poids des familles, nombre d'items restitués
 *   2. VOCABULAIRE ................ listes de mots et motifs reconnus dans les textes
 *                                   (règles de classement des publics : section 3, PUBLICS_REGLES)
 *   3. OUTILS DE TEXTE ............ comptage de mots, dates, lisibilité, similarité
 *   4. SOUS-SCORES DES FAMILLES ... Description / Impact usager / Bilan (sur 100)
 *   5. RÉFÉRENTIEL DES CRITÈRES ... libellés, textes, poids et seuils des 20 critères
 *   6. CALCUL DES CRITÈRES ........ une fonction par critère (score de 0 à 1)
 *   7. ÉVALUATION D'UNE FICHE ..... assemblage : critères, familles, score global
 *   8. RESTITUTION ................ choix des points forts et des axes de progrès
 *   9. LECTURE DE LA FICHE À L'ÉCRAN  (dépend du gabarit HTML de l'outil)
 *  10. INTERFACE .................. bouton, panneau, styles
 *
 *  FAIRE ÉVOLUER L'ALGORITHME
 *  --------------------------
 *  - Changer un seuil, un poids ou un texte affiché : section 5 (REFERENTIEL).
 *      seuilAxe  : en dessous, le critère est un axe de progrès (null = jamais)
 *      seuilFort : à partir de ce score, c'est un point fort   (null = jamais)
 *      poids     : importance du critère pour classer les points forts et les axes
 *      calcul    : texte affiché dans « Détail des critères » : à mettre à jour
 *                  si la formule de la section 6 change.
 *  - Changer la formule d'un critère : section 6 (CALCULS), fonction du même nom.
 *  - Ajouter un critère : 1) une entrée dans REFERENTIEL (section 5),
 *                         2) une fonction de même clé dans CALCULS (section 6).
 *    Il est ensuite pris en compte partout (classement, restitution, détail).
 *    Si le critère a besoin d'un champ nouveau de la fiche, l'ajouter dans
 *    lireFicheDepuisEcran (section 9).
 *  - Supprimer un critère : retirer son entrée de REFERENTIEL et de CALCULS.
 *  - Enrichir le vocabulaire reconnu : listes de la section 2.
 *  - Le gabarit HTML de l'outil change : seule la section 9 est à adapter. Si un repère
 *    de lecture (bloc ou intitulé) disparaît, le panneau affiche un avertissement
 *    (liste REPERES_LECTURE) : les nouveaux champs, eux, sont simplement ignorés tant
 *    qu'ils ne sont pas lus ici et utilisés par un critère.
 *  - Après modification, incrémenter VERSION.
 *
 *  Convention : un score de critère vaut entre 0 et 1, ou null quand le critère
 *  n'est pas applicable à la fiche (il est alors ignoré, jamais compté comme 0).
 * ============================================================================
 */
(function () {
'use strict';
var VERSION = '1.5.2';
/* Déjà chargé dans la page : on ne fait rien si c'est la même version ; si c'est une autre
   version (ancien favori cliqué plus tôt dans l'onglet), elle est arrêtée et remplacée. */
var PRECEDENT = window.EvaluationFicheAction;
if (PRECEDENT && PRECEDENT.version === VERSION) return;
if (PRECEDENT) {
  try { if (typeof PRECEDENT.arreter === 'function') PRECEDENT.arreter(); } catch (e) { /* ignoré */ }
  Array.prototype.forEach.call(document.querySelectorAll('.efa-btn, .efa-overlay, .efa-toast'), function (el) { el.remove(); });
}
/* Adresse de l'outil de consultation (message du favori utilisé sur une autre page). */
var URL_CONSULTATION = 'https://pilotage-rpe-fafr.francetravail.org/pilotage-rpe/consulter-une-fiche-action';


/* ============================================================================
   1. PARAMÈTRES GÉNÉRAUX
   ============================================================================ */
var PARAMS = {
  /* Une action plus longue que cette durée (création -> fin prévue) doit avoir des
     indicateurs de suivi et des étapes ; en dessous, ces critères sont non applicables. */
  dureeActionLongueJours: 60,
  /* Critère « Fiche actualisée » : le score baisse linéairement jusqu'à 0 à cette ancienneté. */
  majObsoleteJours: 365,
  /* Critère « fil de l'eau » : le contrôle « jamais mise à jour » ne s'applique qu'aux fiches
     créées depuis plus de ce nombre de jours. */
  filEauAgeMinJours: 30,
  /* Action « d'envergure » (un bilan à froid est alors conseillé) : durée ou bénéficiaires. */
  envergureDureeJours: 180,
  envergureBeneficiaires: 100,
  /* Statuts qui ferment l'action : le bilan est attendu et le statut est réputé à jour. */
  statutsClotures: ['Terminée', 'Abandonnée'],
  /* Poids des familles dans le score global (sur 100). Une famille non évaluée (bilan
     pas encore dû, par exemple) est retirée et les autres poids sont reproportionnés.
     Le caractère innovant (20 dans l'outil d'évaluation en lot) n'est pas calculable sur
     une fiche isolée : il faut comparer la fiche à l'ensemble du réseau. */
  poidsFamilles: { description: 25, impact: 30, bilan: 25 },
  /* Coefficient appliqué au sous-score Impact usager si aucun public n'est identifié. */
  coefImpactSansUsager: 0.15,
  /* Nombre de points forts et d'axes de progrès affichés. */
  nbPointsForts: 3,
  nbAxes: 3
};
var JOUR_MS = 86400000;


/* ============================================================================
   2. VOCABULAIRE
   Listes de mots ou d'expressions recherchés dans les textes de la fiche.
   La recherche se fait en minuscules (sauf indication), sur une partie de mot :
   « jeune » reconnaît aussi « jeunes ». Ajouter ou retirer librement des entrées.
   ============================================================================ */

/* Motifs d'objectifs mesurables (expressions régulières) : pourcentages, échéances,
   volumes (« 30 jeunes »), durées, périodes... Comptés dans les indicateurs et le bilan. */
var SMART_PATTERNS = [/\d+([.,]\d+)?\s*(%|pour\s?cent)/i, /d['e\s]+ici/i, /\bobjectif/i, /\bcible\b/i, /atteindre/i,
  /avant\s+(le\s+)?\d/i, /taux\s+d/i, /nombre\s+de\b.{0,20}\d/i,
  /\d{1,4}\s*(personnes|participants|candidats|demandeurs|jeunes|bénéficiaires|entreprises|employeurs|recrutements|embauches|contrats|immersions|entrées|sorties|placements|offres|postes|places|inscrits|stagiaires|femmes|séniors|seniors|visiteurs|ateliers|sessions|réunions|rencontres|actions|structures|établissements)/i,
  /\d+\s*(mois|semaines|jours|ans|an)\b/i, /(fin|courant|début|au)\s+(\d{4}|janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre|\d{1,2}(er|e)?\s+trimestre|\d{1,2}(er|e)?\s+semestre)/i,
  /par\s+(an|mois|trimestre|semestre|semaine|session|promotion)\b/i, /sorties?\s+positives?/i, /(au\s+moins|minimum|a\s+minima)\s+\d/i];

/* Objectif chiffré ET daté : il faut au moins un motif de QUANTITÉ et un motif d'HORIZON
   (critère « Objectifs chiffrés et datés »). */
var QUANTITE_PATTERNS = [/\d+([.,]\d+)?\s*(%|pour\s?cent)/i, /taux\s+d/i, /\d{1,4}\s*[a-zéèêàç]{3,}/i, /(au\s+moins|minimum|a\s+minima)\s+\d/i];
var HORIZON_PATTERNS = [/d['e\s]+ici/i, /\d+\s*(mois|semaines|jours|ans|an)\b/i, /(avant|fin|courant|début|au|en)\s+(le\s+)?(\d{4}|janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre|\d{1,2}(er|e)?\s+(trimestre|semestre))/i, /par\s+(an|mois|trimestre|semestre|semaine|promotion|session)\b/i, /(à|a)\s+l['’]issue/i, /\b20\d{2}\b/];

/* Verbes d'action : une description dont les phrases commencent par un verbe d'action
   est jugée plus opérationnelle (sous-score Description). */
var VERBES_ACTION = ['mobiliser', 'former', 'orienter', 'accompagner', 'développer', 'renforcer', 'structurer',
  'coordonner', 'informer', 'faciliter', 'créer', 'organiser', 'animer', 'déployer', 'proposer', 'construire',
  'identifier', 'sécuriser', 'favoriser', 'améliorer', 'mettre en place', 'mettre en œuvre', 'mettre en oeuvre',
  'définir', 'recenser', 'promouvoir', 'sensibiliser', 'réaliser', 'préparer', 'valoriser', 'communiquer',
  'présenter', 'déterminer', 'réunir', 'établir', 'etablir', 'cibler', 'repérer', 'recueillir', 'partager',
  'lever', 'intégrer', 'prospecter', 'rencontrer', 'adapter', 'élaborer', 'planifier', 'cartographier',
  'contacter', 'analyser', 'évaluer', 'diagnostiquer', 'recruter', 'insérer', 'outiller', 'co-construire',
  'expérimenter', 'piloter', 'suivre', 'dresser', 'constituer', 'formaliser', 'diffuser', 'lancer', 'élargir',
  'étendre', 'consolider', 'mutualiser', 'capitaliser', 'aller vers', 'remobiliser', 'positionner', 'prescrire'];

/* Jargon peu explicite : chaque occurrence retire 2 points (sur 5) au sous-score Description. */
var JARGON_FLOU = ['synergie', 'synergies', 'dynamique partenariale', 'transversal', 'transversale', 'écosystème',
  'proactif', 'disruptif', 'accompagnement global', 'à 360°', 'à 360', 'holistique', 'fluidifier', 'impulser',
  'dynamiser', 'optimiser les', 'booster', 'catalyser', 'intelligence collective', 'en mode projet', 'leviers d\'actions',
  'démarche globale', 'approche globale', 'et cetera', 'etc.'];

/* Publics prioritaires des politiques de l'emploi (sous-score Impact usager). */
var PUBLICS_PRIORITAIRES_KW = ['qpv', 'quartier prioritaire', 'zrr', 'zone de revitalisation', 'zone rurale', 'deld',
  'longue durée', 'jeune', 'senior', 'sénior', 'travailleur handicapé', 'travailleuse handicapée', 'situation de handicap',
  'rsa', 'bénéficiaire du rsa', 'femme', 'primo-arrivant', 'réfugié', 'invisible', 'infra bac', 'allophone',
  'illettrisme', 'sous main de justice', 'sans domicile', 'iae', 'décrocheur', 'neet', 'parent isolé', 'famille monoparentale'];

/* Typologie de l'action, du plus direct (niveau 3 : accès à l'emploi, formation qualifiante)
   au plus indirect (niveau 1 : information, sensibilisation). Sous-score Impact usager. */
var TYPOLOGIE_NIVEAU3_KW = ["accès à l'emploi", "accès direct à l'emploi", 'formation qualifiante', 'formation certifiante',
  'contrat de travail', 'embauche', 'recrutement', 'insertion professionnelle', "retour à l'emploi", "retour en emploi",
  "mise en emploi", 'emploi durable', 'sortie positive', 'sorties positives', 'cdi', 'cdd', 'alternance',
  "contrat d'apprentissage", 'contrat de professionnalisation', 'job dating', 'job-dating', 'placement', "prise de poste", 'intermédiation',
  'promotion de profils', 'mise en relation', 'zéro chômeur', 'zero chomeur', 'duo day', 'duoday'];
var TYPOLOGIE_NIVEAU2_KW = ['compétence', 'compétences', 'levée de frein', 'lever les freins', 'freins périphériques',
  'qualification', 'montée en compétence', 'immersion', 'pmsmp', 'mise en situation', 'savoir-être', 'savoir être',
  'mobilité', "garde d'enfant", 'logement', 'permis de conduire', 'remobilisation', 'confiance en soi',
  'préqualification', 'pré-qualification', 'projet professionnel', 'estime de soi', 'savoirs de base', 'mentorat',
  'parrainage', 'travail sur les compétences', 'diagnostic', 'formation'];
var TYPOLOGIE_NIVEAU1_KW = ['information', 'sensibilisation', 'sensibiliser', 'découverte', 'communication', 'forum',
  "réunion d'information", 'salon', 'visite', 'présentation des métiers', 'webinaire'];

/* Retour d'expérience dans le bilan : ce qui a fonctionné (FORTS), ce qui n'a pas
   fonctionné (AMELIO), caractère reproductible (REPLIC). */
var RETEX_FORTS_KW = ['point fort', 'points forts', 'réussite', 'réussi', 'succès', 'satisfaction', 'satisfait',
  'a permis', 'ont permis', 'positif', 'positive', 'retours positifs', 'objectif atteint', 'objectifs atteints',
  'dépassé', 'bonne participation', 'forte mobilisation', 'sorties positives', 'plus-value', 'bénéfique',
  'satisfaction', 'satisfaits', 'retours très positifs', 'bons retours', 'retour à l\'emploi', 'retour en emploi',
  'embauché', 'embauchés', 'recrutés', 'ont été recrutés', 'en emploi', 'intégré', 'intégrés', 'ont trouvé',
  'mobilisé', 'dynamique créée', 'appréciée', 'apprécié', 'efficace', 'pertinente', 'intérêt', 'fructueux'];
var RETEX_AMELIO_KW = ["axe d'amélioration", "axes d'amélioration", 'point de vigilance', 'difficulté',
  'difficultés', 'limite', 'limites', 'frein rencontré', 'à améliorer', 'insuffisant', 'insuffisante', 'faible',
  'manque de', 'faute de', "n'a pas pu", 'pas pu être', 'annulé', 'annulée', 'reporté', 'peu de participants',
  'mobilisation difficile', 'absence de', 'à retravailler', 'à revoir', "n'a pas", "n'ont pas", 'pas été',
  'moins de', 'peu de', 'faible participation', 'absentéisme', 'désistement', 'désistements', 'abandon',
  'difficile', 'compliqué', 'manque', 'regret', 'déception', 'en deçà', 'pas atteint', 'non atteint',
  'à ajuster', 'à adapter', 'amélioration', 'pistes', 'enseignement', 'enseignements', 'leçon'];
var RETEX_REPLIC_KW = ['reproductible', 'réplicable', 'transposable', 'généralisable', 'duplicable',
  'à essaimer', 'essaimage', 'reconduire', 'reconduction', 'reconduite', 'étendre', 'extension', 'modélisable', 'déployer sur'];

/* Mots vides ignorés lors de la comparaison du vocabulaire de deux textes (critère Diagnostic). */
var STOPWORDS_FR = {};
['le', 'la', 'les', 'de', 'des', 'du', 'un', 'une', 'et', 'en', 'à', 'au', 'aux', 'pour', 'dans', 'sur',
  'par', 'avec', 'ce', 'cette', 'ces', 'est', 'sont', 'être', 'avoir', 'plus', 'ou', 'que', 'qui', 'se',
  'sa', 'son', 'ses', 'leur', 'leurs', 'nous', 'vous', 'ils', 'elles', 'il', 'elle', 'pas', 'ne', 'sans',
  'entre', 'vers', 'afin', 'ainsi', 'comme', 'tout', 'tous', 'toute', 'toutes', 'autre', 'autres', 'être',
  'cette', 'leurs', 'ceux', 'celle', 'celles'].forEach(function (w) { STOPWORDS_FR[w] = true; });

/* Rôles des acteurs : pour chaque catégorie d'acteur du formulaire (en minuscules, sans
   accents), les façons de le désigner dans le champ libre « Rôles » (expressions régulières,
   '\\b' = limite de mot). Une catégorie absente de cette table (ex. « Autre(s) ») n'est pas comptée.
   Pour un nouvel acteur du formulaire : ajouter une ligne 'libellé du formulaire': [motifs]. */
var ACTEURS_ALIAS = {
  'france travail': ['prescripteur', '\\bspe\\b', 'service public de l.emploi', 'acteurs de l.emploi', 'france travail', '\\bft\\b', 'pole emploi', '\\bpe\\b', 'conseiller(e)?s? (emploi|entreprise|france travail)', '\\brpe\\b', '\\bagence'],
  'mission locale': ['prescripteur', '\\bspe\\b', 'service public de l.emploi', 'acteurs de l.emploi', 'mission(s)? locale', 'missions locales', '\\bml\\b', '\\bmlj\\b', '\\bmilo\\b'],
  'conseil departemental': ['prescripteur', 'departement', 'conseil departemental', '\\bcd ?\\d{0,3}\\b', '\\bcd\\d{2}\\b', 'insertion du departement', 'travailleurs? soci', '\\bmds\\b', 'solidarites'],
  'cap emploi': ['prescripteur', '\\bspe\\b', 'service public de l.emploi', 'acteurs de l.emploi', 'cap emploi', '\\bcap\\b'],
  'dreets / ddets': ['dreets', 'ddets', 'ddeets', 'deets', 'dreet', '\\betat\\b', 'services? de l.etat'],
  'collectivite(s) locale(s)': ['collectivite', 'commune', 'mairie', '\\bville\\b', 'communaute (de communes|d.agglo)', 'agglo', 'epci', 'metropole', '\\bcc\\b', 'comcom', 'intercommunal', '\\belus?\\b', '\\bccas\\b', '\\bcias\\b'],
  'conseil regional': ['region', 'conseil regional', '\\bcr\\b'],
  'task force entreprise': ['task force', '\\btfe\\b', 'force entreprise'],
  'organisme de formation': ['organisme(s)? de formation', '\\bof\\b', 'formateur', '\\bafpa\\b', '\\bgreta\\b', '\\bcfa\\b', '\\bcnam\\b', 'centre de formation'],
  'prefecture / sous-prefecture': ['prefecture', 'prefet', 'sous-prefe', 'sous prefe'],
  "chambre de commerce et d'industrie": ['\\bcci\\b', 'chambre de commerce', 'consulaire'],
  "structure d'insertion pour l'activite economique": ['\\bsiae\\b', '\\biae\\b', 'chantier(s)? d.insertion', '\\baci\\b', 'entreprise(s)? d.insertion', '\\bei\\b', '\\betti\\b', 'association intermediaire', '\\bgeiq\\b', 'structure(s)? d.insertion'],
  'associations': ['association', '\\basso\\b'],
  "organisation professionnelle d'employeurs": ['\\bmedef\\b', '\\bcpme\\b', '\\bu2p\\b', '\\bumih\\b', '\\bcapeb\\b', '\\bffb\\b', '\\bfnsea\\b', 'organisation(s)? professionnelle', 'federation', 'syndicat patronal', '\\bgpe\\b', 'club d.entreprises', 'groupement d.employeurs'],
  'branche / filiere': ['branche', 'filiere'],
  'education nationale': ['education nationale', 'lycee', 'college', 'etablissement(s)? scolaire', 'rectorat', '\\bdasen\\b', '\\bcio\\b', 'proviseur', 'principal', 'enseignant', 'academie', '\\bdsden\\b', '\\bmlds\\b'],
  "chambre des metiers et de l'artisanat": ['\\bcma\\b', 'chambre des metiers', 'chambre de metiers', 'consulaire'],
  'operateurs de competences': ['\\bopco\\b', '\\bakto\\b', 'constructys', 'ocapiat', 'uniformation', '\\batlas\\b', '\\bopco ?2i\\b', '\\bafdas\\b', 'opco sante', 'opco mobilites', 'opco commerce'],
  "maison de l'emploi": ['maison de l.emploi', '\\bmde\\b', '\\bmdef\\b'],
  "chambre d'agriculture": ['chambre d.agriculture', 'chambre agri', 'consulaire', '\\bmsa\\b'],
  'entreprise de travail temporaire': ['interim', 'travail temporaire', '\\bett\\b', 'agence(s)? d.emploi'],
  "plans locaux pluriannuels pour l'insertion et l'emploi": ['\\bplie\\b'],
  'france services': ['france services?'],
  'apec': ['\\bapec\\b'],
  'agence de developpement economique': ['developpement economique', 'agence de developpement', '\\bad\\b'],
  "caisse d'allocations familiales": ['\\bcaf\\b', 'caisse d.allocations'],
  'gpect': ['\\bgpect\\b', '\\bgpec\\b'],
  'organisation syndicale de salaries': ['syndicat', '\\bcfdt\\b', '\\bcgt\\b', '\\bfo\\b', '\\bcfe', '\\bcftc\\b', '\\bunsa\\b'],
  "cite de l'emploi": ['cite(s)? de l.emploi'],
  'experts comptables': ['expert(s)?[- ]comptable', 'ordre des experts']
};
var ACTEURS_ALIAS_RE = {};
Object.keys(ACTEURS_ALIAS).forEach(function (k) { ACTEURS_ALIAS_RE[k] = ACTEURS_ALIAS[k].map(function (p) { return new RegExp(p, 'i'); }); });


/* ============================================================================
   3. OUTILS DE TEXTE
   ============================================================================ */

/* Apostrophe typographique -> apostrophe droite, pour comparer les libellés. */
function normApo(s) { return (s || '').replace(/[\u2019]/g, "'"); }

/* Minuscules, sans accents, apostrophes droites. */
function sansAccents(s) { return (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2019`]/g, "'"); }

/* Nombre de mots d'un texte. */
function wc(s) { return (s || '').trim().split(/\s+/).filter(Boolean).length; }

/* Nombre de jours écoulés depuis une date (null si pas de date). */
function joursDepuis(d, ref) { return d ? (ref - d) / JOUR_MS : null; }

/* Date française écrite en toutes lettres (« 9 novembre 2026 ») -> Date. */
function parseFrenchDate(s) {
  if (!s) return null;
  var MOIS = { janvier: 0, février: 1, fevrier: 1, mars: 2, avril: 3, mai: 4, juin: 5, juillet: 6, août: 7, aout: 7, septembre: 8, octobre: 9, novembre: 10, décembre: 11, decembre: 11 };
  var m = /(\d{1,2})\s*([a-zéû]+)\s*(\d{4})/i.exec(s);
  if (!m) { /* format numérique jj/mm/aaaa (ex. « Termine le 31/10/2026 ») */
    var n = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
    return n ? new Date(+n[3], +n[2] - 1, +n[1]) : null;
  }
  var mois = MOIS[m[2].toLowerCase()];
  if (mois == null) return null;
  return new Date(+m[3], mois, +m[1]);
}

/* Recherche d'un intitulé dans un texte, tolérante aux apostrophes et aux espaces. */
function markerToRegex(marker) {
  var pattern = normApo(marker).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['\u2019]").replace(/\s+/g, '\\s*');
  return new RegExp(pattern, 'i');
}
function findMarker(text, marker) {
  var m = markerToRegex(marker).exec(text);
  return m ? { index: m.index, length: m[0].length } : null;
}

/* Nombre de mots ou expressions d'une liste présents dans le texte. */
function countKeywordHits(text, list) {
  var t = (text || '').toLowerCase();
  var n = 0;
  list.forEach(function (k) { if (t.indexOf(k) >= 0) n++; });
  return n;
}

/* Nombre de motifs SMART_PATTERNS reconnus dans le texte. */
function countSmartHits(t) { var n = 0; SMART_PATTERNS.forEach(function (p) { if (p.test(t || '')) n++; }); return n; }

/* Vrai si le texte contient à la fois une quantité et un horizon (objectif chiffré et daté). */
function hasObjectifChiffreDate(t) {
  t = t || '';
  return QUANTITE_PATTERNS.some(function (p) { return p.test(t); }) && HORIZON_PATTERNS.some(function (p) { return p.test(t); });
}

/* ---------- Publics ciblés ----------
   Chaque public coché est rangé dans une famille (première règle qui correspond) :
   - personnes : « Demandeurs d'emploi ( tous ) » (l'ensemble) ou une catégorie. Les catégories
     marquées de: true sont des sous-ensembles de demandeurs d'emploi (RSA, Jeunes, Séniors...) ;
     les autres (Salariés IAE, Scolaires, Intérimaires...) sont des publics distincts ;
   - entreprises : « Entreprises ( toutes ) » (l'ensemble) ou une taille (TPE, PME, Grandes entreprises) ;
   - employeurs : autres employeurs (Employeurs publics, Clubs / associations) ;
   - partenaires : professionnels de l'insertion et de l'emploi, décideurs / financeurs ;
   - precision : précision géographique ou sectorielle (QPV, Zone rurale, Filière / secteur
     d'activité, International) : elle affine un public, elle ne compte pas comme un public de plus ;
   - autre : « Autre(s) » : compte comme un public, mais ne suffit pas à identifier le public visé.
   Un libellé inconnu (nouveau public du formulaire) est compté comme une catégorie de personnes.
   Les motifs tolèrent les libellés tronqués des exports Excel (« Entreprises ( tou »). */
var PUBLICS_REGLES = [
  { famille: 'personnes', tous: true, re: /^demandeurs?\s+d.emploi\s*\(\s*tou/i },
  { famille: 'entreprises', tous: true, re: /^entreprises?\s*\(\s*tou/i },
  { famille: 'entreprises', re: /^entreprises?\s*\(/i },
  { famille: 'employeurs', re: /employeurs?\s+publics?|clubs?\s*\/\s*assoc/i },
  { famille: 'partenaires', re: /^professionnels?\s+d|d[ée]cideurs?|financeurs?/i },
  { famille: 'precision', re: /^qpv\b|quartiers?\s+prioritaires?|^zon|fili[èe]re|secteur\s+d.activit|^international/i },
  { famille: 'autre', re: /^_?\s*autre/i },
  { famille: 'personnes', de: true, re: /\brsa\b|jeunes?|s[ée]niors?|handicap|longue\s+dur|ch[ôo]meurs?|r[ée]fugi|primo|invisibles?|infra|femmes?|allophones?|travailleurs?\s+[ée]tranger|licenci|main\s+de\s+justice|cadres?\b|illettri|sans\s+domicile/i }
];
/* Libellé de l'ensemble, pour les messages. */
var PUBLICS_ENSEMBLE = { personnes: "Demandeurs d'emploi ( tous )", entreprises: 'Entreprises ( toutes )' };

/* Analyse des publics cochés :
   n         nombre de publics comptés (précisions exclues)
   identifie vrai si au moins un public autre que « Autre(s) » est coché
   conflits  ensembles cochés avec certaines de leurs catégories : l'action n'est alors pas ciblée
             (ex. Demandeurs d'emploi ( tous ) + RSA, Entreprises ( toutes ) + PME). */
function analysePublics(publics) {
  var res = { n: 0, identifie: false, conflits: [], familles: {} };
  (publics || []).forEach(function (p) {
    var lab = String(p || '').trim();
    if (!lab) return;
    var regle = null;
    for (var i = 0; i < PUBLICS_REGLES.length; i++) { if (PUBLICS_REGLES[i].re.test(lab)) { regle = PUBLICS_REGLES[i]; break; } }
    var fam = regle ? regle.famille : 'personnes';
    if (fam === 'precision') return;
    res.n++;
    if (fam !== 'autre') res.identifie = true;
    var f = res.familles[fam] || (res.familles[fam] = { tous: false, categories: [] });
    if (regle && regle.tous) f.tous = true;
    else if (fam === 'entreprises' || (regle && regle.de)) f.categories.push(lab);
  });
  ['personnes', 'entreprises'].forEach(function (fam) {
    var f = res.familles[fam];
    if (f && f.tous && f.categories.length) res.conflits.push({ famille: fam, ensemble: PUBLICS_ENSEMBLE[fam], categories: f.categories });
  });
  return res;
}

/* Vrai si le public visé est identifié (personnes, entreprises ou partenaires). */
function isUserFacing(publics) { return analysePublics(publics).identifie; }

/* Pénalité « publics » du ciblage : maximale (max) en cas de conflit ensemble + catégories,
   sinon progressive à partir de 3 publics comptés. */
function penalitePublics(publics, max) {
  var ap = analysePublics(publics);
  if (ap.conflits.length) return max;
  return ap.n >= 3 ? Math.min(1, (ap.n - 2) / 6) * max : 0;
}

/* (voir aussi les textes adaptés « rôles », « moyens » et « valorisation » ci-dessous) */
/* Texte de l'axe « ciblage » adapté à la fiche (conflit ensemble + catégories). */
function texteCiblage(publics, texteBase) {
  var ap = analysePublics(publics);
  if (!ap.conflits.length) return texteBase;
  var d = ap.conflits.map(function (c) { return '« ' + c.ensemble + ' » avec ' + c.categories.join(', '); }).join(' ; ');
  return "Les publics cochés mélangent un ensemble et certaines de ses catégories (" + d + ") : choisissez soit l'ensemble du public, soit les seules catégories réellement visées. Sinon l'action n'est pas ciblée.";
}

/* Lisibilité d'un texte (0 à 1) : 50 % longueur moyenne des phrases (idéal 15 mots)
   + 50 % richesse du vocabulaire (part de mots différents, plein score à 62 %).
   Texte de moins de 6 mots : 0,3. */
function clarityScore(text) {
  var words = (text || '').toLowerCase().match(/[a-zà-öø-ÿ']+/g) || [];
  if (words.length < 6) return 0.3;
  var sentences = (text || '').split(/[.!?\n]+/).map(function (s) { return s.trim(); }).filter(Boolean);
  var avgLen = words.length / Math.max(1, sentences.length);
  var sentScore = 1 - Math.min(1, Math.abs(avgLen - 15) / 22);
  var ttrScore = Math.min(1, (new Set(words).size / words.length) / 0.62);
  return Math.max(0, Math.min(1, 0.5 * sentScore + 0.5 * ttrScore));
}

/* Part des phrases qui commencent par un verbe d'action (liste VERBES_ACTION). */
function startsWithActionVerbRatio(text) {
  var sentences = (text || '').split(/[.!?\n]+/).map(function (s) { return s.trim().toLowerCase(); }).filter(Boolean);
  if (!sentences.length) return 0;
  var hits = 0;
  sentences.forEach(function (s) {
    var cleaned = s.replace(/^[•\-\d.)\s]+/, '');
    if (VERBES_ACTION.some(function (v) { return cleaned.indexOf(v) === 0; })) hits++;
  });
  return hits / sentences.length;
}

/* Points attribués à un texte selon sa longueur : progressif jusqu'à minW mots (70 % du
   maximum au mieux), plein score entre minW et maxW mots, légère décote au-delà (60 % mini). */
function sectionScore(text, minW, maxW, weight) {
  var n = wc(text);
  if (n === 0) return 0;
  if (n < minW) return weight * (n / minW) * 0.7;
  if (n <= maxW) return weight;
  return Math.max(weight * 0.6, weight - ((n - maxW) / maxW) * weight * 0.4);
}

/* Mots significatifs (4 lettres ou plus, sans accents) d'un texte. */
function tokenize(text) {
  return (text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z]{4,}/g) || [];
}

/* Similarité de vocabulaire entre deux textes (indice de Jaccard, 0 à 1, mots vides exclus). */
function jaccardSimilarity(textA, textB) {
  var setA = {}, setB = {}, sizeA = 0, sizeB = 0;
  tokenize(textA).forEach(function (w) { if (!STOPWORDS_FR[w] && !setA[w]) { setA[w] = 1; sizeA++; } });
  tokenize(textB).forEach(function (w) { if (!STOPWORDS_FR[w] && !setB[w]) { setB[w] = 1; sizeB++; } });
  if (!sizeA || !sizeB) return 0;
  var inter = 0;
  Object.keys(setA).forEach(function (w) { if (setB[w]) inter++; });
  var union = sizeA + sizeB - inter;
  return union ? inter / union : 0;
}

/* Catégorie d'acteur du formulaire (clé de ACTEURS_ALIAS) correspondant à un libellé coché. */
function categorieActeur(label) {
  var l = sansAccents(label).trim();
  if (l.length < 4 || l.indexOf('autre') >= 0) return null;
  var keys = Object.keys(ACTEURS_ALIAS);
  for (var i = 0; i < keys.length; i++) { if (keys[i] === l || keys[i].indexOf(l) === 0) return keys[i]; }
  return null;
}

/* ---------- Rôles, moyens, valorisation : détails et textes adaptés à la fiche ---------- */

/* Rôles : catégories d'acteurs cochés (table ACTEURS_ALIAS) et celles retrouvées dans le champ
   « Rôles ». Idéalement, chaque acteur identifié a un rôle clairement décrit. */
function rolesDetail(nf) {
  var cats = [], libelles = {};
  (nf.acteurs || []).forEach(function (a) {
    var c = categorieActeur(a);
    if (c && cats.indexOf(c) < 0) { cats.push(c); libelles[c] = String(a).trim(); }
  });
  var t = ' ' + sansAccents(nf.roles) + ' ';
  var court = wc(nf.roles) < 3;
  var trouves = court ? [] : cats.filter(function (c) { return ACTEURS_ALIAS_RE[c].some(function (re) { return re.test(t); }); });
  return {
    n: cats.length, court: court, trouves: trouves.length,
    manquants: cats.filter(function (c) { return trouves.indexOf(c) < 0; }).map(function (c) { return libelles[c]; })
  };
}
function texteRoles(nf, texteBase) {
  var d = rolesDetail(nf);
  if (!d.n) return texteBase;
  if (d.court) return "Le champ « Rôles » est vide ou trop court : indiquez pour chaque acteur identifié sa contribution concrète (repérage, locaux, financement, animation...), plutôt qu'une formule collective comme « co-pilotage ».";
  if (!d.manquants.length) return texteBase;
  return "Rôle non identifié pour : " + d.manquants.join(', ') + ". Idéalement, chaque acteur identifié a un rôle clairement décrit dans le champ « Rôles » (repérage, locaux, financement, animation...).";
}

/* Moyens : conseils propres à chacun des deux champs lorsqu'il n'est pas renseigné. */
function conseilsMoyens(nf) {
  var c = [];
  if (!wc(nf.ressources)) c.push("« Ressource mobilisable » n'est pas renseigné : envisagez une recherche de solutions existantes dans l'écosystème des aides locales, départementales ou régionales pour soutenir l'action engagée.");
  if (!wc(nf.moyens)) c.push("« Moyens humains et financiers » n'est pas renseigné : sans cette information, le retour sur investissement de l'action sera difficile à mesurer dans le bilan.");
  return c;
}
function texteMoyens(nf, texteBase) {
  var c = conseilsMoyens(nf);
  return c.length ? c.join(' ') : texteBase;
}

/* Valorisation : lien vers un article de presse, une vidéo, un site web, un post LinkedIn...
   dans le bilan, le texte de valorisation ou les liens de l'onglet bilan (nf.liensBilan). */
function hasLienValorisation(nf) {
  var t = (nf.valorisationTxt || '') + ' ' + (nf.bilanText || '') + ' ' + (nf.liensBilan || []).join(' ');
  return /https?:\/\/|www\.|linkedin|youtu\.?be|dailymotion|vimeo|\b[a-z0-9-]+\.(fr|com|org|net|eu|gouv\.fr|info)\b/i.test(t);
}
/* Conseil affiché quand un bilan est saisi sans aucun lien de valorisation. */
var CONSEIL_LIEN = "Conseil : ajoutez dans le bilan un lien vers un article de presse, une vidéo, un site web, un post LinkedIn... Il concrétise la façon dont la communication a été faite et ses retombées en termes d'image.";

/* Nombre de bénéficiaires renseigné (quelle que soit sa valeur). */
function hasBeneficiaires(nf) {
  var b = nf.beneficiaires;
  return b != null && String(b).trim() !== '' && !/non renseign/i.test(String(b));
}

/* Lien ou citation (témoignage) dans le texte de valorisation ou le bilan. */
function hasLiensOuTemoignages(nf) {
  var t = (nf.valorisationTxt || '') + ' ' + (nf.bilanText || '');
  return /https?:\/\/|www\./i.test(t) || /«[^»]{10,}»|"[^"]{15,}"/.test(t) || /pièce jointe|document joint/i.test(t);
}


/* ============================================================================
   4. SOUS-SCORES DES FAMILLES (sur 100)
   Trois notes de synthèse affichées en haut du panneau et utilisées pour le score
   global. Elles sont indépendantes des 20 critères de la section 6 (qui servent
   aux points forts et aux axes de progrès).
   ============================================================================ */

/* DESCRIPTION (sur 100) : 8 composantes sur 95 points, ramenées sur 100, + 5 points de
   bonus si le cadre de l'action est indiqué. */
function evalDescription(nf) {
  /* Complétude (25 pts) : part des 12 champs principaux renseignés. */
  var champs = [nf.description, nf.problematique, nf.thematiques, nf.publics, nf.solutions, nf.acteurs,
    nf.roles, nf.ressources, nf.moyens, nf.pointAttention, nf.indicSuivi, nf.indicResultats];
  var completude = 25 * champs.filter(function (v) { return Array.isArray(v) ? v.length > 0 : v != null && String(v).trim() !== ''; }).length / champs.length;
  /* Volume (25 pts) : description 50 à 800 mots (15 pts), problématique 40 à 400 mots (10 pts). */
  var volume = sectionScore(nf.description, 50, 800, 15) + sectionScore(nf.problematique, 40, 400, 10);
  /* Lisibilité (15 pts) : 60 % description, 40 % problématique. */
  var lisibilite = (clarityScore(nf.description) * 0.6 + clarityScore(nf.problematique) * 0.4) * 15;
  /* Verbes d'action (10 pts) : plein score dès un tiers des phrases. */
  var verbes = Math.min(1, startsWithActionVerbRatio(nf.description) * 3) * 10;
  /* Jargon (5 pts) : -2 points par expression floue. */
  var jargon = Math.max(0, 5 - countKeywordHits(nf.description + ' ' + nf.problematique, JARGON_FLOU) * 2);
  /* Titre (5 pts) : plein jusqu'à 12 mots, 0 à 24 mots. */
  var n = wc(nf.titre);
  var titre = n === 0 ? 0 : (n <= 12 ? 5 : Math.max(0, 5 * (1 - (n - 12) / 12)));
  /* Ciblage (10 pts) : pénalités au-delà de 2 publics (ou ensemble + catégories), 4 thématiques, 4 solutions.
     (Pénalités légèrement différentes du critère « Action focalisée » de la section 6.) */
  var pen = 0;
  pen += penalitePublics(nf.publics, 0.4);
  if (nf.thematiques.length > 4) pen += Math.min(1, (nf.thematiques.length - 4) / 6) * 0.3;
  if (nf.solutions.length >= 5) pen += Math.min(1, (nf.solutions.length - 4) / 8) * 0.3;
  var ciblage = Math.max(0, 10 * (1 - pen));
  var bonusCadre = (nf.rattachement && nf.rattachement.length) ? 5 : 0;
  var total = (completude + volume + lisibilite + verbes + jargon + titre + ciblage) * 100 / 95 + bonusCadre;
  return { total: Math.max(0, Math.min(100, total)), detail: { completude: completude, volume: volume, lisibilite: lisibilite, verbes: verbes, jargon: jargon, titre: titre, ciblage: ciblage } };
}

/* IMPACT USAGER (sur 100) : 6 composantes, multipliées par coefImpactSansUsager si aucun
   public n'est identifié (aucun public, ou seulement « Autre(s) »). */
function evalImpact(nf) {
  var indic = nf.indicSuivi + ' ' + nf.indicResultats;
  /* Objectifs mesurables (25 pts) : plein score à 3 motifs SMART dans les indicateurs. */
  var quantif = Math.min(1, countSmartHits(indic) / 3) * 25;
  /* Indicateurs de suivi (15 pts) et de résultat (10 pts + 5 pts de lisibilité). */
  var suivi = sectionScore(nf.indicSuivi, 20, 300, 15);
  var resultats = sectionScore(nf.indicResultats, 20, 300, 10) + (wc(nf.indicResultats) >= 6 ? clarityScore(nf.indicResultats) * 5 : 0);
  /* Publics prioritaires (15 pts) : plein score à 2 publics prioritaires. */
  var publicsPrio = Math.min(1, countKeywordHits(nf.publics.join(' '), PUBLICS_PRIORITAIRES_KW) / 2) * 15;
  /* Typologie (15 pts) : 100 % niveau 3, 65 % niveau 2, 35 % niveau 1. */
  var t = (nf.indicResultats + ' ' + nf.description + ' ' + nf.problematique + ' ' + (nf.solutions || []).join(' ')).toLowerCase();
  var typo = countKeywordHits(t, TYPOLOGIE_NIVEAU3_KW) ? 15 : countKeywordHits(t, TYPOLOGIE_NIVEAU2_KW) ? 15 * 0.65 : countKeywordHits(t, TYPOLOGIE_NIVEAU1_KW) ? 15 * 0.35 : 0;
  /* Bénéficiaires renseignés (15 pts). */
  var benef = hasBeneficiaires(nf) ? 15 : 0;
  var total = quantif + suivi + resultats + publicsPrio + typo + benef;
  var userFacing = isUserFacing(nf.publics);
  if (!userFacing) total = total * PARAMS.coefImpactSansUsager;
  return { total: Math.max(0, Math.min(100, total)), userFacing: userFacing, detail: { quantif: quantif, suivi: suivi, resultats: resultats, publicsPrio: publicsPrio, typo: typo, benef: benef } };
}

/* BILAN ET VALORISATION (sur 100) : null si le bilan est vide (moins de 5 mots). */
function evalBilan(nf) {
  if (nf.bilanVide || wc(nf.bilanText) < 5) return null;
  var tauxReal = Math.min(1, countSmartHits(nf.bilanText) / 2) * 25;                          /* résultats chiffrés (25) */
  var volume = sectionScore(nf.bilanText, 50, 500, 14) + clarityScore(nf.bilanText) * 6;      /* longueur + lisibilité (20) */
  var forts = countKeywordHits(nf.bilanText, RETEX_FORTS_KW) ? 10 : 0;                         /* ce qui a fonctionné (10) */
  var amelio = countKeywordHits(nf.bilanText, RETEX_AMELIO_KW) ? 10 : 0;                       /* ce qui n'a pas fonctionné (10) */
  var replic = countKeywordHits(nf.bilanText, RETEX_REPLIC_KW) ? 10 : 0;                       /* reproductibilité (10) */
  var recondPts = nf.reconduction === 'oui' ? 8 : (nf.reconduction && nf.reconduction.indexOf('peut') >= 0 ? 4 : 0); /* reconduction (8) */
  var transpPts = nf.transposition === 'oui' ? 8 : 0;                                          /* transposition (8) */
  var valTxtPts = Math.min(9, wc(nf.valorisationTxt) / 15 * 9 + (hasLiensOuTemoignages(nf) ? 3 : 0)); /* valorisation (9) */
  return Math.max(0, Math.min(100, tauxReal + volume + forts + amelio + replic + recondPts + transpPts + valTxtPts));
}


/* ============================================================================
   5. RÉFÉRENTIEL DES CRITÈRES
   Chaque critère est noté de 0 à 1 (section 6) puis classé selon ses deux seuils :
     score <  seuilAxe   -> axe de progrès
     score >= seuilFort  -> point fort
     entre les deux      -> à consolider
     score null          -> non applicable
   seuilFort = null : critère « socle », atteint par la grande majorité des fiches :
                      il peut signaler un axe de progrès, jamais un point fort.
   seuilAxe = null  : critère « bonus », valorisé s'il est renseigné, jamais un axe.
   poids : criticité du critère, utilisée pour classer les points forts (score x poids)
           et les axes de progrès ((1 - score) x poids).
   Calibrage d'origine (septembre 2026, 1 527 fiches) : seuilAxe = 1er quartile borné entre
   0,35 et 0,60 ; seuilFort = 3e quartile borné entre 0,75 et 1 ; critère socle si plus de
   60 % des fiches atteignent le niveau point fort.
   ============================================================================ */
var REFERENTIEL = [
  { key: 'description', famille: 'Description', poids: 1.3, seuilAxe: 0.6, seuilFort: 0.95,
    calcul: "50 % longueur de la description (plein score à 60 mots) + 50 % clarté de rédaction (longueur des phrases, richesse du vocabulaire).",
    axe: { label: "Détailler le déroulé de l'action", texte: "Détaillez ce que l'action fait concrètement : contenu, modalités, calendrier, lieux. Visez au moins 60 mots, en phrases courtes." },
    fort: { label: "Action décrite en détail", texte: "La description détaille concrètement le déroulé de l'action (contenu, modalités, calendrier) dans une rédaction lisible." } },
  { key: 'problematique', famille: 'Description', poids: 1.3, seuilAxe: 0.6, seuilFort: 0.95,
    calcul: "50 % longueur de la problématique (plein score à 40 mots) + 50 % clarté de rédaction.",
    axe: { label: "Développer la problématique", texte: "La problématique est trop courte ou peu lisible : exposez en quelques phrases (40 mots environ) le besoin auquel répond l'action, qui est concerné et quelle difficulté il rencontre." },
    fort: { label: "Besoin clairement exposé", texte: "La problématique expose de façon développée et lisible le besoin auquel répond l'action : qui est concerné et quelle difficulté il rencontre." } },
  { key: 'diagnostic', famille: 'Description', poids: 1.3, seuilAxe: 0.6, seuilFort: 0.9,
    calcul: "1 − (recouvrement du vocabulaire entre problématique et description ÷ 50 %). Non applicable si l'un des deux champs fait moins de 10 mots.",
    axe: { label: "Ne pas reformuler l'action dans la problématique", texte: "La problématique reprend en grande partie les mots de la description : elle décrit la solution plutôt que le constat. Appuyez-la sur des éléments propres au territoire (chiffres, observations des acteurs), sans parler de l'action." },
    fort: { label: "Constat distinct de la solution", texte: "La problématique ne reprend pas les termes de la description : le constat de départ est posé indépendamment de la solution retenue, ce qui objective le diagnostic." } },
  { key: 'ciblage', famille: 'Description', poids: 1.0, seuilAxe: 0.55, seuilFort: 0.95,
    calcul: "1 − pénalités : 3 publics ou plus (jusqu'à −0,35 ; les précisions QPV, zone rurale, filière ne comptent pas), plus de 4 thématiques (jusqu'à −0,30), 5 solutions ou plus (jusqu'à −0,35). Un ensemble coché avec certaines de ses catégories (Demandeurs d'emploi ( tous ) + RSA, Entreprises ( toutes ) + PME...) compte comme la pénalité maximale sur les publics et plafonne le score à 50 % : l'action n'est pas ciblée.",
    axe: { label: "Resserrer publics, thématiques et solutions", texte: "Trop de cases sont cochées, ou un public est coché à la fois en entier et par catégories : choisissez soit l'ensemble (Demandeurs d'emploi ( tous ), Entreprises ( toutes )), soit les seules catégories visées, et limitez les publics (moins de 3), les thématiques (4 au plus) et les solutions (moins de 5) à celles qui sont au cœur de l'action." },
    fort: { label: "Action focalisée", texte: "Peu de publics, de thématiques et de solutions sont cochés, sans mélanger un public entier et ses catégories : l'action vise un périmètre précis." } },
  { key: 'titre', famille: 'Description', poids: 0.5, seuilAxe: 0.6, seuilFort: null,
    calcul: "Plein score jusqu'à 12 mots, puis décroissance linéaire jusqu'à 0 à 24 mots.",
    axe: { label: "Raccourcir le titre", texte: "Le titre dépasse 12 mots : raccourcissez-le pour qu'il reste lisible dans les listes et les tableaux de bord, en renvoyant les détails à la description." },
    fort: { label: "Titre concis", texte: "Le titre compte 12 mots au plus : il est facile à repérer dans les listes et les tableaux de bord." } },
  { key: 'impact_usager', famille: 'Impact usager', poids: 2.0, seuilAxe: 0.6, seuilFort: null,
    calcul: "1 si au moins un public est identifié : personnes (demandeurs d'emploi, jeunes, salariés...), entreprises, employeurs ou partenaires (professionnels de l'insertion, décideurs / financeurs) ; 0 si aucun public n'est coché ou seulement « Autre(s) ».",
    axe: { label: "Identifier le public visé", texte: "Aucun public n'est identifié (aucune case cochée, ou seulement « Autre(s) ») : cochez les personnes, les entreprises ou les partenaires à qui l'action bénéficie." },
    fort: { label: "Public visé identifié", texte: "Le public bénéficiaire de l'action est identifié : personnes, entreprises ou partenaires." } },
  { key: 'resultats', famille: 'Impact usager', poids: 2.0, seuilAxe: 0.45, seuilFort: 0.75,
    calcul: "60 % longueur des indicateurs de résultat (plein score à 20 mots) + 20 % clarté (si 6 mots ou plus) + 20 % si un objectif à la fois chiffré (nombre, taux, pourcentage) et daté (échéance, durée, période) est détecté dans les indicateurs de suivi ou de résultat.",
    axe: { label: "Chiffrer et dater les objectifs de résultat", texte: "Les indicateurs de résultat sont absents, vagues ou sans échéance : fixez une cible chiffrée (nombre, taux) et une date ou une durée (ex. « 30 entrées en formation d'ici juin »)." },
    fort: { label: "Objectifs chiffrés et datés", texte: "Les indicateurs de résultat fixent une cible chiffrée assortie d'une échéance (ex. « 80 % en emploi à 6 mois ») : l'atteinte des objectifs pourra être vérifiée." } },
  { key: 'beneficiaires', famille: 'Impact usager', poids: 1.0, seuilAxe: null, seuilFort: 1,
    calcul: "Bonus : 1 si le nombre de bénéficiaires est renseigné, quelle que soit sa valeur (un petit nombre peut correspondre à un test avant passage à l'échelle). Non évalué sinon (jamais un axe de progrès).",
    axe: { label: "Renseigner le nombre de bénéficiaires", texte: "Indiquez le nombre de bénéficiaires visés ou touchés, même modeste : il traduit l'ambition de l'action." },
    fort: { label: "Ambition chiffrée", texte: "Le nombre de bénéficiaires est renseigné : la fiche affiche l'ambition de l'action, même modeste (un petit volume peut correspondre à un test avant passage à l'échelle)." } },
  { key: 'suivi', famille: 'Pilotage', poids: 1.3, seuilAxe: 0.6, seuilFort: 1,
    calcul: "Longueur des indicateurs de suivi (plein score à 15 mots). Non applicable aux actions de 60 jours ou moins.",
    axe: { label: "Définir des indicateurs de suivi", texte: "Pour une action de plus de 60 jours, précisez comment son avancement sera mesuré en cours de route (nombre de participants, d'ateliers, d'entretiens...), distinctement des résultats finaux." },
    fort: { label: "Indicateurs de suivi définis", texte: "Des indicateurs mesurent l'avancement de l'action pendant son déroulement (participants, ateliers réalisés, entretiens...)." } },
  { key: 'etapes', famille: 'Pilotage', poids: 1.0, seuilAxe: 0.6, seuilFort: 1,
    calcul: "50 % nombre d'étapes (plein score à 3) + 50 % détail moyen par étape (plein score à 12 mots). Non applicable aux actions de 60 jours ou moins.",
    axe: { label: "Découper l'action en étapes", texte: "Pour une action de plus de 60 jours, décrivez au moins 3 étapes, chacune en une phrase d'une douzaine de mots : une date seule ne suffit pas." },
    fort: { label: "Mise en œuvre jalonnée", texte: "Au moins 3 étapes de mise en œuvre sont décrites, chacune avec une explication : le calendrier de l'action est lisible." } },
  { key: 'moyens', famille: 'Pilotage', poids: 0.9, seuilAxe: 0.35, seuilFort: 0.75,
    calcul: "50 % « Ressource mobilisable » + 50 % « Moyens humains et financiers », chacun à plein score dès 10 mots : un champ non renseigné divise le score par deux.",
    axe: { label: "Détailler les moyens mobilisés", texte: "Les moyens sont absents ou résumés en quelques mots : précisez les ressources mobilisables (aides, dispositifs, locaux) et les moyens humains et financiers (temps, budget). Sans ressource identifiée, recherchez les aides locales, départementales ou régionales existantes ; sans moyens humains et financiers, le retour sur investissement sera difficile à mesurer dans le bilan." },
    fort: { label: "Moyens détaillés", texte: "Les ressources mobilisables et les moyens humains et financiers sont détaillés : l'investissement consenti est lisible et le retour sur investissement pourra être mesuré." } },
  { key: 'diversite_acteurs', famille: 'Pilotage', poids: 0.8, seuilAxe: 0.6, seuilFort: null,
    calcul: "Nombre d'acteurs de l'équipe et du partenariat (plein score à 6).",
    axe: { label: "Élargir le partenariat", texte: "Peu d'acteurs sont associés : identifiez les partenaires qui pourraient renforcer l'action (entreprises, associations, formation, collectivités...) et cochez-les s'ils y contribuent." },
    fort: { label: "Partenariat étendu", texte: "Six acteurs ou plus sont associés à l'action." } },
  { key: 'roles', famille: 'Pilotage', poids: 1.2, seuilAxe: 0.35, seuilFort: 0.75,
    calcul: "Acteurs cochés dont le rôle est décrit dans le champ « Rôles » (nom de l'acteur, sigle ou variantes usuelles), rapportés à l'ensemble des acteurs cochés : idéalement, chaque acteur identifié a un rôle. 0 si le champ fait moins de 3 mots. Non applicable si aucun acteur identifiable n'est coché.",
    axe: { label: "Attribuer un rôle à chaque acteur", texte: "Le champ « Rôles » ne décrit pas la contribution de chaque acteur coché : idéalement, chaque acteur identifié a un rôle clairement décrit (repérage, locaux, financement, animation...), plutôt qu'une formule collective comme « co-pilotage »." },
    fort: { label: "Qui fait quoi", texte: "Le champ « Rôles » décrit la contribution d'au moins trois acteurs cochés sur quatre : la répartition des tâches est explicite." } },
  { key: 'vigilance', famille: 'Pilotage', poids: 0.6, seuilAxe: 0.35, seuilFort: 0.8,
    calcul: "Longueur du champ « Points d'attention » (plein score à 15 mots).",
    axe: { label: "Identifier les points de vigilance", texte: "Le champ « Points d'attention » est vide ou très bref : listez les risques qui pourraient compromettre l'action et la façon de les prévenir." },
    fort: { label: "Risques anticipés", texte: "Les points d'attention identifient les risques propres à l'action (mobilisation du public, dépendance à un acteur, calendrier)." } },
  { key: 'maj', famille: 'Pilotage', poids: 0.8, seuilAxe: 0.35, seuilFort: 0.9,
    calcul: "Fiche terminée ou abandonnée : 1 (statut à jour, le bilan est évalué à part) ; sinon 1 − (jours depuis la dernière mise à jour ÷ 365).",
    axe: { label: "Actualiser la fiche", texte: "La dernière mise à jour date de plusieurs mois : actualisez le statut et l'avancement à chaque jalon franchi." },
    fort: { label: "Fiche actualisée", texte: "La fiche a été mise à jour récemment, ou l'action est close (terminée ou abandonnée) : son statut reflète la réalité." } },
  { key: 'fil_eau', famille: 'Pilotage', poids: 0.9, seuilAxe: 0.6, seuilFort: null,
    calcul: "Deux contrôles, chacun compté s'il est applicable : la fiche a été créée au plus tard à la date de fin de l'étape 1 (pas de saisie a posteriori) ; elle a été mise à jour au moins une fois après le jour de sa création (contrôle appliqué aux fiches créées depuis plus de 30 jours). Score = part des contrôles respectés. Non applicable si aucune de ces dates n'est disponible.",
    axe: { label: "Tenir la fiche au fil de l'eau", texte: "La fiche a été saisie après le démarrage de l'action ou n'a jamais été mise à jour depuis sa création : l'outil peut servir de reporting au fil de l'eau, en complément des outils de suivi utilisés pendant l'action, plutôt que de support final rempli une fois l'action terminée. Mettez-la à jour à chaque étape, puis a posteriori pour saisir un bilan à chaud et, pour les actions de plus grande envergure, un bilan à froid." },
    fort: { label: "Fiche tenue au fil de l'eau", texte: "La fiche a été créée dès le lancement de l'action et mise à jour depuis : elle sert de reporting au fil de l'eau et non seulement de support final." } },
  { key: 'cadre', famille: 'Pilotage', poids: 0.8, seuilAxe: null, seuilFort: 1,
    calcul: "Bonus : 1 si la question « Cette action s'inscrit-elle dans le cadre de : » est renseignée. Non évalué sinon (jamais un axe de progrès). Apporte aussi un bonus de 5 points au score de la description.",
    axe: { label: "Indiquer le cadre de l'action", texte: "Indiquez dans quel cadre s'inscrit l'action (champ « Cette action s'inscrit-elle dans le cadre de »)." },
    fort: { label: "Convergence des instances", texte: "La fiche indique le cadre dans lequel s'inscrit l'action (question « Cette action s'inscrit-elle dans le cadre de ») : une bonne pratique de convergence entre les instances du réseau." } },
  { key: 'bilan', famille: 'Bilan et valorisation', poids: 1.5, seuilAxe: 0.35, seuilFort: 0.75,
    calcul: "Bilan vide (moins de 5 mots) : 0, plafonné à 0,1 si l'action est terminée, abandonnée ou si la date de fin est dépassée ; sinon bilan analytique : 40 % longueur (plein score à 60 mots) + 20 % clarté + 20 % résultats chiffrés + 20 % retour d'expérience (ce qui a fonctionné ou non). Non applicable si le bilan est vide et que l'action est en cours avant son échéance.",
    axe: { label: "Rédiger un bilan analytique", texte: "L'action est close ou échue et le bilan est absent ou succinct : chiffrez les résultats obtenus et expliquez ce qui a fonctionné et ce qui n'a pas fonctionné." },
    fort: { label: "Bilan analytique", texte: "Le bilan chiffre les résultats obtenus et explique ce qui a fonctionné ou non : il peut éclairer d'autres territoires." } },
  { key: 'efficacite', famille: 'Bilan et valorisation', poids: 1.0, seuilAxe: 0.6, seuilFort: null,
    calcul: "Applicable lorsque le bilan est saisi : 1 si l'efficacité de l'action est auto-évaluée (note de 0 à 10), 0 sinon. Non évalué si la note n'apparaît pas sur la fiche.",
    axe: { label: "Noter l'efficacité de l'action", texte: "Le bilan est saisi mais l'efficacité n'est pas notée : attribuez une note de 0 à 10, trace minimale d'une évaluation qualitative." },
    fort: { label: "Efficacité auto-évaluée", texte: "L'efficacité de l'action est notée (0 à 10) en complément du bilan : une évaluation qualitative a été faite." } },
  { key: 'valorisation', famille: 'Bilan et valorisation', poids: 1.0, seuilAxe: 0.6, seuilFort: 0.8,
    calcul: "Reconduction (oui 40 %, peut-être 20 %) + transposition (oui 40 %) + texte de valorisation (40 % à 15 mots) + lien vers un article de presse, une vidéo, un site web, un post LinkedIn... (20 %), plafonné à 100 %. Non applicable si aucune de ces informations n'est renseignée.",
    axe: { label: "Préciser les suites de l'action", texte: "Indiquez si l'action sera reconduite, si elle est transposable à d'autres territoires et comment elle a été diffusée (retour d'expérience, communication), avec si possible un lien vers un article de presse, une vidéo, un site web ou un post LinkedIn." },
    fort: { label: "Suites de l'action précisées", texte: "La fiche indique si l'action sera reconduite, si elle est transposable ailleurs et comment elle a été diffusée (lien vers un article, une vidéo, un post...)." } }
];
var REFERENTIEL_BY_KEY = {};
REFERENTIEL.forEach(function (c) { REFERENTIEL_BY_KEY[c.key] = c; });


/* ============================================================================
   6. CALCUL DES CRITÈRES
   Une fonction par clé du référentiel. Chacune reçoit :
     nf  : la fiche normalisée (voir lireFicheDepuisEcran, section 9)
     ctx : le contexte commun calculé une fois (voir contexte() ci-dessous)
   et renvoie un score entre 0 et 1, ou null si le critère n'est pas applicable.
   ============================================================================ */

/* Contexte commun à plusieurs critères. */
function contexte(nf, today) {
  var cloturee = PARAMS.statutsClotures.indexOf(nf.statut) >= 0;
  var overdue = !!(nf.dFin && nf.dFin < today);
  var ageJours = nf.dCreation ? (today - nf.dCreation) / JOUR_MS : 0;
  return {
    today: today,
    cloturee: cloturee,                       /* action terminée ou abandonnée */
    overdue: overdue,                         /* date de fin prévue dépassée */
    echeance: cloturee || overdue,            /* le bilan est attendu */
    staleDays: joursDepuis(nf.dMaj, today),   /* jours depuis la dernière mise à jour */
    /* action longue : suivi et étapes attendus */
    actionLongue: !!(nf.dCreation && nf.dFin && (nf.dFin - nf.dCreation) / JOUR_MS > PARAMS.dureeActionLongueJours),
    bilanMots: wc(nf.bilanText),
    bilanVide: nf.bilanVide || wc(nf.bilanText) < 5,
    /* Fil de l'eau, contrôle 1 : fiche créée après la date de fin de l'étape 1 (null si dates absentes). */
    saisieTardive: (nf.dCreation && nf.dEtape1) ? (nf.dCreation.toDateString() !== nf.dEtape1.toDateString() && nf.dCreation > nf.dEtape1) : null,
    /* Fil de l'eau, contrôle 2 : dernière mise à jour le jour de la création, fiche de plus de 30 jours. */
    jamaisMaj: (nf.dCreation && nf.dMaj && ageJours > PARAMS.filEauAgeMinJours) ? nf.dMaj.toDateString() === nf.dCreation.toDateString() : null,
    envergure: !!((nf.dCreation && nf.dFin && (nf.dFin - nf.dCreation) / JOUR_MS > PARAMS.envergureDureeJours) ||
      (typeof nf.beneficiaires === 'number' && nf.beneficiaires >= PARAMS.envergureBeneficiaires))
  };
}

var CALCULS = {
  /* Description : 50 % longueur (plein score à 60 mots) + 50 % lisibilité. */
  description: function (nf) {
    return Math.min(1, wc(nf.description) / 60) * 0.5 + clarityScore(nf.description) * 0.5;
  },
  /* Problématique : 50 % longueur (plein score à 40 mots) + 50 % lisibilité. */
  problematique: function (nf) {
    return Math.min(1, wc(nf.problematique) / 40) * 0.5 + clarityScore(nf.problematique) * 0.5;
  },
  /* Diagnostic : la problématique ne doit pas reprendre le vocabulaire de la description.
     Recouvrement de 50 % ou plus = 0. Non applicable si l'un des deux textes < 10 mots. */
  diagnostic: function (nf) {
    if (wc(nf.description) < 10 || wc(nf.problematique) < 10) return null;
    var sim = jaccardSimilarity(nf.description, nf.problematique);
    return Math.max(0, Math.min(1, 1 - sim / 0.5));
  },
  /* Ciblage : 1 moins les pénalités pour trop de publics (dès 3, précisions exclues),
     thématiques (plus de 4) et solutions (dès 5). Un ensemble coché avec certaines de ses
     catégories (Demandeurs d'emploi ( tous ) + RSA...) : pénalité maximale et score plafonné
     à 0,5 (sous le seuil d'axe de progrès). Voir analysePublics (section 3). */
  ciblage: function (nf) {
    var pen = penalitePublics(nf.publics, 0.35);
    if (nf.thematiques.length > 4) pen += Math.min(1, (nf.thematiques.length - 4) / 6) * 0.3;
    if (nf.solutions.length >= 5) pen += Math.min(1, (nf.solutions.length - 4) / 8) * 0.35;
    var score = Math.max(0, 1 - pen);
    return analysePublics(nf.publics).conflits.length ? Math.min(score, 0.5) : score;
  },
  /* Titre : plein score jusqu'à 12 mots, puis baisse jusqu'à 0 à 24 mots. */
  titre: function (nf) {
    var n = wc(nf.titre);
    return Math.min(1, n <= 12 ? 1 : Math.max(0, 1 - (n - 12) / 12));
  },
  /* Public visé identifié : 1 si au moins un public est identifié (personnes, entreprises,
     employeurs ou partenaires), 0 si aucun public ou seulement « Autre(s) ». */
  impact_usager: function (nf) {
    return isUserFacing(nf.publics) ? 1 : 0;
  },
  /* Objectifs de résultat : 60 % longueur des indicateurs de résultat (plein à 20 mots)
     + 20 % lisibilité (dès 6 mots) + 20 % si un objectif chiffré ET daté est détecté. */
  resultats: function (nf) {
    var n = wc(nf.indicResultats);
    return Math.min(1, Math.min(1, n / 20) * 0.6 + (n >= 6 ? clarityScore(nf.indicResultats) : 0) * 0.2 +
      (hasObjectifChiffreDate(nf.indicSuivi + ' ' + nf.indicResultats) ? 0.2 : 0));
  },
  /* Bénéficiaires (bonus) : 1 si renseignés, sinon non applicable. */
  beneficiaires: function (nf) {
    return hasBeneficiaires(nf) ? 1 : null;
  },
  /* Indicateurs de suivi : plein score à 15 mots. Actions longues uniquement. */
  suivi: function (nf, ctx) {
    return ctx.actionLongue ? Math.min(1, wc(nf.indicSuivi) / 15) : null;
  },
  /* Étapes : 50 % nombre d'étapes (plein à 3) + 50 % mots moyens par étape (plein à 12).
     Actions longues uniquement. */
  etapes: function (nf, ctx) {
    if (!ctx.actionLongue) return null;
    var mots = nf.etapeWordCounts || [];
    if (!mots.length) return 0;
    var moyenne = mots.reduce(function (s, w) { return s + w; }, 0) / mots.length;
    return Math.min(1, mots.length / 3) * 0.5 + Math.min(1, moyenne / 12) * 0.5;
  },
  /* Moyens : 50 % « Ressource mobilisable » + 50 % « Moyens humains et financiers », chacun
     à plein score dès 10 mots. Un champ non renseigné divise le score par deux. */
  moyens: function (nf) {
    return 0.5 * Math.min(1, wc(nf.ressources) / 10) + 0.5 * Math.min(1, wc(nf.moyens) / 10);
  },
  /* Diversité des acteurs : plein score à 6 acteurs cochés. */
  diversite_acteurs: function (nf) {
    return Math.min(1, nf.acteurs.length / 6);
  },
  /* Rôles : acteurs cochés retrouvés dans le champ « Rôles » (table ACTEURS_ALIAS), rapportés
     à l'ensemble des acteurs cochés : idéalement, chaque acteur identifié a un rôle.
     0 si « Rôles » < 3 mots. Non applicable si aucun acteur reconnu n'est coché. */
  roles: function (nf) {
    var d = rolesDetail(nf);
    if (!d.n) return null;
    return d.court ? 0 : d.trouves / d.n;
  },
  /* Points de vigilance : plein score à 15 mots dans « Points d'attention ». */
  vigilance: function (nf) {
    return Math.min(1, wc(nf.pointAttention) / 15);
  },
  /* Fiche actualisée : 1 si l'action est close, sinon baisse linéaire jusqu'à 0 après
     majObsoleteJours sans mise à jour. */
  maj: function (nf, ctx) {
    return ctx.cloturee ? 1 : Math.max(0, 1 - (ctx.staleDays || 0) / PARAMS.majObsoleteJours);
  },
  /* Fil de l'eau : part des contrôles applicables respectés (saisie tardive, jamais mise à jour). */
  fil_eau: function (nf, ctx) {
    var controles = [ctx.saisieTardive, ctx.jamaisMaj].filter(function (x) { return x != null; });
    return controles.length ? controles.filter(function (x) { return !x; }).length / controles.length : null;
  },
  /* Cadre de l'action (bonus) : 1 si « Cette action s'inscrit-elle dans le cadre de » est renseigné. */
  cadre: function (nf) {
    return (nf.rattachement && nf.rattachement.length) ? 1 : null;
  },
  /* Bilan analytique. Bilan vide : non applicable avant l'échéance, 0 après.
     Sinon : 40 % longueur (plein à 60 mots) + 20 % lisibilité (dès 6 mots)
     + 20 % résultats chiffrés + 20 % retour d'expérience (ce qui a fonctionné ou non). */
  bilan: function (nf, ctx) {
    if (ctx.bilanVide) return (nf.dFin && !ctx.echeance) ? null : 0;
    var n = ctx.bilanMots;
    return Math.min(1, n / 60) * 0.4 + (n >= 6 ? clarityScore(nf.bilanText) * 0.2 : 0) +
      (countSmartHits(nf.bilanText) ? 0.2 : 0) +
      (countKeywordHits(nf.bilanText, RETEX_FORTS_KW) || countKeywordHits(nf.bilanText, RETEX_AMELIO_KW) ? 0.2 : 0);
  },
  /* Efficacité auto-évaluée : applicable si le bilan est saisi ; 1 si une note est donnée.
     nf.efficacite === undefined : information absente de la page, critère non évalué. */
  efficacite: function (nf, ctx) {
    if (ctx.bilanVide || nf.efficacite === undefined) return null;
    return nf.efficacite != null ? 1 : 0;
  },
  /* Suites de l'action : reconduction (oui 0,4 ; peut-être 0,2) + transposition (oui 0,4)
     + texte de valorisation (0,4 à 15 mots) + lien (article, vidéo, site, post : 0,2), plafonné à 1. Non applicable si rien n'est renseigné. */
  valorisation: function (nf) {
    if (nf.reconduction == null && nf.transposition == null && !nf.valorisationTxt) return null;
    var recond = nf.reconduction === 'oui' ? 0.4 : (nf.reconduction && String(nf.reconduction).indexOf('peut') >= 0 ? 0.2 : 0);
    return Math.min(1, recond + (nf.transposition === 'oui' ? 0.4 : 0) + Math.min(1, wc(nf.valorisationTxt) / 15) * 0.4 +
      (hasLienValorisation(nf) ? 0.2 : 0));
  }
};

/* Contrôle de cohérence au chargement : chaque critère du référentiel a sa fonction de calcul. */
REFERENTIEL.forEach(function (c) {
  if (typeof CALCULS[c.key] !== 'function' && window.console) console.error('[Évaluation fiche action] Critère sans calcul : ' + c.key);
});


/* ============================================================================
   7. ÉVALUATION D'UNE FICHE
   ============================================================================ */
function evaluateFiche(nf, refDate) {
  var today = refDate || new Date();
  var ctx = contexte(nf, today);

  /* Scores des critères (0 à 1 ou null). */
  var subs = {};
  REFERENTIEL.forEach(function (c) { subs[c.key] = CALCULS[c.key] ? CALCULS[c.key](nf, ctx) : null; });

  /* Sous-scores des familles et score global : moyenne pondérée des seules familles évaluées. */
  var evalDesc = evalDescription(nf), evalImp = evalImpact(nf), evalBil = evalBilan(nf);
  var P = PARAMS.poidsFamilles;
  var wSum = P.description + P.impact, weightedSum = P.description * evalDesc.total + P.impact * evalImp.total;
  var excludedCriteria = [];
  var bilanNotYetDue = evalBil == null && !!nf.dFin && !ctx.echeance;
  if (evalBil != null) { wSum += P.bilan; weightedSum += P.bilan * evalBil; }
  else if (bilanNotYetDue) excludedCriteria.push({ label: 'Bilan et valorisation', reason: "l'action n'est pas encore arrivée à échéance (fin prévue le " + nf.dFin.toLocaleDateString('fr-FR') + ')' });
  else excludedCriteria.push({ label: 'Bilan et valorisation', reason: 'bilan non renseigné' });
  excludedCriteria.push({ label: 'Caractère innovant', reason: 'non calculable sur une fiche isolée, nécessite de comparer au reste du réseau' });

  return {
    globalScore: wSum ? weightedSum / wSum : 0,
    evalDescription: evalDesc, evalImpact: evalImp, evalBilan: evalBil,
    excludedCriteria: excludedCriteria,
    subs: subs,
    userFacing: evalImp.userFacing, overdue: ctx.overdue, staleDays: ctx.staleDays,
    bilanVide: ctx.bilanVide, bilanNotYetDue: bilanNotYetDue,
    filEau: { saisieTardive: ctx.saisieTardive, jamaisMaj: ctx.jamaisMaj, envergure: ctx.envergure }
  };
}


/* ============================================================================
   8. RESTITUTION : POINTS FORTS ET AXES DE PROGRÈS
   ============================================================================ */

/* Niveau d'un critère selon ses seuils : 'axe', 'consolider', 'fort' ou 'na'. */
function niveauCritere(key, v) {
  var c = REFERENTIEL_BY_KEY[key];
  if (v == null || !c) return 'na';
  if (c.seuilAxe != null && v < c.seuilAxe) return 'axe';
  if (c.seuilFort != null && v >= c.seuilFort - 1e-9) return 'fort';
  return 'consolider';
}

/* Sélection : points forts classés par score x poids, axes par (1 - score) x poids.
   Pour que chaque fiche ait au moins un de chaque, un repli s'applique si une liste est vide :
   - aucun point fort : le critère « à consolider » le mieux classé (hors critères socle) ;
   - aucun axe : le critère non point fort le plus faible.
   Les éléments issus du repli sont marqués relatif = true. Les deux listes restent disjointes. */
function selectRestitution(subs, nAxes, nForts) {
  var items = REFERENTIEL.filter(function (c) { return subs[c.key] != null; }).map(function (c) {
    var v = subs[c.key];
    return { key: c.key, v: v, niveau: niveauCritere(c.key, v), prioriteAxe: (1 - v) * c.poids, prioriteFort: v * c.poids };
  });
  var byAxe = function (a, b) { return b.prioriteAxe - a.prioriteAxe; };
  var byFort = function (a, b) { return b.prioriteFort - a.prioriteFort; };
  var forts = items.filter(function (x) { return x.niveau === 'fort'; }).sort(byFort);
  if (!forts.length) {
    var cf = items.filter(function (x) { return x.niveau === 'consolider' && REFERENTIEL_BY_KEY[x.key].seuilFort != null; }).sort(byFort)[0];
    if (cf) forts = [Object.assign({}, cf, { relatif: true })];
  }
  var axes = items.filter(function (x) { return x.niveau === 'axe'; }).sort(byAxe);
  if (!axes.length) {
    var ca = items.filter(function (x) { return x.niveau !== 'fort' && !forts.some(function (f) { return f.key === x.key; }); }).sort(byAxe)[0];
    if (ca) axes = [Object.assign({}, ca, { relatif: true })];
  }
  return { axes: axes.slice(0, nAxes), forts: forts.slice(0, nForts) };
}

/* Texte détaillé de l'axe « fil de l'eau » selon le ou les contrôles non respectés. */
function texteFilEau(fe) {
  var parts = [];
  if (fe && fe.saisieTardive) parts.push("La fiche a été créée après la fin de l'étape 1 : l'outil peut servir de reporting au fil de l'eau, en parallèle des outils de suivi utilisés pendant le déroulé de l'action, plutôt que de support final rempli a posteriori.");
  if (fe && fe.jamaisMaj) parts.push("La fiche n'a pas été mise à jour depuis le jour de sa création : actualisez-la régulièrement pendant le déroulement de l'action, puis a posteriori pour saisir un bilan à chaud" +
    (fe.envergure ? " et, s'agissant d'une action d'envergure, un bilan à froid quelques mois plus tard." : " (et un bilan à froid pour les actions de plus grande envergure)."));
  return parts.length ? parts.join(' ') : REFERENTIEL_BY_KEY.fil_eau.axe.texte;
}


/* ============================================================================
   9. LECTURE DE LA FICHE À L'ÉCRAN
   Transforme la modale « Plus d'informations sur l'action » en objet fiche normalisé.
   Seule partie dépendante du gabarit HTML de l'outil : à adapter s'il évolue.
   Les repères utilisés sont les intitulés affichés (h4, h5, p.emphasis) et les
   composants Angular (app-infos-generales-restitution, app-moyens-pilotage-restitution,
   app-etapes-restitution, app-bilan-restitution).
   ============================================================================ */

/* Texte visible d'un élément, espaces normalisés, retours à la ligne conservés. */
function txt(el) { return el ? (el.textContent || '').replace(/\u00A0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim() : ''; }
/* « Non renseigné », « - » ou vide. */
function vide(s) { return !s || /^non renseign/i.test(s.trim()) || /^-+$/.test(s.trim()); }
function clean(s) { return vide(s) ? '' : s; }
/* Libellé comparable : minuscules, sans accents, espaces simples. */
function normLabel(s) { return sansAccents(normApo(s || '')).replace(/\s+/g, ' ').trim(); }

/* Section (carte) dont l'intitulé h4/h5 commence par le libellé donné. */
function sectionParTitre(root, libelle) {
  var cible = normLabel(libelle), hs = root.querySelectorAll('h4, h5');
  for (var i = 0; i < hs.length; i++) {
    if (normLabel(txt(hs[i])).indexOf(cible) === 0) return hs[i].closest('section') || hs[i].parentElement;
  }
  return null;
}

/* Étiquettes (.tag-content) de la première liste d'une section, sans les précisions
   affichées dessous (ex. « Filière / secteur d'activité : ... »). */
function tagsDeSection(sec) {
  if (!sec) return [];
  var ul = sec.querySelector('.carte-formulaire-body ul') || sec.querySelector('ul');
  return ul ? Array.prototype.map.call(ul.querySelectorAll('.tag-content'), txt).filter(Boolean) : [];
}

/* Valeur d'un champ affiché « intitulé puis valeur » : l'intitulé est un h5, un
   p.emphasis, un label..., la valeur est l'élément suivant. Plusieurs libellés possibles
   (le premier trouvé l'emporte), comparés sur le début du texte. */
function champ(root, libelles) {
  if (!root) return null;
  libelles = [].concat(libelles).map(normLabel);
  var cands = root.querySelectorAll('h5, h6, p.emphasis, .emphasis, label, dt, strong, b');
  for (var i = 0; i < cands.length; i++) {
    var l = normLabel(txt(cands[i]));
    if (!l || l.length > 140) continue;
    if (!libelles.some(function (x) { return l.indexOf(x) === 0; })) continue;
    var sib = cands[i].nextElementSibling;
    if (sib) {
      if (sib.classList.contains('elementsLignes')) return Array.prototype.map.call(sib.querySelectorAll('.tag-content'), txt).join(' ; '); /* étiquettes */
      var spans = sib.querySelectorAll(':scope > span');
      if (spans.length > 1) return Array.prototype.map.call(spans, txt).join('\n');                                                         /* liste de lignes */
      return txt(sib);
    }
    /* Intitulé et valeur dans le même élément parent : on retire l'intitulé. */
    var p = cands[i].parentElement;
    if (p) return txt(p).slice(txt(cands[i]).length).replace(/^\s*:\s*/, '').trim();
  }
  return null;
}

/* Date écrite après un intitulé (« Créée le 9 novembre 2026 »). */
function dateApres(texte, marqueur) {
  var t = normApo(texte), f = findMarker(t, marqueur);
  return f ? parseFrenchDate(t.slice(f.index + f.length, f.index + f.length + 60)) : null;
}

/* Réponse Oui / Non / Peut-être -> 'oui' | 'non' | 'peut-être' | null. */
function ouiNon(v) {
  if (v == null) return null;
  var s = sansAccents(v);
  if (!s || /non renseign/.test(s)) return null;
  if (/^oui/.test(s)) return 'oui';
  if (/peut/.test(s)) return 'peut-être';
  if (/^non/.test(s)) return 'non';
  return s;
}

/* Repères indispensables à la lecture : s'ils sont introuvables (évolution de l'outil de
   consultation), le panneau le signale pour ne pas présenter un score faussé sans alerte.
   Chaque repère : libellé affiché, fonction de détection sur la modale. */
var REPERES_LECTURE = [
  { label: 'informations générales', trouve: function (r) { return !!r.querySelector('app-infos-generales-restitution'); } },
  { label: 'description', trouve: function (r) { return !!r.querySelector('.card-description p') || champ(r, 'Description') != null; } },
  { label: 'thématiques', trouve: function (r) { return !!sectionParTitre(r, 'THÉMATIQUES'); } },
  { label: 'publics ciblés', trouve: function (r) { return !!sectionParTitre(r, 'PUBLICS CIBLÉS'); } },
  { label: 'solutions mobilisées', trouve: function (r) { return !!sectionParTitre(r, 'SOLUTIONS MOBILISÉES'); } },
  { label: 'équipe et partenariat', trouve: function (r) { return !!sectionParTitre(r, 'ÉQUIPE & PARTENARIAT'); } },
  { label: 'moyens et pilotage', trouve: function (r) { return !!(r.querySelector('app-moyens-pilotage-restitution') || sectionParTitre(r, 'MOYENS & PILOTAGE')); } },
  { label: 'étapes', trouve: function (r) { return !!r.querySelector('app-etapes-restitution'); } },
  { label: 'bilan', trouve: function (r) { return !!r.querySelector('app-bilan-restitution'); } }
];

/* Objet fiche normalisé (mêmes champs que l'export Excel utilisé par l'outil d'évaluation en lot). */
function lireFicheDepuisEcran(dialog) {
  var root = dialog || document;

  /* Onglet 1 - informations générales : titre, statut, dates, description, problématique. */
  var infos = root.querySelector('app-infos-generales-restitution') || root;
  var titre = txt(infos.querySelector('.carte-formulaire-header h4')) || txt(root.querySelector('.modal-title')).replace(/^.*?action\s*:\s*/i, '');
  var statut = txt(infos.querySelector('.status-content')).replace(/^Statut\s*:\s*/i, '').trim();
  var STATUTS = ['En attente', 'En cours', 'Terminée', 'Abandonnée', 'À venir', 'Brouillon'];
  statut = STATUTS.filter(function (s) { return normLabel(statut).indexOf(normLabel(s)) === 0; })[0] || statut;
  var bodyInfos = txt(infos.querySelector('.carte-formulaire-body'));
  var description = clean(txt(infos.querySelector('.card-description p')) || champ(infos, 'Description') || '');
  var problematique = clean(champ(infos, 'Problématique identifiée') || '');

  /* Onglet 1 - cartes à étiquettes. */
  var secPorteurs = sectionParTitre(root, "PORTEURS DE L'ACTION");
  var secThem = sectionParTitre(root, 'THÉMATIQUES');
  var secPublics = sectionParTitre(root, 'PUBLICS CIBLÉS');
  var secSol = sectionParTitre(root, 'SOLUTIONS MOBILISÉES');
  var secEquipe = sectionParTitre(root, 'ÉQUIPE & PARTENARIAT');
  var secMoyens = root.querySelector('app-moyens-pilotage-restitution') || sectionParTitre(root, 'MOYENS & PILOTAGE');

  /* « Cette action s'inscrit-elle dans le cadre de : » (question absente des anciennes fiches) :
     carte à étiquettes ou champ texte. */
  var secCadre = sectionParTitre(root, "Cette action s'inscrit-elle dans le cadre");
  var rattachement = secCadre ? tagsDeSection(secCadre) : [];
  /* Nouvelle version de l'outil (fin 2026) : bloc « Cadres de l'action » dans les informations générales. */
  if (!rattachement.length) {
    var vCadres = champ(infos, "Cadres de l'action");
    if (vCadres && !vide(vCadres)) rattachement = vCadres.split(/\n|;/).map(function (s) { return s.trim(); }).filter(Boolean);
  }
  if (!rattachement.length) {
    var vCadre = champ(root, "Cette action s'inscrit-elle dans le cadre");
    if (vCadre && !vide(vCadre)) rattachement = vCadre.split(/\n|;|,/).map(function (s) { return s.trim(); }).filter(Boolean);
  }

  /* Bénéficiaires : premier nombre du champ, sinon texte brut. */
  var benefTxt = champ(secMoyens, "Bénéficiaires de l'action"), benef = null;
  if (benefTxt && !vide(benefTxt)) { var m = benefTxt.replace(/\s/g, '').match(/\d+([.,]\d+)?/); benef = m ? parseFloat(m[0].replace(',', '.')) : benefTxt; }

  /* Onglet 2 - étapes : une carte « Étape N°x » par étape, date « Termine le ... » en étiquette. */
  var etapesRoot = root.querySelector('app-etapes-restitution');
  var etapeCards = etapesRoot ? Array.prototype.filter.call(etapesRoot.querySelectorAll('section'), function (s) {
    /* h5 d'abord : la première carte contient aussi le titre h4 « Étapes de l'action ». */
    return /etape\s*n\s*°?\s*\d+/i.test(sansAccents(txt(s.querySelector('h5') || s.querySelector('h4'))));
  }) : [];
  var etapeWordCounts = [], dEtape1 = null;
  etapeCards.forEach(function (s, i) {
    if (i === 0) dEtape1 = dateApres(txt(s.querySelector('.card-step-tag')) || txt(s), 'Termine le');
    etapeWordCounts.push(wc(txt(s.querySelector('.carte-formulaire-body'))));
  });

  /* Onglet 3 - bilan : « Aucun bilan n'a encore été réalisé » (.block-indispo) = pas de bilan.
     Sinon, intitulés attendus d'après le formulaire de saisie ; à défaut, tout le texte de l'onglet. */
  var bilanRoot = root.querySelector('app-bilan-restitution');
  var bilanTxtBrut = txt(bilanRoot);
  var bilanVide = !bilanRoot || !!bilanRoot.querySelector('.block-indispo') ||
    /Aucun[\s\S]{0,10}bilan[\s\S]{0,15}n[\s\S]{0,5}a[\s\S]{0,15}(encore|pas)[\s\S]{0,20}r\u00e9alis/i.test(bilanTxtBrut);
  var bilanText = '', efficacite, reconduction = null, transposition = null, valorisationTxt = '';
  if (!bilanVide) {
    bilanText = clean(champ(bilanRoot, ['Principaux résultats', 'Résultats', 'Bilan']) || '');
    if (wc(bilanText) < 5) bilanText = bilanTxtBrut;
    var eff = champ(bilanRoot, ["Efficacité de l'action", 'Efficacité']);
    if (eff == null) { var me = /Efficacit[ée][^\d]{0,60}(\d{1,2})(?:\s*\/\s*10)?/i.exec(bilanTxtBrut); efficacite = me ? +me[1] : null; }
    else { var ne = parseFloat(String(eff).replace(',', '.')); efficacite = isNaN(ne) ? null : ne; }
    reconduction = ouiNon(champ(bilanRoot, ['Cette action sera-t-elle reconduite', 'Reconduction', 'Action reconduite']));
    transposition = ouiNon(champ(bilanRoot, ['Cette action est-elle transposable', 'Transposition', 'Action transposable']));
    valorisationTxt = clean(champ(bilanRoot, ['Comment avez-vous valorisé', 'Valorisation']) || '');
  }
  /* Liens présents dans l'onglet bilan (article, vidéo, site, post, pièces jointes) : valorisation. */
  var liensBilan = bilanRoot ? Array.prototype.map.call(bilanRoot.querySelectorAll('a[href]'), function (a) { return a.href; })
    .filter(function (h) { return /^https?:/i.test(h); }) : [];

  return {
    titre: titre, statut: statut, description: description, problematique: problematique,
    roles: clean(champ(secEquipe || root, 'Rôles') || ''),
    pointAttention: clean(champ(root, ["Point d'attention", "Points d'attention", 'Points de vigilance']) || ''),
    ressources: clean(champ(secMoyens, 'Ressource mobilisable') || ''),
    moyens: clean(champ(secMoyens, 'Moyens humains et financiers') || ''),
    indicSuivi: clean(champ(secMoyens, 'Indicateurs de suivi') || ''),
    indicResultats: clean(champ(secMoyens, 'Indicateurs de résultats') || ''),
    indicStrategiques: clean(champ(secMoyens, 'Indicateurs Stratégiques') || ''),
    publics: tagsDeSection(secPublics), thematiques: tagsDeSection(secThem), solutions: tagsDeSection(secSol),
    acteurs: tagsDeSection(secEquipe), porteurs: tagsDeSection(secPorteurs), rattachement: rattachement,
    beneficiaires: benef, nEtapes: etapeCards.length, etapeWordCounts: etapeWordCounts,
    dCreation: dateApres(bodyInfos, 'Créée le'), dFin: dateApres(bodyInfos, 'Fin prévue pour le'),
    dMaj: dateApres(bodyInfos, 'Dernière mise à jour le'), dEtape1: dEtape1,
    bilanVide: bilanVide || wc(bilanText) < 5, bilanText: bilanText,
    reconduction: reconduction, transposition: transposition, valorisationTxt: valorisationTxt, liensBilan: liensBilan,
    efficacite: bilanVide ? undefined : efficacite,  /* undefined = non évaluable sur la page */
    /* Repères de lecture introuvables (vide si la page a la structure attendue). */
    reperesManquants: REPERES_LECTURE.filter(function (x) { return !x.trouve(root); }).map(function (x) { return x.label; })
  };
}


/* ============================================================================
   10. INTERFACE : bouton « Évaluer la fiche », panneau latéral, styles
   ============================================================================ */

/* Styles du panneau (préfixe .efa- pour ne pas interférer avec l'outil). Couleurs du
   design system France Travail (primaire #283276 / #1B2256). */
var CSS = [
  '.efa-overlay{position:fixed;inset:0;background:rgba(4,7,28,.45);z-index:2147483000;display:flex;justify-content:flex-end}',
  /* Affichage en « top layer » (popover) : neutralise les styles par défaut du navigateur. */
  '.efa-overlay[popover]{margin:0;padding:0;border:0;width:100%;height:100%;max-width:none;max-height:none;overflow:hidden;color:inherit}',
  '.efa-toast[popover]{inset:auto 20px 20px auto;margin:0;border:0;overflow:visible}',
  '.efa-panel{width:min(560px,100%);height:100%;background:#fff;box-shadow:-8px 0 30px rgba(4,7,28,.25);display:flex;flex-direction:column;font-family:inherit;color:#1B2256}',
  '.efa-head{display:flex;align-items:flex-start;gap:12px;padding:18px 20px;border-bottom:1px solid #EAECFB}',
  '.efa-head h2{font-size:20px;font-weight:700;margin:0;flex:1;line-height:1.3;color:#1B2256}',
  '.efa-head small{display:block;font-size:13px;font-weight:400;color:#434FA7;margin-top:4px}',
  '.efa-x{background:none;border:0;font-size:22px;line-height:1;cursor:pointer;color:#1B2256;padding:4px 8px;border-radius:6px}',
  '.efa-x:hover,.efa-x:focus-visible{background:#EAECFB}',
  '.efa-body{overflow:auto;padding:18px 20px 28px;display:flex;flex-direction:column;gap:16px}',
  '.efa-score{display:flex;align-items:center;gap:16px;background:#EAECFB;border-radius:12px;padding:14px 16px}',
  '.efa-score b{flex:none;font-size:34px;line-height:1;white-space:nowrap}',
  '.efa-score span{font-size:13px;line-height:1.4}',
  '.efa-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}',
  '.efa-card{border:1px solid #CDD2FF;border-radius:10px;padding:10px}',
  '.efa-card .l{font-size:12px;color:#434FA7}',
  '.efa-card .v{font-size:20px;font-weight:700;margin-top:2px}',
  '.efa-card .v small{font-size:12px;font-weight:400}',
  '.efa-track{height:6px;background:#EAECFB;border-radius:3px;margin-top:6px;overflow:hidden}',
  '.efa-track i{display:block;height:100%;background:#283276}',
  '.efa-h3{font-size:16px;font-weight:700;margin:4px 0 0;display:flex;align-items:center;gap:8px;color:#1B2256}',
  '.efa-item{border-left:4px solid #283276;background:#F6F6FB;border-radius:0 10px 10px 0;padding:10px 12px}',
  '.efa-item.fort{border-left-color:#1F8D49;background:#F1F8F3}',
  '.efa-item.axe{border-left-color:#E1000F;background:#FDF3F3}',
  '.efa-item .t{font-weight:700;font-size:14.5px}',
  '.efa-item .s{font-size:12px;color:#5b6290;font-weight:400;margin-left:6px}',
  '.efa-item p{margin:4px 0 0;font-size:13.5px;line-height:1.45}',
  '.efa-note{font-size:12.5px;line-height:1.45;color:#434FA7;background:#fff8e0;border-radius:8px;padding:10px 12px}',
  '.efa-details summary{cursor:pointer;font-weight:700;font-size:14px}',
  '.efa-details table{width:100%;border-collapse:collapse;margin-top:8px;font-size:12.5px}',
  '.efa-details td{border-top:1px solid #EAECFB;padding:5px 6px;vertical-align:top}',
  '.efa-details td:first-child{width:38%;color:#434FA7}',
  '.efa-niv{display:inline-block;font-size:11px;font-weight:700;border-radius:999px;padding:1px 8px;white-space:nowrap}',
  '.efa-niv.fort{background:#B8FEC9;color:#18753C}.efa-niv.consolider{background:#FEECC2;color:#716043}.efa-niv.axe{background:#FFE9E9;color:#CE0500}.efa-niv.na{background:#EEE;color:#666}',
  '.efa-toast{position:fixed;right:20px;bottom:20px;z-index:2147483001;max-width:380px;background:#1B2256;color:#fff;border-radius:10px;padding:12px 16px;font:14px/1.45 Marianne,Arial,sans-serif;box-shadow:0 8px 24px rgba(4,7,28,.3)}',
  '.efa-toast a{color:#FFCC52;font-weight:700}',
  '@media(max-width:640px){.efa-grid{grid-template-columns:1fr}}'
].join('\n');

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function pct(v) { return Math.round(v * 100) + '\u00A0%'; }
function fmt0(v) { return Math.round(v).toLocaleString('fr-FR'); }
var NIV_LBL = { fort: 'Point fort', consolider: 'À consolider', axe: 'Axe de progrès', na: 'Non applicable' };

/* Contenu HTML du panneau. */
function rendu(nf, res) {
  var sel = selectRestitution(res.subs, PARAMS.nbAxes, PARAMS.nbPointsForts);
  var h = '';

  /* Avertissement si la page n'a plus la structure attendue (évolution de l'outil). */
  if (nf.reperesManquants && nf.reperesManquants.length) {
    h += '<div class="efa-note" style="background:#FFE9E9;color:#8a1c12"><b>Lecture incomplète de la fiche</b> : ' + esc(nf.reperesManquants.join(', ')) +
      ' introuvable(s) sur la page. L\u2019outil de consultation a peut-être évolué : les critères concernés peuvent être sous-évalués. Signalez-le à l\u2019équipe qui gère l\u2019outil d\u2019évaluation.</div>';
  }

  /* Score global et sous-scores des familles. */
  h += '<div class="efa-score"><b>' + fmt0(res.globalScore) + '<small style="font-size:15px;font-weight:400"> / 100</small></b><span>Score global de qualité de la fiche, calculé sur les seuls critères évalués. Il mesure la qualité de documentation et de pilotage de la fiche, pas l\u2019efficacité réelle de l\u2019action.</span></div>';
  var cards = [
    { l: 'Description', v: res.evalDescription.total },
    { l: 'Impact usager', v: res.evalImpact.total },
    { l: 'Bilan et valorisation', v: res.evalBilan, vide: res.bilanNotYetDue ? 'Pas encore d\u2019échéance' : 'Bilan à compléter' }
  ];
  h += '<div class="efa-grid">' + cards.map(function (c) {
    if (c.v == null) return '<div class="efa-card"><div class="l">' + c.l + '</div><div class="v" style="font-size:13px;font-weight:600">' + c.vide + '</div></div>';
    return '<div class="efa-card"><div class="l">' + c.l + '</div><div class="v">' + fmt0(c.v) + '<small> / 100</small></div><div class="efa-track"><i style="width:' + Math.round(c.v) + '%"></i></div></div>';
  }).join('') + '</div>';

  /* Points forts. */
  h += '<h3 class="efa-h3">\u2705 Points forts</h3>';
  h += sel.forts.length ? sel.forts.map(function (x) {
    var c = REFERENTIEL_BY_KEY[x.key];
    return '<div class="efa-item fort"><div class="t">' + esc(c.fort.label) + '<span class="s">' + pct(x.v) + (x.relatif ? ', critère le plus solide de la fiche' : '') + '</span></div><p>' + esc(c.fort.texte) + '</p></div>';
  }).join('') : '<div class="efa-item">Aucun élément suffisant pour identifier un point fort.</div>';

  /* Axes de progrès (+ rappel « fil de l'eau » s'il n'est pas déjà parmi les axes). */
  h += '<h3 class="efa-h3">\uD83C\uDFAF Axes de progrès</h3>';
  h += sel.axes.length ? sel.axes.map(function (x) {
    var c = REFERENTIEL_BY_KEY[x.key];
    return '<div class="efa-item axe"><div class="t">' + esc(c.axe.label) + '<span class="s">' + pct(x.v) + (x.relatif ? ', critère le plus faible de la fiche' : '') + '</span></div><p>' + esc(x.key === 'fil_eau' ? texteFilEau(res.filEau) : (x.key === 'ciblage' ? texteCiblage(nf.publics, c.axe.texte) : x.key === 'roles' ? texteRoles(nf, c.axe.texte) : x.key === 'moyens' ? texteMoyens(nf, c.axe.texte) : c.axe.texte)) + '</p></div>';
  }).join('') : '<div class="efa-item">Aucun axe de progrès majeur détecté.</div>';
  if (res.filEau && (res.filEau.saisieTardive || res.filEau.jamaisMaj) && !sel.axes.some(function (x) { return x.key === 'fil_eau'; })) {
    h += '<div class="efa-item axe"><div class="t">\uD83D\uDD51 ' + esc(REFERENTIEL_BY_KEY.fil_eau.axe.label) + '</div><p>' + esc(texteFilEau(res.filEau)) + '</p></div>';
  }
  /* Rappel systématique : « Ressource mobilisable » ou « Moyens humains et financiers » non renseigné. */
  if (conseilsMoyens(nf).length && !sel.axes.some(function (x) { return x.key === 'moyens'; })) {
    h += '<div class="efa-item axe"><div class="t">\uD83E\uDDF0 ' + esc(REFERENTIEL_BY_KEY.moyens.axe.label) + '</div><p>' + esc(conseilsMoyens(nf).join(' ')) + '</p></div>';
  }
  /* Rappel systématique : un public entier coché avec certaines de ses catégories (non ciblé). */
  if (analysePublics(nf.publics).conflits.length && !sel.axes.some(function (x) { return x.key === 'ciblage'; })) {
    h += '<div class="efa-item axe"><div class="t">\uD83C\uDFAF ' + esc(REFERENTIEL_BY_KEY.ciblage.axe.label) + '</div><p>' + esc(texteCiblage(nf.publics, '')) + '</p></div>';
  }

  /* Aides à la lecture : éléments non évalués. */
  var notes = [];
  if (!res.userFacing) notes.push('Aucun public identifié (aucun public coché, ou seulement « Autre(s) ») : le score d\u2019impact usager est fortement réduit.');
  res.excludedCriteria.forEach(function (x) { notes.push('<b>' + esc(x.label) + '</b> non évalué : ' + esc(x.reason) + '.'); });
  if (!res.bilanVide && !hasLienValorisation(nf)) notes.push('\uD83D\uDCA1 ' + esc(CONSEIL_LIEN));
  if (notes.length) h += '<div class="efa-note">' + notes.join('<br>') + '</div>';

  /* Détail de tous les critères : score, niveau et règle de calcul. */
  var rows = REFERENTIEL.map(function (c) {
    var v = res.subs[c.key], n = niveauCritere(c.key, v);
    return '<tr><td>' + esc(c.fort.label) + '<br><small>' + esc(c.famille) + ' | poids ' + String(c.poids).replace('.', ',') + '</small></td><td>' + (v == null ? '-' : pct(v)) + ' <span class="efa-niv ' + n + '">' + NIV_LBL[n] + '</span><br><small>' + esc(c.calcul) + '</small></td></tr>';
  }).join('');
  h += '<details class="efa-details"><summary>Détail des ' + REFERENTIEL.length + ' critères</summary><table>' + rows + '</table></details>';
  h += '<div class="efa-note" style="background:#F6F6FB">Évaluation automatique indicative, à partir des seuls éléments saisis. Le caractère innovant n\u2019est pas évalué sur une fiche isolée.</div>';
  return h;
}

/* Place un élément au premier plan. Les nouvelles versions de l'outil (Angular Material récent)
   affichent la fiche dans la « top layer » du navigateur (attribut popover), au-dessus de tout
   z-index : un élément simplement ajouté à la page resterait derrière. On affiche donc nos
   éléments comme popover eux aussi (le dernier ouvert passe devant) ; à défaut (navigateur
   ancien), ajout classique avec un z-index maximal. */
function afficherAuPremierPlan(el) {
  document.body.appendChild(el);
  if (typeof el.showPopover === 'function') {
    try { el.setAttribute('popover', 'manual'); el.showPopover(); } catch (e) { el.removeAttribute('popover'); }
  }
}
function retirer(el) {
  try { if (el.matches && el.matches(':popover-open')) el.hidePopover(); } catch (e) { /* ignoré */ }
  if (el.parentNode) el.remove();
}

/* Ouverture / fermeture du panneau. */
var ouvert = null, dernierBouton = null;
function fermer() {
  if (!ouvert) return;
  retirer(ouvert); ouvert = null;
  document.removeEventListener('keydown', surEchap, true);
  if (dernierBouton) dernierBouton.focus();
}
function surEchap(e) { if (e.key === 'Escape') { e.stopPropagation(); fermer(); } }

function ouvrirEvaluation(dialog, bouton) {
  fermer();
  dernierBouton = bouton || null;
  var nf, res, erreur = null;
  try { nf = lireFicheDepuisEcran(dialog); res = evaluateFiche(nf, new Date()); }
  catch (e) { erreur = e; if (window.console) console.error('[Évaluation fiche action]', e); }
  var ov = document.createElement('div');
  ov.className = 'efa-overlay';
  ov.innerHTML = '<div class="efa-panel" role="dialog" aria-modal="true" aria-labelledby="efaTitle">' +
    '<div class="efa-head"><h2 id="efaTitle">Évaluation de la fiche<small>' + esc(nf ? nf.titre : '') + '</small></h2>' +
    '<button type="button" class="efa-x" aria-label="Fermer l\u2019évaluation">\u2715</button></div>' +
    '<div class="efa-body">' + (erreur ? '<div class="efa-note">La fiche n\u2019a pas pu être analysée : ' + esc(erreur.message) + '</div>' : rendu(nf, res)) + '</div></div>';
  ov.addEventListener('click', function (e) { if (e.target === ov) fermer(); });
  ov.querySelector('.efa-x').addEventListener('click', fermer);
  /* Empêche la modale PrimeNG de capter le focus ou les clics du panneau. */
  ['mousedown', 'focusin'].forEach(function (t) { ov.addEventListener(t, function (e) { e.stopPropagation(); }); });
  afficherAuPremierPlan(ov);
  document.addEventListener('keydown', surEchap, true);
  ouvert = ov;
  ov.querySelector('.efa-x').focus();
  return res;
}

/* Bouton dans l'en-tête de la modale, avant « Imprimer » (classes du design system de l'outil). */
function injecterBouton(dialog) {
  var zone = dialog.querySelector('.modal-header-right');
  if (!zone) return;
  var existant = zone.querySelector('.efa-btn');
  if (existant && existant.getAttribute('data-efa-version') === VERSION) return;
  if (existant) existant.remove(); /* bouton d'une version précédente */
  var b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn btn-secondary btn-lg efa-btn';
  b.setAttribute('data-efa-version', VERSION);
  b.innerHTML = '<span class="icon icon-list-check" aria-hidden="true"></span><span class="btn-content">Évaluer la fiche</span><span class="sr-only"> : qualité de la fiche action</span>';
  b.addEventListener('click', function () { ouvrirEvaluation(dialog, b); });
  zone.insertBefore(b, zone.firstChild);
}

/* Ajoute le bouton à chaque modale ouverte ; ferme le panneau si la fiche est fermée. */
function scanner() {
  Array.prototype.forEach.call(document.querySelectorAll('.fiche-dialog'), injecterBouton);
  if (ouvert && !document.querySelector('.fiche-dialog')) fermer();
}

var observateur = null;
function demarrer() {
  /* Styles : créés ou remplacés (une version précédente a pu laisser les siens). */
  var st = document.getElementById('efa-style');
  if (!st) { st = document.createElement('style'); st.id = 'efa-style'; document.head.appendChild(st); }
  st.textContent = CSS;
  scanner();
  /* La modale est créée et détruite par Angular : on surveille le DOM (une fois par image). */
  var planifie = false;
  observateur = new MutationObserver(function () {
    if (planifie) return; planifie = true;
    requestAnimationFrame(function () { planifie = false; scanner(); });
  });
  observateur.observe(document.body, { childList: true, subtree: true });
}

/* Message temporaire en bas à droite (favori cliqué sans fiche ouverte, ou hors de l'outil). */
function toast(html) {
  var old = document.querySelector('.efa-toast');
  if (old) retirer(old);
  var t = document.createElement('div');
  t.className = 'efa-toast'; t.setAttribute('role', 'status'); t.innerHTML = html;
  afficherAuPremierPlan(t);
  setTimeout(function () { retirer(t); }, 8000);
}

/* Action du favori : évalue la fiche ouverte ; sinon explique quoi faire. */
function lancer() {
  var dialog = document.querySelector('.fiche-dialog');
  if (dialog) { injecterBouton(dialog); return ouvrirEvaluation(dialog, dialog.querySelector('.efa-btn')); }
  var dansOutil = /pilotage-rpe/i.test(location.href) || !!document.querySelector('app-root');
  if (dansOutil) toast('<b>Évaluation des fiches action activée</b><br>Ouvrez une fiche (« Plus d\u2019informations »), puis cliquez sur <b>Évaluer la fiche</b> en haut de la fiche, ou de nouveau sur le favori.');
  else toast('Ce favori s\u2019utilise dans <a href="' + URL_CONSULTATION + '" target="_blank" rel="noopener">l\u2019outil de consultation des fiches action</a> : ouvrez une fiche, puis cliquez sur le favori.');
  return null;
}

/* API publique (console, tests, favori, intégration Angular). */
window.EvaluationFicheAction = {
  version: VERSION,
  params: PARAMS,
  referentiel: REFERENTIEL,
  lire: function (dialog) { return lireFicheDepuisEcran(dialog || document.querySelector('.fiche-dialog')); },
  evaluer: function (dialog) { return evaluateFiche(lireFicheDepuisEcran(dialog || document.querySelector('.fiche-dialog')), new Date()); },
  calculer: function (fiche, date) { return evaluateFiche(fiche, date || new Date()); },
  restitution: function (res) { return selectRestitution(res.subs, PARAMS.nbAxes, PARAMS.nbPointsForts); },
  ouvrir: function (dialog) { return ouvrirEvaluation(dialog || document.querySelector('.fiche-dialog')); },
  lancer: lancer,
  /* Arrête la surveillance de la page (appelé par une version plus récente qui prend le relais). */
  arreter: function () { if (observateur) observateur.disconnect(); observateur = null; fermer(); }
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', demarrer); else demarrer();
})();
