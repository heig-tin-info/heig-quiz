# Correction d'un circuit

Une question de type circuit se corrige de deux manières. Le choix ne
concerne pas votre sévérité, mais ce que la question demande. Un modèle de
langage ne corrige jamais un circuit : la simulation est la correction.

## Vous

Vous ouvrez la réponse et attribuez les points vous-même. L'écran montre tout
de même ce que la netlist a lu — ce qui est resté en l'air, quelle valeur n'a
pas pu être interprétée — ainsi que les signaux, si la question a des stimuli
et qu'un simulateur était disponible. C'est le bon mode pour une question qui
porte sur une topologie, une convention de dessin ou une explication, et le
seul qui ne coûte rien à publier.

## Simulation

Chaque stimulus est simulé deux fois, une fois sur le circuit de l'étudiant et
une fois sur votre référence, puis les deux signaux de sortie sont comparés.
Un stimulus est réussi quand l'écart reste sous la **tolérance**, exprimée en
fraction de l'amplitude crête à crête de la référence : 5 % est indulgent, 1 %
exige les valeurs exactes.

Un stimulus réglé sur **Diagramme de Bode** balaie plutôt une bande de
fréquences, autour de la polarisation continue que vous indiquez, et compare le
gain et la phase de la sortie. Il est réussi quand la courbe de l'étudiant reste
dans la **tolérance de gain** (1 dB par défaut) et la **tolérance de phase**
(10°, ou aucune) de la vôtre à chaque fréquence. Là où votre courbe descend de
plus que le **plancher** (60 dB) sous son propre maximum, la sortie de
l'étudiant doit seulement rester aussi basse. Un diagramme de Bode est une vue
petits signaux : réservez-le aux filtres et aux amplificateurs utilisés dans
leur zone linéaire.

Ce mode exige un circuit de référence et au moins un stimulus, sans quoi la
question ne se publie pas. Un étudiant dont le circuit ne peut pas être
transformé en netlist — broche en l'air, valeur hors plage — n'obtient rien
sur ce stimulus, et la raison lui est indiquée.

## Oscillateurs, monostables et comparateurs

La phase d'un oscillateur dépend de son démarrage : comparer son signal
point par point refuserait un circuit juste. Réglez plutôt la
**Comparaison** du stimulus sur **Période et niveaux** : la sortie est
mesurée après la durée ignorée, puis sa fréquence, ses niveaux haut et bas et
ses durées haute et basse sont comparés à ceux de votre référence. Les durées
doivent rester dans la **tolérance sur les durées** des vôtres, et les
niveaux dans la **tolérance sur les niveaux** rapportée à votre amplitude,
5 % chacune par défaut. Choisissez-la pour un oscillateur, un monostable
déclenché par une impulsion périodique, ou un comparateur ou un trigger de
Schmitt attaqué par un signal périodique.

Un oscillateur n'a pas d'entrée : choisissez la source **Aucune**. Il
démarre seul, après environ 25 de ses constantes de temps. Réglez donc
**Ignorer** au-delà, gardez au moins trois périodes ensuite, et assez
d'**Échantillons** pour en avoir 50 par période. **Simuler la référence**
montre ce que mesure votre circuit avant la publication. Si votre référence
n'oscille pas dans la fenêtre, une correction vous est laissée à vérifier au
lieu d'être validée. L'étudiant voit la fréquence, les niveaux et les durées
mesurés sous son graphique, et les vôtres à côté seulement quand la question
montre le signal attendu.

## Stimuli cachés

Un stimulus caché est corrigé comme les autres, mais l'étudiant n'en voit
ni le nom, ni les paramètres, ni le signal : il sait seulement combien il y
en a et ce qu'ils valent, comme pour les cas de test cachés d'une question
de code. Seule exception : une évaluation qui montre la réponse attendue ;
son retour montre alors tous les stimuli, cachés compris.
