import { mkdir, readFile } from 'node:fs/promises';
import { chromium, webkit, expect } from '@playwright/test';
import { Dex } from '@pkmn/dex';
import { toShowdownSpeciesName } from '../src/app/models/pokemon-dex.ts';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4302';
const backend = process.argv[3] ?? 'http://127.0.0.1:3302';
const output = 'tmp/liars-vault';
await mkdir(output, { recursive: true });
const catalog = JSON.parse(await readFile('public/data/pokemon-catalog.v1.json', 'utf8'));

async function contextFor(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    localStorage.setItem('pokefunny.favoritePokemon', '25');
    localStorage.setItem('pokefunny.language', 'es');
  });
  await context.route('**/multiplayer-config.js', route => route.fulfill({ contentType: 'application/javascript', body: `globalThis.ngMultiplayerUrl = '${backend}';` }));
  // Export uses the existing Pokémon API adapter; keep this check deterministic and offline.
  await context.route('https://pokeapi.co/api/v2/pokemon/*', async route => {
    const id = Number(route.request().url().split('/').filter(Boolean).pop());
    const entry = catalog.find(entry => entry.id === id);
    const species = Dex.species.get(toShowdownSpeciesName(entry.name));
    await route.fulfill({ json: { name: entry.name, is_default: id < 10000,
      species: { name: species.baseSpecies.toLowerCase() },
      abilities: [{ ability: { name: species.abilities['0'] }, slot: 1, is_hidden: false }] } });
  });
  return context;
}
function statements(round) {
  const category = round.category;
  const candidates = round.candidates ?? round.slots;
  const claims = candidates.map(({ facts }) => category === 'type' ? facts.types[0]
    : category === 'ability' ? facts.abilities[0] : category === 'stage' ? facts.stage
    : String(category === 'height' ? facts.height : category === 'bst' ? facts.bst : facts.generation));
  const facts = candidates[0].facts;
  claims[0] = category === 'type' ? ['grass', 'water', 'fire'].find(type => !facts.types.includes(type))
    : category === 'ability' ? facts.abilities.includes('pressure') ? 'levitate' : 'pressure'
    : category === 'stage' ? facts.stage === 'single' ? 'final' : 'single'
    : String(category === 'height' ? facts.height + 1 : category === 'bst' ? facts.bst + 1 : facts.generation === 1 ? 2 : 1);
  return claims;
}
async function fillClaims(page, round) {
  const claims = statements(round);
  for (let i = 0; i < 3; i++) {
    const input = page.locator(`#vault-claim-${i}`);
    if (await input.evaluate(el => el.tagName === 'SELECT')) await input.selectOption(claims[i]);
    else await input.fill(claims[i]);
  }
  await expect(page.getByRole('button', { name: 'Confirmar descripciones', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Confirmar descripciones', exact: true }).click();
}
async function unlock(page) {
  if (await page.locator('.handoff').isVisible()) {
    await expect(page.locator('.evidence')).toHaveCount(0);
    await page.getByRole('button', { name: 'Estoy listo', exact: true }).click();
  }
}
async function decisions(page) {
  const evidence = page.locator('.evidence');
  await expect(evidence.locator('.pokemon')).toHaveCount(0);
  for (const index of [1, 0]) {
    await evidence.nth(index).locator('.decision-actions button').nth(0).click();
    await evidence.nth(index).locator('.decision-actions button').nth(1).click();
  }
  await page.getByRole('button', { name: 'Bloquear las dos elecciones', exact: true }).click();
}
async function setup(page, online = false) {
  await page.locator('[name=firstName]').fill('Ana');
  if (!online) await page.locator('[name=secondName]').fill('Bruno');
  await page.locator('[name=teamSize]').fill('1');
  for (const card of ['reveal-zoroark', 'reveal-ditto', 'change-form', 'evolve', 'ability-unlimited']) {
    const button = page.locator(`.deck-card[data-card-id="${card}"]`);
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await expect(button).toHaveClass(/disabled/);
  }
  await page.getByRole('button', { name: 'Crear partida', exact: true }).click();
  await expect(page.locator(online ? '.lobby' : '.handoff')).toBeVisible();
}

for (const [browserType, width] of [[chromium, 1440], [chromium, 390], [webkit, 320]]) {
  const browser = await browserType.launch();
  try {
    const context = await contextFor(browser, width);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(baseUrl);
    await expect(page.locator('.home .mode h2')).toHaveText(['Ten Pick', 'Liar’s Vault', 'PokeGacha']);
    await page.locator('.home a[href="/liars-vault"]').click();
    await expect(page.locator('.vault-mode-list h2')).toHaveText(['Liar’s Vault', 'Liar’s Vault Online']);
    await page.screenshot({ path: `${output}/modes-${browserType.name()}-${width}.png`, fullPage: true });
    await page.locator('a[href="/liars-vault/local"]').click();
    await expect(page.locator('[name=mode]')).toHaveCount(0);
    await expect(page.locator('.join-panel')).toHaveCount(0);
    await expect(page.locator('.deck-card app-festa-card')).toHaveCount(6);
    await expect(page.getByRole('button', { name: 'Crear partida', exact: true })).toBeEnabled();
    await page.screenshot({ path: `${output}/setup-${browserType.name()}-${width}.png`, fullPage: true });
    await setup(page);
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('pokefunny.vault.local.v1')));
    for (let roundNumber = 1; roundNumber <= 2; roundNumber++) {
      await unlock(page);
      await page.locator('.category-choices button').first().click();
      await expect(page.locator('.prepare-form')).toBeVisible();
      const current = await saved();
      await fillClaims(page, current.round);
      for (const index of [2, 0, 1]) await page.locator('.evidence').nth(index).getByRole('button', { name: 'Revelar descripción', exact: true }).click();
      await expect(page.locator('.handoff')).toBeVisible();
      await unlock(page);
      await decisions(page);
      await expect(page.locator('.handoff')).toBeVisible();
      await unlock(page);
      for (const index of [1, 2, 0]) {
        await expect(page.locator('.identity-revealed')).toHaveCount([1, 2, 0].indexOf(index));
        await page.locator('.evidence').nth(index).getByRole('button', { name: 'Abrir Poké Ball', exact: true }).click();
      }
      await expect(page.locator('.handoff')).toBeVisible();
      await unlock(page);
      if (roundNumber === 1) {
        await page.locator('.reward-card').click();
        await expect(page.locator('.reward-options button')).toHaveCount(3);
        await expect(page.getByRole('button', { name: 'Rechazar recompensas', exact: true })).toHaveCount(0);
        const options = (await saved()).round.reward.options;
        await page.reload();
        await page.getByRole('button', { name: 'Continuar partida local', exact: true }).click();
        await expect(page.locator('.handoff')).toBeVisible();
        await unlock(page);
        await expect(page.locator('.reward-options button')).toHaveCount(3);
        expect((await saved()).round.reward.options).toEqual(options);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: `${output}/training-${browserType.name()}-${width}.png`, fullPage: true });
        await page.locator('.reward-options button').first().click();
      } else await page.getByRole('button', { name: 'Rechazar recompensas', exact: true }).click();
      await expect(page.locator('[data-phase=summary]')).toBeVisible();
      await page.getByRole('button', { name: roundNumber === 1 ? 'Siguiente ronda' : 'Ver resultados', exact: true }).click();
    }
    await expect(page.locator('.results')).toBeVisible();
    const result = await saved();
    expect(result.players.map(player => player.team.length)).toEqual([1, 1]);
    expect(result.history).toHaveLength(2);
    const trainedIndex = result.players.findIndex(player => player.team[0].moveStickers?.length);
    await page.locator('.public-teams .team').nth(trainedIndex).locator('.export button').click();
    await expect(page.locator('.paste-editor textarea')).toHaveValue(new RegExp(`- ${result.players[trainedIndex].team[0].moveStickers[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `${output}/results-${browserType.name()}-${width}.png`, fullPage: true });
    expect(errors).toEqual([]);
    console.log(`${browserType.name()} ${width}px: complete local game, privacy handoffs, independent decisions, individual reveals, mandatory training, saved choices, rejection and export passed`);
  } finally { await browser.close(); }
}

const browser = await chromium.launch();
try {
  const contexts = await Promise.all([contextFor(browser, 1440), contextFor(browser, 390)]);
  const pages = await Promise.all(contexts.map(context => context.newPage()));
  const views = new Map();
  for (const page of pages) page.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
    if (typeof payload !== 'string') return;
    const start = payload.indexOf('["state",');
    if (start >= 0) views.set(page, JSON.parse(payload.slice(start))[1]);
  }));
  await pages[0].goto(`${baseUrl}/liars-vault/online`);
  await expect(pages[0].locator('.loading')).toHaveCount(0);
  await setup(pages[0], true);
  await expect(pages[0].locator('.lobby')).toBeVisible();
  await pages[1].goto(pages[0].url());
  await pages[1].locator('[name=joinName]').fill('Bruno');
  await pages[1].getByRole('button', { name: 'Entrar', exact: true }).click();
  await pages[0].getByRole('button', { name: 'Comenzar interrogatorio', exact: true }).click();
  for (let roundNumber = 1; roundNumber <= 2; roundNumber++) {
    await expect.poll(() => views.get(pages[0])?.game?.phase).toBe('category');
    const liar = pages.find(page => views.get(page).youId === views.get(page).game.round.liarId);
    const detective = pages.find(page => page !== liar);
    await expect(detective.locator('.evidence .pokemon')).toHaveCount(0);
    expect(views.get(detective).game.round.slots.every(slot => !slot.pokemon && !slot.facts)).toBe(true);
    await liar.locator('.category-choices button').first().click();
    await expect(liar.locator('.prepare-form')).toBeVisible();
    await fillClaims(liar, views.get(liar).game.round);
    for (const index of [1, 2, 0]) await liar.locator('.evidence').nth(index).getByRole('button', { name: 'Revelar descripción', exact: true }).click();
    await decisions(detective);
    for (const index of [0, 2, 1]) await liar.locator('.evidence').nth(index).getByRole('button', { name: 'Abrir Poké Ball', exact: true }).click();
    await detective.locator('.reward-card').click();
    await expect(detective.locator('.reward-options button')).toHaveCount(3);
    const options = views.get(detective).game.round.reward.options;
    await detective.reload();
    await expect(detective.locator('.reward-options button')).toHaveCount(3);
    expect(views.get(detective).game.round.reward.options).toEqual(options);
    await detective.locator('.reward-options button').first().click();
    await detective.getByRole('button', { name: roundNumber === 1 ? 'Siguiente ronda' : 'Ver resultados', exact: true }).click();
  }
  for (const page of pages) {
    await expect(page.locator('.results')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `${output}/online-${page === pages[0] ? 'desktop' : 'mobile'}.png`, fullPage: true });
  }
  console.log('Online desktop + phone: complete game, secret projections, two participating players, reconnect and stable training choices passed');
} finally { await browser.close(); }
