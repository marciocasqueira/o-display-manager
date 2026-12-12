// O Display Manager — numéro de version et historique.
// Règle : catégories . sous-onglets . fonctionnalités . rectificatifs (chaque ajout : +1)
'use strict';
const HISTORY = {
  categories: ['Diffusion', 'Écrans', 'Mes playlists', 'Bibliothèque', 'Habillage', 'Réglages'],
  subtabs: ['En direct', 'Page d’un écran', 'Mes playlists', 'Nouvelle playlist', 'Tout', 'Vidéos', 'Photos', 'Liens YouTube', 'Effets', 'Filigrane',
    'Emplacement des médias', 'Affichage', 'Connexion Microsoft', 'Connexions IA', 'Sauvegarde des données'],
  features: ['Lecture en boucle des vidéos et photos', 'Modification de la liste sans couper l’écran', 'Programmation par dates', 'Programmation par jours de la semaine',
    'Programmation par créneaux horaires', 'Filigrane', 'Photos animées (Ken Burns, zooms, glissements)', 'Effets artistiques', 'Commandes à distance (suivant, afficher maintenant)',
    'Écran d’attente', 'Ajout automatique des fichiers copiés dans le dossier', 'Installation Windows (préparation / boutique)', 'Application web installable',
    'Fonctionnement hors ligne', 'Plusieurs écrans', 'Détection des écrans branchés', 'Copie locale automatique', 'Aperçu en direct', 'Liens YouTube', 'Pause à distance',
    'Thème clair / sombre', 'Playlists indépendantes des écrans', 'Glisser-déposer pour réordonner', 'Coupe des vidéos', 'Réglages de couleur et de lumière', 'Cadrage et miroir',
    'Vitesse, son et fondus', 'Texte par-dessus', 'Accroches rédigées par l’IA', 'Filtres IA sur les photos', 'Export des photos retouchées', 'Versions retouchées non destructives',
    '25 palettes claires et 25 sombres', 'Connexion Microsoft', 'Sauvegarde et restauration OneDrive', 'Clés IA (Anthropic, OpenAI)', 'Logos personnalisés', 'Logos fournis',
    'Publication de l’icône sur GitHub', 'Numéro de version et historique'],
  fixes: ['Lanceur Windows : apostrophe manquante', 'Installation : lancement sans fenêtre noire', 'Gestion et écran isolés l’un de l’autre', 'Espace en trop sous la zone d’import',
    'Thème sombre : règle de style corrigée', 'Contraste des boutons et boutons désactivés', 'Refonte visuelle « Esprit Apple »'],
};
const VERSION = [HISTORY.categories, HISTORY.subtabs, HISTORY.features, HISTORY.fixes].map(a => a.length).join('.');
