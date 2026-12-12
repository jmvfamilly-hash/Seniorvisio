# Senior Visio — repères pour Claude

**Avant toute chose, lire `docs/journal-echanges.md`** : résumé courant des
échanges avec l'utilisateur (décisions prises, chantiers en cours, idées
mises de côté). À tenir à jour après chaque échange notable, pas seulement
quand on me le demande.

## Règles de travail qui ne changent pas

- Rien en production sans passer par la validation d'abord.
- Android : développer sur `claude/android-apk-debug-build-d3zwgj` (sûre,
  ne touche que `test_tablet`). CI : `build-validation-apk.yml`.
- PWA/web-caller : développer sur la branche `validation` **uniquement** —
  `claude/android-apk-debug-build-d3zwgj` déclenche le déploiement du PWA de
  PRODUCTION sur GitHub Pages (voir `.github/workflows/deploy-web-caller.yml`).
  CI de validation : `deploy-test-pwa.yml` → `seniorvisio-test.web.app`.
- Nouvelle fonction utilisateur = doc d'architecture dans `docs/` + maquette
  visuelle (Artifact) confirmées avec l'utilisateur avant d'écrire le code.
- Chaque correctif vérifié par CI (GitHub Actions) avant d'être annoncé fait ;
  donner le lien de l'APK/déploiement résultant.
