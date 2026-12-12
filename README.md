# O Display Manager

Application web installable pour diffuser des vidéos (jusqu'en 4K) et des photos promotionnelles sur l'écran de la boutique **O Délices**.

- **Aucun serveur, aucune installation technique.** L'application s'ouvre dans Microsoft Edge ou Google Chrome et s'installe d'un clic.
- **Les vidéos restent chez toi**, dans un dossier choisi sur le PC ou sur le NAS. Elles ne sont jamais envoyées sur Internet, et leur taille n'est pas limitée.
- **La liste de diffusion et les réglages** sont enregistrés dans ce même dossier, dans le fichier `odm-config.json`.

## Utilisation

1. Ouvre l'adresse de l'application dans **Edge** ou **Chrome**, sur un ordinateur.
2. Clique sur l'icône « Installer » dans la barre d'adresse. Le bouton est aussi dans **Réglages**.
3. Choisis le **dossier de diffusion** :
   - un dossier sur le PC, par exemple `Vidéos\O Display` ;
   - ou un dossier partagé du NAS, connecté comme lecteur réseau.
4. Quand le navigateur demande l'accès au dossier, choisis **« Autoriser à chaque visite »**.
5. Ajoute tes vidéos et tes photos :
   - avec le bouton **Ajouter**, ou en les glissant dans la page ;
   - ou en les copiant directement dans le dossier. C'est le plus pratique pour les gros fichiers 4K : ils apparaissent tout seuls.
6. Clique sur **Ouvrir l'écran** pour voir la diffusion.

## Préparer sur le portable, diffuser à la boutique

- **Dossier sur le NAS** : les deux ordinateurs ouvrent le même dossier, donc il n'y a rien à transférer. Les changements faits sur le portable s'affichent à l'écran de la boutique en quelques secondes.
- **Dossier local** : copie le dossier en entier sur le PC de la boutique, par exemple avec une clé USB, puis choisis-le dans l'application.

## Le PC de la boutique

1. Installe l'application, choisis le dossier, puis dans **Réglages** active :
   > C'est le PC de l'écran de la boutique : ouvrir directement l'écran au lancement
2. Ouvre `edge://apps` dans Edge, fais un clic droit sur O Display Manager, puis choisis **Démarrer automatiquement à la connexion**.
3. Au démarrage, l'écran se lance seul.
   - Un clic passe en plein écran, ou appuie sur F11.
   - Bouge la souris pour faire apparaître le bouton **Gestion**.

## Plusieurs écrans

- **Écrans** : crée un écran par écran physique (Écran 1, Écran 2…), chacun avec sa propre liste de diffusion.
- **Détecter les écrans branchés** : Edge ou Chrome listent les écrans du PC. Choisis où s'affiche chaque écran (réglage propre à chaque ordinateur).
- **En direct** : l'image de chaque écran, ce qu'il diffuse et sa progression. Rafraîchie chaque seconde sur le PC de la boutique, toutes les 5 secondes depuis un autre ordinateur qui ouvre le même dossier du NAS.

## Copie locale (lecture fluide)

Dans **Réglages**, choisis un dossier sur le disque du PC de la boutique. Les fichiers des listes de diffusion y sont copiés automatiquement, puis effacés de ce dossier quand ils sont retirés de toutes les listes. Les écrans lisent la copie locale ; la médiathèque peut donc rester sur le NAS.

## YouTube

Un lien YouTube s'ajoute dans la **Médiathèque**. Il est lu en streaming (Internet requis), dans la meilleure qualité disponible, avec ton filigrane par-dessus. Les vidéos YouTube ne sont pas téléchargées. Pour tes propres vidéos, télécharge-les depuis YouTube Studio et importe-les comme des fichiers.

## Organisation du menu

Le menu de gauche est en accordéon : ouvrir une catégorie referme les autres.

| Catégorie | Sous-onglets |
|---|---|
| Diffusion | En direct |
| Écrans | Un écran par écran physique, Ajouter un écran |
| Bibliothèque | Mes médias (bascules Tout / Vidéos / Photos / YouTube), Effets |
| Playlists | Mes playlists (création, gestion, copie locale) |
| Habillage | Filigrane |
| Paramètres | Emplacement des médias, Affichage, Connexion Microsoft, Connexions IA, Sauvegarde des données |

Le bouton Clair / Sombre, tout en bas, impose le thème même si Windows est réglé sur l'autre mode.

## Nouveautés

- **Mes playlists** : les playlists sont indépendantes des écrans. Chaque écran diffuse la playlist de ton choix, et une même playlist peut passer sur plusieurs écrans.
- **Bibliothèque › Effets** : retouches non destructives (l'original n'est jamais modifié), enregistrées comme nouvelles versions :
  - coupe (ciseaux) ;
  - luminosité, contraste, saturation, chaleur, teinte, flou, vignettage ;
  - recadrage et miroir ;
  - vitesse, son et fondus ;
  - texte par-dessus, avec des propositions de l'IA ;
  - filtres IA pour les photos (OpenAI ou Stability AI).
- **Réglages** en cinq onglets : Emplacement des médias, Affichage (25 palettes claires et 25 sombres), Connexion Microsoft, Connexions IA, Sauvegarde des données (OneDrive).

## Interface

- **En direct** : tous les écrans en grand, avec pause et suivant à distance.
- **Écrans** : chaque écran a sa page. Ce qui passe en ce moment est en haut, la liste de diffusion en vignettes en dessous. On glisse une vignette pour changer l'ordre ; on clique dessus pour la programmation et les effets.
- **Bibliothèque** : toutes les vidéos, photos et liens YouTube, avec un filtre par type. Un clic sur une vignette permet de choisir sur quels écrans elle passe.
- **Apparence** : automatique, clair ou sombre, dans Réglages.

## Fonctions

- Liste modifiable sans couper l'écran : l'élément en cours se termine, puis le lecteur prend la nouvelle liste.
- Programmation : dates, jours de la semaine (week-end, samedi…) et créneaux horaires.
- Filigrane : ton logo superposé, avec position, opacité et taille réglables.
- Photos animées : Ken Burns, zooms, glissements.
- Effets artistiques : vintage, noir et blanc, couleurs vives, rêveur, aquarelle…
- Écran d'attente quand rien n'est programmé.
- Fonctionne hors ligne une fois installée.

## Formats conseillés

- **Vidéos** : MP4 en H.264, jusqu'en 4K.
- **Photos** : JPG ou WebP d'au moins 1920 px de large.

Les fichiers dont le nom commence par `_` sont ignorés. C'est le cas du logo utilisé pour le filigrane.
