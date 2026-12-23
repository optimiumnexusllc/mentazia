@AGENTS.md

## Avant chaque push

- L’interface ou le site public a changé : `pnpm readme:captures` (ou `--only <pages>`), puis regarder chaque image de `docs/captures/`.
- Mettre à jour `README.md` (et `README.en.md` si besoin) : fonctionnalités, captures, liens vers `docs/`.
- `node scripts/readme/check.mjs` : chaque image et lien relatif du README existe.
