/*!
 * Bandeau d'information défilant (type « chaîne d'info ») du Cockpit de pilotage des CLPE.
 * Contenu et style gérés par l'administrateur dans data/bandeau.json, via la page
 * admin-bandeau.html (aperçu en direct et téléchargement du fichier à déposer sur GitHub).
 *
 * Format de data/bandeau.json :
 * {
 *   "actif": true,                      bandeau affiché ou non
 *   "libelle": "INFO",                  étiquette à gauche (vide = pas d'étiquette)
 *   "theme": "navy",                    navy | jaune | rouge | vert | violet | perso
 *   "couleurs": { "fond": "#1B2256", "texte": "#FFFFFF", "etiquette": "#FFCC52", "texteEtiquette": "#1B2256" },
 *                                        (utilisées seulement avec le thème « perso »)
 *   "defilement": true,                 texte défilant ; sinon les messages alternent sur place
 *   "vitesse": 60,                      vitesse de défilement, en pixels par seconde
 *   "position": "haut",                 haut (sous l'en-tête, reste visible) | bas (fixé en bas de l'écran)
 *   "fermable": true,                   bouton ✕ ; le bandeau réapparaît si son contenu change
 *   "messages": [
 *     { "texte": "...", "lien": "https://...", "debut": "2026-12-14", "fin": "2026-12-31" }
 *   ]                                    debut / fin facultatifs (période d'affichage, dates incluses)
 * }
 * API : Bandeau.charger(url, hote)  lit le fichier et affiche le bandeau dans l'élément hote
 *       Bandeau.afficher(config, hote, options)  affiche une configuration (aperçu admin)
 */
var Bandeau = (function () {
  'use strict';

  /* Thèmes prédéfinis (couleurs du design system France Travail). */
  var THEMES = {
    navy: { fond: '#1B2256', texte: '#FFFFFF', etiquette: '#FFCC52', texteEtiquette: '#1B2256' },
    jaune: { fond: '#FFF4D6', texte: '#1B2256', etiquette: '#E0A800', texteEtiquette: '#1B2256' },
    rouge: { fond: '#FFE9E9', texte: '#8A1C12', etiquette: '#CE0500', texteEtiquette: '#FFFFFF' },
    vert: { fond: '#E7F5EC', texte: '#18753C', etiquette: '#1F8D49', texteEtiquette: '#FFFFFF' },
    violet: { fond: '#ECE6F2', texte: '#3B2A55', etiquette: '#7E58A0', texteEtiquette: '#FFFFFF' }
  };
  var CLE_FERMETURE = 'bandeauFerme';

  var CSS = [
    '.bdi{display:flex;align-items:stretch;font-family:inherit;font-size:13.5px;line-height:1.3;overflow:hidden;position:relative;min-height:36px}',
    '.bdi-bas{position:fixed;left:0;right:0;bottom:0;z-index:1300;box-shadow:0 -4px 14px rgba(4,7,28,.18)}',
    '.bdi-lab{flex:none;display:flex;align-items:center;gap:6px;padding:0 14px;font-weight:800;font-size:12px;letter-spacing:.06em;text-transform:uppercase;position:relative;z-index:1}',
    '.bdi-lab::after{content:"";position:absolute;right:-10px;top:0;bottom:0;width:10px;background:inherit;clip-path:polygon(0 0,100% 50%,0 100%)}',
    '.bdi-pulse{width:8px;height:8px;border-radius:50%;background:currentColor;animation:bdiPulse 1.6s ease-in-out infinite}',
    '@keyframes bdiPulse{0%,100%{opacity:1}50%{opacity:.25}}',
    '.bdi-vue{flex:1;min-width:0;overflow:hidden;display:flex;align-items:center;padding-left:18px}',
    '.bdi-piste{display:inline-flex;white-space:nowrap;will-change:transform;animation:bdiDefil var(--bdi-duree,30s) linear infinite}',
    '.bdi:hover .bdi-piste,.bdi:focus-within .bdi-piste{animation-play-state:paused}',
    '@keyframes bdiDefil{from{transform:translateX(0)}to{transform:translateX(-50%)}}',
    '.bdi-msg{display:inline-flex;align-items:center;padding-right:28px}',
    '.bdi-msg::after{content:"•";margin-left:28px;opacity:.55}',
    '.bdi-msg a{color:inherit;font-weight:700;text-decoration:underline;text-underline-offset:2px}',
    '.bdi-fixe{display:block;white-space:normal;padding:8px 0;transition:opacity .35s ease}',
    '.bdi-fixe .bdi-msg{padding:0}.bdi-fixe .bdi-msg::after{content:none}',
    '.bdi-x{flex:none;background:none;border:0;color:inherit;font-size:16px;line-height:1;cursor:pointer;padding:0 14px;opacity:.75}',
    '.bdi-x:hover,.bdi-x:focus-visible{opacity:1;background:rgba(0,0,0,.08)}',
    '.bdi-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
    '@media(prefers-reduced-motion:reduce){.bdi-piste{animation:none}.bdi-pulse{animation:none}}',
    '@media(max-width:640px){.bdi{font-size:12.5px}.bdi-lab{padding:0 10px}}'
  ].join('\n');

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function lienSur(u) { return /^(https?:\/\/|mailto:|[a-z0-9_\-\/.]+\.html)/i.test(String(u || '').trim()); }
  function injecterStyles() {
    if (document.getElementById('bdi-style')) return;
    var st = document.createElement('style'); st.id = 'bdi-style'; st.textContent = CSS; document.head.appendChild(st);
  }
  /* Date du jour au format AAAA-MM-JJ (heure locale), pour la période d'affichage. */
  function aujourdhui() {
    var d = new Date(), p = function (x) { return (x < 10 ? '0' : '') + x; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  /* Messages à afficher aujourd'hui (texte non vide, dans la période début / fin). */
  function messagesActifs(cfg, jour) {
    jour = jour || aujourdhui();
    return (cfg.messages || []).filter(function (m) {
      if (!m || !String(m.texte || '').trim()) return false;
      if (m.debut && jour < m.debut) return false;
      if (m.fin && jour > m.fin) return false;
      return true;
    });
  }
  /* Empreinte du contenu : un bandeau fermé réapparaît quand son contenu change. */
  function empreinte(cfg, msgs) {
    var s = (cfg.libelle || '') + '|' + msgs.map(function (m) { return m.texte + '>' + (m.lien || ''); }).join('|');
    var h = 0;
    for (var i = 0; i < s.length; i++) { h = ((h << 5) - h + s.charCodeAt(i)) | 0; }
    return String(h);
  }
  function lireFermeture() { try { return localStorage.getItem(CLE_FERMETURE); } catch (e) { return null; } }
  function ecrireFermeture(v) { try { localStorage.setItem(CLE_FERMETURE, v); } catch (e) { /* stockage indisponible */ } }
  function couleurs(cfg) {
    if (cfg.theme === 'perso' && cfg.couleurs) {
      var t = THEMES.navy, c = cfg.couleurs;
      return { fond: c.fond || t.fond, texte: c.texte || t.texte, etiquette: c.etiquette || t.etiquette, texteEtiquette: c.texteEtiquette || t.texteEtiquette };
    }
    return THEMES[cfg.theme] || THEMES.navy;
  }
  function htmlMessage(m) {
    var t = esc(m.texte);
    return '<span class="bdi-msg">' + (m.lien && lienSur(m.lien) ? '<a href="' + esc(m.lien) + '" target="_blank" rel="noopener">' + t + '</a>' : t) + '</span>';
  }

  var minuteur = null;
  /* Affiche une configuration dans l'élément hote.
     options.apercu : ignore la fermeture mémorisée et l'option « actif » (page d'administration). */
  function afficher(cfg, hote, options) {
    options = options || {};
    injecterStyles();
    if (minuteur) { clearInterval(minuteur); minuteur = null; }
    if (!hote) return false;
    hote.innerHTML = '';
    cfg = cfg || {};
    var msgs = messagesActifs(cfg, options.jour);
    if ((!cfg.actif && !options.apercu) || !msgs.length) { declarerHauteur(hote); return false; }
    var cle = empreinte(cfg, msgs);
    if (!options.apercu && cfg.fermable !== false && lireFermeture() === cle) { declarerHauteur(hote); return false; }

    var c = couleurs(cfg);
    var bas = cfg.position === 'bas' && !options.apercu;
    var defile = cfg.defilement !== false;
    var el = document.createElement('div');
    el.className = 'bdi' + (bas ? ' bdi-bas' : '');
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', 'Informations');
    el.style.background = c.fond; el.style.color = c.texte;
    var lab = String(cfg.libelle || '').trim();
    var html = lab ? '<div class="bdi-lab" style="background:' + esc(c.etiquette) + ';color:' + esc(c.texteEtiquette) + '"><span class="bdi-pulse" aria-hidden="true"></span>' + esc(lab) + '</div>' : '';
    /* Texte complet pour les lecteurs d'écran (le texte défilant est masqué pour eux). */
    html += '<div class="bdi-sr">' + msgs.map(function (m) { return esc(m.texte); }).join(' ; ') + '</div>';
    if (defile) {
      var une = msgs.map(htmlMessage).join('');
      html += '<div class="bdi-vue" aria-hidden="true"><div class="bdi-piste">' + une + une + '</div></div>';
    } else {
      html += '<div class="bdi-vue"><div class="bdi-fixe" aria-live="polite">' + htmlMessage(msgs[0]) + '</div></div>';
    }
    if (cfg.fermable !== false) html += '<button type="button" class="bdi-x" aria-label="Masquer le bandeau d’information">✕</button>';
    el.innerHTML = html;
    hote.appendChild(el);

    if (defile) {
      /* Durée calculée pour une vitesse constante, quelle que soit la longueur du texte. Si le texte
         tient dans la largeur, on répète les messages pour remplir la piste. */
      var piste = el.querySelector('.bdi-piste'), vue = el.querySelector('.bdi-vue');
      var moitie = piste.scrollWidth / 2, n = 1, base = msgs.map(htmlMessage).join('');
      while (moitie < vue.clientWidth && n < 8) { n++; var rep = new Array(n + 1).join(base); piste.innerHTML = rep + rep; moitie = piste.scrollWidth / 2; }
      var vitesse = Math.max(15, Math.min(300, +cfg.vitesse || 60));
      piste.style.setProperty('--bdi-duree', (moitie / vitesse).toFixed(1) + 's');
      el.querySelectorAll('.bdi-piste a').forEach(function (a) { a.tabIndex = -1; });
    } else if (msgs.length > 1) {
      /* Sans défilement : les messages alternent toutes les 6 secondes (pause au survol). */
      var i = 0, fixe = el.querySelector('.bdi-fixe'), pause = false;
      el.addEventListener('mouseenter', function () { pause = true; });
      el.addEventListener('mouseleave', function () { pause = false; });
      minuteur = setInterval(function () {
        if (pause) return;
        i = (i + 1) % msgs.length;
        fixe.style.opacity = '0';
        setTimeout(function () { fixe.innerHTML = htmlMessage(msgs[i]); fixe.style.opacity = '1'; }, 350);
      }, 6000);
    }
    var x = el.querySelector('.bdi-x');
    if (x) x.addEventListener('click', function () {
      if (!options.apercu) ecrireFermeture(cle);
      hote.innerHTML = '';
      if (minuteur) { clearInterval(minuteur); minuteur = null; }
      declarerHauteur(hote);
    });
    if (bas) document.body.style.paddingBottom = el.offsetHeight + 'px';
    declarerHauteur(hote);
    return true;
  }
  /* L'en-tête collant du cockpit recalcule sa hauteur sur l'événement resize. */
  function declarerHauteur(hote) {
    if (!hote.querySelector('.bdi-bas')) document.body.style.paddingBottom = '';
    try { window.dispatchEvent(new Event('resize')); } catch (e) { /* navigateur ancien */ }
  }
  function charger(url, hote) {
    if (!hote || !window.fetch) return;
    fetch(url, { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (cfg) { if (cfg) afficher(cfg, hote); })
      .catch(function () { /* pas de fichier ou JSON invalide : pas de bandeau */ });
  }
  return { charger: charger, afficher: afficher, messagesActifs: messagesActifs, THEMES: THEMES };
})();
