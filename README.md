# Pokefunny

This project was generated using [Angular CLI](https://github.com/angular/angular-cli) version 21.1.1.

For online rooms, local network play and public deployment, see [Modo online](server/ONLINE.md).

## Liar’s Vault

Available at `/liars-vault` and on the home screen between Ten Pick and PokeGacha. The menu offers Liar’s Vault (`/liars-vault/local`) first, followed by Liar’s Vault Online (`/liars-vault/online`). Both use a visual FESTA deck picker. Two players alternate between liar and interrogator to build teams of 1–30 Pokémon. Local shared-device play saves automatically and hides private information behind a handoff screen. Online play uses the existing multiplayer server; the creator is also a player.

The shared rules live in `src/app/models/liars-vault.engine.ts`. Online clients receive role-specific projections through the `/vault` Socket.IO namespace. Only completed rounds enter the public history. Accepted Surprise Training rewards keep three distinct regular move options across reloads and reconnects, and require one choice; the original FESTA card is unchanged. Training follows FESTA’s extra-move rules, so it can grant moves outside the natural learnset; Z/Max moves, Struggle and duplicate stickers are excluded, and species/type-specific requirements are checked.

Run `npm run test:server` and `npm test -- --watch=false`. With the frontend and backend running, use `node --import tsx scripts/check-liars-vault.mjs http://localhost:4200 http://localhost:3000` for complete browser games, privacy handoffs, reconnects and PokéPaste export. Screenshots are saved in `tmp/liars-vault`.

## Development server

To start a local development server, run:

```bash
ng serve
```

Once the server is running, open your browser and navigate to `http://localhost:4200/`. The application will automatically reload whenever you modify any of the source files.

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project run:

```bash
ng build
```

This will compile your project and store the build artifacts in the `dist/` directory. By default, the production build optimizes your application for performance and speed.

## Running unit tests

To execute unit tests with the [Vitest](https://vitest.dev/) test runner, use the following command:

```bash
ng test
```

## Running end-to-end tests

For end-to-end (e2e) testing, run:

```bash
ng e2e
```

Angular CLI does not come with an end-to-end testing framework by default. You can choose one that suits your needs.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.
