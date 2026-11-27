# IvoirCiv

La Côte d'Ivoire comme un jeu de civilisation, construite avec des données publiques réelles.
Inspiré de [USA Civ](https://karpathy.ai/usaciv/) d'Andrej Karpathy.

**Démo :** https://chaamsak.github.io/ivoirciv/

## Ce qu'il y a dedans

- 3 663 cases terrestres de 10 km, 33 régions et districts, 111 départements, 510 sous-préfectures
- 26 lentilles : pauvreté, scolarisation, santé, banques, couverture mobile, cacao, hévéa, anacarde, coton, riz, igname, élevage, pluie, température, potentiel solaire, PM2.5, réchauffement, évolution des pluies…
- Vue de ville pour les 111 chefs-lieux : quartiers attribués par règles, titres (« Capitale du cacao »), citoyens, comparaison aux 33 régions
- 9 conseillers (Agriculture, Énergie, Mines, Éducation, Santé, Économie, Climat, Infrastructures, Culture) et un Explorateur (tableau + nuage de points, lié à la carte)
- 16 merveilles choisies par règles publiées (plus grande centrale, plus grand barrage, sites UNESCO…)

## Traduction en langage Civ

| Civ | Donnée réelle |
|---|---|
| 🌾 Nourriture | Production vivrière régionale (igname, manioc, plantain, maïs, riz…) |
| ⚙️ Production | Centrales (MW), mines, ports, zones industrielles, population |
| 💰 Or | Valeur bord champ du cacao, du café et de l'anacarde aux prix garantis, plus ports et banques |
| 🔬 Science | Écoles primaires, établissements secondaires, universités publiques |
| 🎭 Culture | Sites UNESCO, parcs nationaux, merveilles |

## Sources

geoBoundaries · RGPH 2021 (INS/ANStat) · Référentiel de Données Solaires de la Côte d'Ivoire (ERA5, NASA POWER, CAMS) · profils des 33 pôles compétitifs (Ministère de l'Économie) · EHCVM 2018/2021 · WRI Global Power Plant Database · OurAirports · Natural Earth · Fatiando/ETOPO · Wikidata via Geomelon · prix bord champ officiels · UNESCO. Détails et limites dans le bouton **?** de l'application.

## Reconstruire les données

```bash
pip install shapely numpy netCDF4
python pipeline/build.py   # lit les fichiers bruts, écrit data/*.json
```

Les profils régionaux extraits et les listes établies à la main sont dans `sources/`.
