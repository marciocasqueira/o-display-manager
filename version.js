// O Display Manager — numéro de version et historique.
// X.X.X.X = catégorie . sous-onglet . fonctionnalité . rectificatif
// Chaque ajout fait +1 sur son chiffre et remet à zéro les chiffres suivants.
'use strict';
// Historique chronologique : C = catégorie, S = sous-onglet, F = fonctionnalité, R = rectificatif
const EVENTS = [
  ['C', 'Catégorie Diffusion'], ['F', 'Lecture en boucle des vidéos et photos'], ['F', 'Modification de la liste sans couper l’écran'],
  ['F', 'Programmation par dates'], ['F', 'Programmation par jours de la semaine'], ['F', 'Programmation par créneaux horaires'],
  ['F', 'Effets artistiques'], ['F', 'Photos animées (Ken Burns, zooms, glissements)'], ['F', 'Commandes à distance (suivant, afficher maintenant)'], ['F', 'Écran d’attente'],
  ['C', 'Catégorie Habillage'], ['S', 'Filigrane'], ['F', 'Filigrane sur les vidéos et photos'],
  ['C', 'Catégorie Réglages'], ['R', 'Lanceur Windows : apostrophe manquante'],
  ['F', 'Ajout automatique des fichiers copiés dans le dossier'], ['F', 'Installation Windows (préparation / boutique)'], ['R', 'Installation : lancement sans fenêtre noire'],
  ['F', 'Application web installable'], ['F', 'Fonctionnement hors ligne'], ['R', 'Gestion et écran isolés l’un de l’autre'],
  ['C', 'Catégorie Écrans'], ['S', 'Page d’un écran'], ['F', 'Plusieurs écrans'], ['F', 'Détection des écrans branchés'],
  ['C', 'Catégorie Bibliothèque'], ['S', 'Tout'], ['F', 'Copie locale automatique'], ['S', 'En direct'], ['F', 'Aperçu en direct'],
  ['S', 'Liens YouTube'], ['F', 'Diffusion des liens YouTube'],
  ['R', 'Refonte visuelle « Esprit Apple »'], ['S', 'Vidéos'], ['S', 'Photos'], ['F', 'Pause à distance'], ['F', 'Thème clair / sombre'], ['F', 'Glisser-déposer pour réordonner'],
  ['R', 'Espace en trop sous la zone d’import'], ['R', 'Thème sombre : règle de style corrigée'],
  ['C', 'Catégorie Mes playlists'], ['S', 'Mes playlists'], ['S', 'Nouvelle playlist'], ['F', 'Playlists indépendantes des écrans'],
  ['S', 'Effets'], ['F', 'Coupe des vidéos'], ['F', 'Réglages de couleur et de lumière'], ['F', 'Cadrage et miroir'], ['F', 'Vitesse, son et fondus'], ['F', 'Texte par-dessus'],
  ['F', 'Accroches rédigées par l’IA'], ['F', 'Filtres IA sur les photos'], ['F', 'Export des photos retouchées'], ['F', 'Versions retouchées non destructives'],
  ['S', 'Emplacement des médias'], ['S', 'Affichage'], ['F', '25 palettes claires et 25 sombres'], ['S', 'Connexion Microsoft'], ['F', 'Connexion Microsoft'],
  ['S', 'Connexions IA'], ['F', 'Clés IA (Anthropic, OpenAI)'], ['S', 'Sauvegarde des données'], ['F', 'Sauvegarde et restauration OneDrive'],
  ['R', 'Contraste des boutons et boutons désactivés'], ['F', 'Logos personnalisés'], ['F', 'Logos fournis'], ['F', 'Publication de l’icône sur GitHub'],
  ['F', 'Numéro de version et historique'], ['R', 'Numérotation : remise à zéro des chiffres suivants'], ['R', 'Lien « Obtenir une clé » Anthropic mis à jour'], ['F', 'Bascule clair / sombre en bas du menu'], ['F', 'Écran d’attente personnalisable (image, fond, cadrage, texte)'], ['R', 'Connexions IA : état de la clé mis à jour après le test'], ['F', 'Fichiers jamais effacés : « Retirer » et réaffichage'], ['R', 'OpenAI : modèle d’images à jour (gpt-image-2)'],
  ['R', 'Bascule clair / sombre : le thème choisi s’impose au navigateur'], ['F', 'Menu en accordéon (une seule catégorie ouverte)'],
  ['R', 'Réglages renommé Paramètres, sous-onglets dans le menu'], ['R', 'Playlists sous la Bibliothèque, gérées dans « Mes playlists »'],
  ['R', 'Bibliothèque : « Mes médias » avec bascules Tout / Vidéos / Photos / YouTube'], ['F', 'Copie locale réglable depuis Mes playlists'],
  ['R', 'Esthétique plus chaleureuse : couleurs, relief, ombres'],
  ['S', 'Planification'], ['F', 'Planification des playlists par écran (créneaux, priorités)'], ['F', 'Frise de la semaine en couleur'],
  ['R', 'Programmation des médias plus visible dans les playlists'],
  ['F', 'Planning des médias dans la playlist (jours, heures, dates, activation)'], ['F', 'Fréquence : 1 tour sur N'], ['F', 'Simulateur jour/heure'], ['F', 'Réglage groupé de plusieurs médias'],
  ['R', 'Menu latéral redessiné : sobre, sans aplats de couleur'],
  ['S', 'Écran d’attente'], ['S', 'Réglages de diffusion'],
  ['R', 'Écran d’attente : logo centré quand il n’y a pas de texte'],
  ['R', 'Réactivité : clics pris en compte immédiatement, enregistrement en arrière-plan, vignettes allégées'],
  ['F', 'Boutons Précédent / Suivant de navigation'], ['F', 'Média précédent dans le direct'],
  ['C', 'Nouvelle organisation : menu à plat (Écrans, Planification, Médias, Playlists, Habillage, Paramètres) et onglets dans les pages'],
  ['R', 'Onglets : ascenseur parasite supprimé'],
  ['R', 'Clics : filet de sécurité quand un bouton bouge pendant le clic'], ['R', 'Écrans et playlists bien séparés : on attribue une playlist à un écran'],
  ['F', 'Écrans numérotés et nommés, renommage direct depuis le titre'],
  ['R', 'Fenêtres : la touche Entrée enregistre au lieu de fermer'],
  ['F', 'Tableau des dépenses IA (Claude + OpenAI)'],
  ['F', 'Animer une photo en vidéo avec Google (Gemini)'],
  ['R', 'Paramètres : sous-rubriques dans le menu de gauche ; IA : dépenses en haut, clés par onglet'],
  ['R', 'Import : fichiers WebM toujours proposés dans la fenêtre de choix'],
  ['C', 'Nouvelle identité visuelle dans l’esprit d’Ô Délices Production'],
  ['R', 'Identité propre à O Display : noir et or, logo rectangulaire, sans motifs'],
  ['F', 'Médias : arrivées du téléphone via OneDrive (HEIC converti en JPG)'],
  ['C', 'Réseaux sociaux : publier sur Facebook et Instagram'], ['F', 'Formats, logo, légende par l’IA, aperçu téléphone, programmation'], ['S', 'Publications'], ['S', 'Comptes'],
  ['R', 'Affichage sur téléphone : menu en tiroir, réglages empilés'],
  ['F', 'Plusieurs filigranes : apparition permanente, partielle ou en alternance'], ['F', 'Cadres et effets des filigranes'], ['F', 'QR codes Facebook / Instagram / avis'],
  ['F', 'Progression de la copie locale à l’ajout d’un média dans une playlist'],
  ['R', 'Import : libellé plus clair de la barre de progression'],
  ['F', 'Import sans copie des fichiers déjà sur ce PC (copie seulement depuis le NAS / réseau)'],
  ['F', 'Médias : sélection multiple (retirer, ajouter à une playlist)'], ['R', 'Vignettes mémorisées sur ce PC : le NAS n’est plus sollicité, plus d’images noires'],
  ['R', 'Fenêtre « Où sont ces fichiers ? » plus claire'],
  ['R', 'Fichiers de ce PC : ajoutés sans choisir de dossier, rien n’est copié ni déplacé'],
];
const HISTORY = (() => {
  const v = [0, 0, 0, 0], idx = { C: 0, S: 1, F: 2, R: 3 };
  return EVENTS.map(([t, label]) => { const i = idx[t]; v[i]++; for (let j = i + 1; j < 4; j++) v[j] = 0; return { type: t, label, version: v.join('.') }; });
})();
const VERSION = HISTORY[HISTORY.length - 1].version;
