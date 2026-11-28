# Diffusion programmée — architecture

*(Nom retenu pour cette fonction : « diffusion programmée ». Différent du
répondeur (`architecture-repondeur.md`, un message que Jean choisit
d'écouter) et du message public (`architecture-message-public.md`, un texte
qu'il n'a même pas à ouvrir) : ici, une vidéo que Jean n'a ni à chercher, ni
à déclencher — elle se lance seule, à une heure que l'administrateur a
choisie, parce qu'il n'a pas le réflexe d'aller la regarder de lui-même.)*

Document écrit avant tout code, même pratique que pour les autres
fonctions — la moitié des décisions qui comptent se prennent au début.

## 1. Ce qu'on veut

Un reportage ou un contenu vidéo que l'administrateur dépose une fois, et
qui se diffuse seul, en plein écran, à une heure choisie — ponctuelle (une
date précise) ou quotidienne (tous les jours à la même heure). Jean n'a
qu'une chose à savoir faire : appuyer sur un bouton « Arrêter » toujours
visible pendant la lecture, s'il veut l'interrompre.

- **Plusieurs vidéos à la fois**, chacune avec son propre horaire — pas un
  seul créneau remplaçable comme le message public : une vraie petite
  grille de programmation, gérée depuis le PWA.
- **Ponctuelle ou quotidienne**, au choix pour chaque vidéo.
- **Déclenchement automatique**, sans aucune action de Jean.
- **Arrêtable à tout moment** depuis la tablette, par un bouton visible en
  permanence pendant la lecture.
- **Jamais pendant un appel.** Un appel réel passe toujours devant — une
  diffusion programmée qui tombe pendant un appel est reportée, jamais
  jouée par-dessus (voir §5).

## 2. Où vivent les vidéos

Même schéma que le répondeur (§2 de `architecture-repondeur.md`) : un
fichier vidéo pèse des mégaoctets, Firestore n'est pas un entrepôt de
fichiers.

**Les octets : Firebase Storage**, à côté des messages du répondeur :

```
diffusions/{appareil}/{diffusionId}
```

**La description : un document Firestore par vidéo programmée**, sous
l'appareil :

```
devices/{appareil}/diffusions/{diffusionId}
    titre           court texte libre, repère pour l'administrateur dans
                    la liste du PWA — jamais affiché à Jean
    url             (téléchargement Storage)
    octets          taille du fichier
    dureeSec        durée de la vidéo
    récurrence      "ponctuelle" | "quotidienne"
    déclenchement   horodatage complet si "ponctuelle" (date + heure) ;
                    heure seule ("HH:mm") si "quotidienne"
    actif           bool, défaut true — suspendre une diffusion
                    quotidienne sans la supprimer (vacances, pause)
    dernièrePassée  date du dernier jour où elle a effectivement joué
                    (évite un second déclenchement le même jour pour une
                    quotidienne ; sert aussi au statut PWA, voir §3)
    crééLe          horodatage serveur
```

Une diffusion « ponctuelle » dont `déclenchement` est passé et qui a déjà
`dernièrePassée` renseignée est terminée : le PWA peut la retirer de la
liste active (ou l'archiver) une fois jouée, elle ne se répète pas.

## 3. Déroulé côté PWA — l'outil de planification

Nouvel onglet **« Vidéos »** aux côtés d'Appeler / Message vocal / Mot
écrit (même écran à onglets que les deux autres fonctions récentes).

1. **Liste des vidéos programmées**, triée par prochain déclenchement :
   titre, miniature ou icône vidéo, horaire (« Jeudi 14h » ou « Tous les
   jours à 15h30 »), et statut (« à venir », « diffusée aujourd'hui à
   15h30 », « en pause »).
2. **Ajouter une vidéo** : upload du fichier (même geste que le répondeur
   vidéo, `MediaRecorder`/`<input type="file">` selon la source), puis
   formulaire : titre, type de récurrence, date+heure (ponctuelle) ou heure
   seule (quotidienne). Écriture du document Firestore une fois l'upload
   terminé — jamais avant, même règle qu'au §3 étape 4 du répondeur.
3. **Suspendre / reprendre** une diffusion quotidienne sans la supprimer
   (bascule `actif`).
4. **Modifier l'horaire** ou **supprimer** une vidéo programmée (supprime
   le fichier Storage et le document, comme pour le répondeur).
5. **Statut en direct** : la ligne d'une vidéo affiche si elle est en train
   de jouer chez Jean en ce moment (champ `enCours`, voir §4) — utile pour
   savoir si Jean est en train de la regarder avant de la modifier.

## 4. Déroulé côté Jean

**Vérification périodique, pas un job séparé.** La tablette compare déjà
l'heure courante au reste de sa configuration à intervalle régulier pour le
message public (voir `MainActivity`, le même rafraîchissement périodique).
On y ajoute la même vérification pour les diffusions : pour chaque document
actif, son horaire est-il atteint (fenêtre de quelques minutes de
tolérance) et n'a-t-il pas déjà joué aujourd'hui (`dernièrePassée`) ?

**Jamais pendant un appel, ni une diffusion déjà en cours.** Si Jean est en
communication (`IncomingCallActivity` au premier plan) ou qu'une autre
diffusion joue déjà, le déclenchement est simplement reporté à la
vérification suivante — pas de file d'attente ni de rattrapage forcé : à la
vérification suivante où la voie est libre, c'est comme si l'heure venait
d'arriver.

**Deux vidéos prévues au même moment : la première déclenchée gagne**, la
seconde attend son tour à la vérification suivante (donc quelques minutes
plus tard, jamais superposées).

**Si la tablette était éteinte ou l'app fermée au moment prévu :** à la
reprise, une diffusion manquée de moins d'une heure se joue quand même (on
suppose que Jean vient d'allumer la tablette et n'a donc rien vu) ; plus
ancienne, elle est marquée comme manquée pour ce jour et attend son
prochain horaire — pas de rattrapage qui surprendrait Jean en pleine
après-midi avec le reportage du matin.

**Lecture : plein écran, nouvelle activité dédiée**, qui reprend la mise en
page vidéo de `activity_incoming_call.xml` (vidéo plein écran) — sans les
zones de sous-titres ni d'indicateur d'appel, qui n'ont pas de sens ici — et
un seul ajout :

- **Un bouton « Arrêter » large, toujours visible**, posé en permanence
  à l'écran pendant toute la lecture (pas un bouton qui apparaît puis
  disparaît au bout de quelques secondes comme sur un lecteur vidéo
  classique — Jean doit le retrouver à tout moment, sans avoir à toucher
  l'écran pour le faire réapparaître).

Appuyer sur « Arrêter » coupe la lecture et referme l'activité — retour pur
et simple à l'accueil, rien à confirmer.

**À la fin naturelle de la vidéo (sans que Jean n'appuie sur rien) :**
fermeture automatique de l'activité, retour à l'accueil, même traitement
que « Arrêter ».

## 5. Sous-titrage du contenu de la vidéo

**La vidéo doit sous-titrer ce qu'elle dit** — même exigence
d'accessibilité que pour le reste de l'écran de Jean. Mais contrairement au
répondeur (§2/§3 de `architecture-repondeur.md`), où le message dure
quelques secondes et tient en un seul bloc de texte, un reportage dure
plusieurs minutes : il faut de vrais sous-titres **synchronisés**, qui
changent au fil de la vidéo, pas un bloc unique affiché du début à la fin.

- **Générés automatiquement à l'upload**, même mécanisme de reconnaissance
  vocale que le répondeur et le message public, mais appliqué à toute la
  longueur du fichier et **découpé en segments horodatés**
  (`début`/`fin`/`texte`) plutôt qu'en un seul texte.
- **Stockage** : une liste de segments à côté du reste du document
  (`devices/{appareil}/diffusions/{diffusionId}.sousTitres`, tableau de
  `{débutSec, finSec, texte}`) si elle reste sous la limite d'un document
  Firestore (1 Mo — largement suffisant pour du texte, même sur 20
  minutes) ; sinon un fichier `.vtt` à côté de la vidéo dans Storage.
- **Relecture avant publication** : le PWA propose un bouton « Relire »
  après la génération automatique (voir maquette, écran 10) plutôt qu'une
  correction segment par segment, trop lourde pour plusieurs minutes de
  contenu — à préciser en §6 (hypothèse 5) à quoi ressemble cet écran de
  relecture.
- **Affichage côté Jean** : un bandeau sombre translucide, texte blanc gras,
  même langage visuel que les sous-titres d'appel (`RollingCaptionZone`),
  posé en bas de l'écran vidéo, **au-dessus du bouton Arrêter, jamais par-
  dessus lui** — les deux zones sont réservées séparément, pour qu'un
  sous-titre long ne puisse jamais recouvrir le bouton (même raison que
  l'enveloppe/mention posée à côté du texte, jamais au-dessus, pour le
  répondeur et le message public). Le segment affiché suit la position de
  lecture de la vidéo.

L'horloge et la date n'ont pas leur place par-dessus une vidéo plein
écran : masquées pour la durée de la lecture, exactement comme elles le
sont déjà pendant un appel vidéo normal.

## 6. Hypothèses à confirmer

1. **Fenêtre de tolérance de déclenchement** (proposition : 5 minutes —
   assez pour couvrir le délai entre deux vérifications périodiques, sans
   décaler visiblement l'heure annoncée côté PWA).
2. **Délai de rattrapage si la tablette était éteinte** (proposition :
   1 heure, voir §4 — au-delà, on considère que ça aurait surpris Jean
   plutôt qu'aidé).
3. **Limite de taille/durée à l'upload** (proposition : même ordre de
   grandeur qu'un reportage court, par exemple 20 minutes / 500 Mo — à
   confirmer selon le quota Storage du projet).
4. **Titre visible ou pas pendant la lecture** : en dehors des sous-titres
   (§5), aucun autre texte n'est prévu à l'écran (ni bandeau avec le titre
   en haut, ni date/heure) — à confirmer que c'est bien voulu.
5. **Forme de l'écran de relecture des sous-titres générés** (§5) : un
   simple texte continu modifiable (le découpage en segments horodatés
   reste géré automatiquement, l'administrateur ne corrige que les mots),
   ou un vrai éditeur segment par segment avec leurs horodatages affichés
   et modifiables individuellement — plus fidèle mais plus lourd à
   utiliser pour plusieurs minutes de contenu.
