import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
import { MultiplayerGameEngine } from '../server/multiplayer-game-engine.ts';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4200';
const catalog = JSON.parse(await readFile(new URL('../public/data/pokemon-catalog.v1.json', import.meta.url), 'utf8'));
const pokemon = (id) => {
  const entry = catalog.find((entry) => entry.id === id);
  return { id, name: entry.name, rawName: entry.name, types: entry.types,
    sprite: `/images/pokemon/v1/${id}.webp`, artwork: `/images/pokemon/v1/${id}.webp`, nickname: 'Compa', moveStickers: ['Surf'] };
};
const draftState = (cardId, own = [1, 6], rival = [2, 10033]) => ({
  mode: 'festa', players: [{ id: 'own', name: 'Ana', team: own.map(pokemon) }, { id: 'rival', name: 'Luis', team: rival.map(pokemon) }],
  draftOrder: ['own', 'rival'], teamSize: 6, currentRound: 0, currentTurnIndex: 0, finished: false,
  filters: { generations: [1,2,3,4,5,6,7,8,9], mega: true, gigantamax: false },
  requireNicknames: true, festaChance: 0,
  currentTurn: { playerId: 'own', options: [pokemon(25), pokemon(133)], currentIndex: 0, skippedPokemonIds: [], finished: false },
  activeFestaCard: { cardId, phase: 'revealed' },
});
await mkdir('test-results/festa-evolution', { recursive: true });
const browser = await chromium.launch();
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: width === 390 ? 'reduce' : 'no-preference' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/multiplayer-config.js', (route) => route.fulfill({ contentType: 'application/javascript', body: "globalThis.ngMultiplayerUrl = 'http://127.0.0.1:1';" }));
    await page.goto(baseUrl);
    await page.evaluate(() => {
      localStorage.setItem('pokefunny.language', 'es');
      localStorage.setItem('pokefunny.favoritePokemon', '25');
    });
    async function openLocal(state) {
      const draft = { id: 'evolution-test', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), state };
      await page.evaluate((draft) => localStorage.setItem('pokefunny.ten-pick.drafts', JSON.stringify([draft])), draft);
      await page.goto(`${baseUrl}/ten-pick-festa/evolution-test`);
      await page.getByRole('button', { name: 'Resolver carta', exact: true }).click();
    }
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('pokefunny.ten-pick.drafts'))[0].state);
    for (const [cardId, own, rival, chosenName, resultId, targetId] of [
      ['evolve', [1, 6], [132], 'charizard', 10035, 'own'],
      ['devolve', [10034, 132], [132], null, 6, 'own'],
      ['evolve-all', [1], [2], 'ivysaur', 3, 'rival'],
      ['devolve-all', [2], [10033], 'venusaur-mega', 3, 'rival'],
    ]) {
      const state = draftState(cardId, own, rival);
      await openLocal(state);
      if (chosenName) await page.locator('.festa-resolution .festa-pokemon').filter({ hasText: chosenName }).click();
      if (cardId === 'evolve') {
        await expect(page.locator('.festa-resolution .festa-pokemon')).toHaveCount(2);
        await page.locator('.festa-resolution .festa-pokemon').filter({ hasText: 'Charizard Mega Y' }).click();
      }
      if (width === 1280) {
        await page.locator('.evolution-stage .reroll-spinning').waitFor();
        const animation = await page.locator('.reroll-spinning img').evaluate((image) => getComputedStyle(image).animationName);
        assert.match(animation, cardId.startsWith('devolve') ? /devolution-pulse/ : /evolution-pulse/);
      }
      await page.locator('.reroll-result').waitFor();
      const pending = (await saved()).activeFestaCard;
      assert.equal(pending.replacement.id, resultId);
      assert.equal(pending.target.playerId, targetId);
      await page.screenshot({ path: `test-results/festa-evolution/${cardId}-${width}.png`, fullPage: true });
      if (cardId === 'evolve-all') {
        await page.reload();
        await page.locator('.reroll-result').waitFor();
        assert.deepEqual((await saved()).activeFestaCard, pending, 'Reload must resume the same transformation');
      }
      await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
      const after = await saved();
      assert.equal(after.activeFestaCard, undefined);
      assert.deepEqual(after.currentTurn, state.currentTurn);
      assert.equal(after.players.find((player) => player.id === targetId).team[pending.target.index].nickname, 'Compa');
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    for (const cardId of ['first-stage', 'minor-legendary', 'opponent-first-stage', 'opponent-minor-legendary', 'opponent-fully-evolved']) {
      await openLocal(draftState(cardId));
      const picker = page.locator('app-pokemon-choice');
      await picker.locator('.choice-grid button').first().waitFor();
      const query = cardId.includes('legendary') ? 'mewtwo' : cardId.includes('fully') ? 'charizard' : 'bulbasaur';
      await picker.locator('input[type="search"]').fill(query);
      await picker.locator('.choice-grid button').first().click();
      const dialog = picker.locator('dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Confirmar', exact: true })).toBeDisabled();
      await dialog.locator('input').fill('Nuevo compa');
      await dialog.getByRole('button', { name: 'Cancelar' }).click();
      await expect(dialog).not.toBeVisible();
      assert((await saved()).activeFestaCard, 'Cancel must preserve the card');
      await picker.locator('.choice-grid button').first().click();
      await dialog.locator('input').fill('Nuevo compa');
      await page.screenshot({ path: `test-results/festa-evolution/picker-${cardId}-${width}.png`, fullPage: true });
      await dialog.getByRole('button', { name: 'Confirmar', exact: true }).click();
      await expect(picker).toHaveCount(0);
      assert.equal((await saved()).currentTurn.selectedPokemon.nickname, 'Nuevo compa');
    }
    await page.goto(`${baseUrl}/play/UITEST`);
    await page.locator('app-multiplayer-play').waitFor();
    const engine = new MultiplayerGameEngine();
    for (const cardId of ['first-stage', 'minor-legendary', 'opponent-first-stage', 'opponent-minor-legendary', 'opponent-fully-evolved', 'evolve', 'devolve', 'evolve-all', 'devolve-all']) {
      const game = { roomCode: 'UITEST', phase: 'playing', hostToken: 'test', hostConnected: true,
        setup: { mode: 'festa', teamSize: 6, filters: draftState(cardId).filters },
        players: [{ id: 'own', name: 'Ana', token: 'one', connected: true }, { id: 'rival', name: 'Luis', token: 'two', connected: true }],
        stateVersion: 1, processedActions: [], createdAt: Date.now(), updatedAt: Date.now(), draft: draftState(cardId),
      };
      await engine.startFestaResolution(game, 'own', 'start');
      const actor = game.players.find((player) => player.id === game.draft.activeFestaCard?.resolvingPlayerId);
      const state = await engine.playerState(game, actor);
      await page.evaluate((state) => {
        const component = window.ng.getComponent(document.querySelector('app-multiplayer-play'));
        component.socket.restorePlayerImages(state);
        component.socket.playerState.set(state);
        component.socket.connected.set(true);
        component.socket.resolveFestaPokemon = async (id, nickname) => { window.chosenPokemon = { id, nickname }; };
        component.socket.resolveFestaTransformation = async (key, id) => { window.chosenEvolution = { key, id }; };
        window.chosenPokemon = null;
        window.chosenEvolution = null;
        window.ng.applyChanges(component);
      }, state);
      if (state.controls.kind === 'festa-pokemon-choice') {
        const picker = page.locator('app-pokemon-choice');
        await picker.locator('input[type="search"]').fill('zzzzzz');
        await expect(picker.locator('.choice-grid')).toContainText('No hay resultados');
        await picker.locator('input[type="search"]').fill(String(state.controls.choices[0].id));
        await picker.locator('.choice-grid button').first().click();
        assert.equal(await page.evaluate(() => window.chosenPokemon), null);
        await picker.locator('dialog input').fill('Online compa');
        await picker.locator('dialog').getByRole('button', { name: 'Confirmar' }).click();
        assert.equal((await page.evaluate(() => window.chosenPokemon)).nickname, 'Online compa');
        await picker.locator('dialog').getByRole('button', { name: 'Cancelar' }).click();
      } else {
        const target = state.controls.targets[0];
        await page.locator('.controller .choice-grid button').first().click();
        if (target.alternatives.length > 1) await page.locator('.controller .choice-grid button').first().click();
        assert.deepEqual(await page.evaluate(() => window.chosenEvolution), { key: target.key, id: target.alternatives[0].id });
        const before = game.draft;
        await engine.resolveTransformation(game, actor.id, target.key, 'resolve', target.alternatives[0].id);
        await engine.animateResolvedFesta(game, before);
        const animationState = await engine.playerState(game, actor);
        await page.evaluate((state) => {
          const component = window.ng.getComponent(document.querySelector('app-multiplayer-play'));
          component.socket.restorePlayerImages(state);
          component.socket.playerState.set(state);
          window.ng.applyChanges(component);
        }, animationState);
        if (width === 1280) {
          await page.locator('.evolution.transforming').waitFor();
          const animation = await page.locator('.evolution img').evaluate((image) => getComputedStyle(image).animationName);
          assert.match(animation, cardId.startsWith('devolve') ? /devolution-pulse/ : /evolution-pulse/);
        }
        await expect(page.locator('.evolution')).not.toHaveClass(/transforming/);
        await page.locator('.evolution img').evaluate((image) => image.decode());
        await page.screenshot({ path: `test-results/festa-evolution/online-${cardId}-${width}.png`, fullPage: true });
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    assert.deepEqual(errors, []);
    console.log(`${width}px: four evolution cards and all searchable choice cards passed locally and online`);
    await context.close();
  }
} finally { await browser.close(); }
