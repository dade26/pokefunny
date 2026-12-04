import { beforeAll, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { Dex } from '@pkmn/dex';
import { VaultEngine, VaultCatalogEntry } from '../src/app/models/liars-vault.engine';
import { VaultAction, VaultCardId, VaultState, VAULT_CARDS, vaultActor } from '../src/app/models/liars-vault.model';
import { FESTA_CARDS } from '../src/app/models/festa-cards';
import { festaModifierRule, FestaCatalog } from '../src/app/models/festa-modifiers';

describe('Liar’s Vault rules and privacy', () => {
  let engine: VaultEngine;
  let catalog: VaultCatalogEntry[];
  let festa: FestaCatalog;
  beforeAll(async () => {
    catalog = JSON.parse(await readFile('public/data/pokemon-catalog.v1.json', 'utf8'));
    festa = JSON.parse(await readFile('public/data/festa-catalog.v1.json', 'utf8'));
    engine = new VaultEngine(catalog, festa, Dex);
  });
  function create(cards: readonly VaultCardId[] = VAULT_CARDS, teamSize = 1): VaultState {
    return engine.create({ teamSize, enabledCards: [...cards] }, [{ id: 'a', name: 'Zorua' }, { id: 'b', name: 'Yungoos' }]);
  }
  function act(state: VaultState, action: VaultAction): VaultState { return engine.act(state, vaultActor(state), state.version, action); }
  function prepared(cards: readonly VaultCardId[] = VAULT_CARDS, teamSize = 1): VaultState {
    let state = create(cards, teamSize);
    state.round.categories = ['type', 'bst'];
    // Identical statements are valid: Squirtle and Greninja are Water, Bulbasaur is not.
    state.round.candidates = [7, 1, 658].map((id) => {
      const entry = catalog.find((e) => e.id === id)!;
      return { facts: engine.facts(entry), pokemon: { id, rawName: entry.name, name: entry.name, types: entry.types, sprite: '', artwork: '' } };
    });
    state = act(state, { type: 'category', category: 'type' });
    return act(state, { type: 'prepare', claims: ['water', 'water', 'water'], lieIndex: 1 });
  }
  function reward(cards: readonly VaultCardId[] = VAULT_CARDS, correct = true): VaultState {
    let state = prepared(cards);
    for (const index of [2, 0, 1]) state = act(state, { type: 'describe', index });
    state = act(state, { type: 'decide', suspectIndex: correct ? 1 : 0, pickIndex: 1 });
    for (const index of [1, 0, 2]) state = act(state, { type: 'reveal', index });
    return state;
  }

  it('uses all eligible generations and forms, permits repeats, and has valid form-specific facts', () => {
    expect(engine.catalog.length).toBeGreaterThan(1000);
    expect(engine.catalog.some((e) => e.name.includes('-mega'))).toBe(true);
    expect(engine.catalog.some((e) => e.name.includes('-gmax') || e.id === 10190)).toBe(false);
    for (const entry of engine.catalog) {
      const facts = engine.facts(entry);
      expect(facts.height, entry.name).toBeGreaterThan(0);
      expect(facts.bst, entry.name).toBeGreaterThan(0);
      expect(facts.abilities.length, entry.name).toBeGreaterThan(0);
    }
    const deterministic = new VaultEngine(catalog, festa, Dex, () => 0);
    const state = deterministic.create({ teamSize: 8, enabledCards: [] }, [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
    expect(state.round.candidates.map((c) => c.pokemon.id)).toEqual([1, 1, 1]);
    expect(new Set(state.round.categories).size).toBe(2);
  });

  it('allows three identical statements and the same suspect and team pick', () => {
    const state = reward([]);
    expect(state.phase).toBe('summary');
    expect(state.round.suspectIndex).toBe(state.round.pickIndex);
    expect(state.players.find((p) => p.id === state.round.detectiveId)?.team[0].id).toBe(1);
    expect(state.history[0].claims).toEqual(['water', 'water', 'water']);
  });

  it('sends no private candidates, claims, lie, result or current history to the interrogator', () => {
    let state = prepared();
    const viewer = state.round.detectiveId;
    let view = engine.view(state, viewer);
    expect(view.round.slots.every((slot) => !slot.pokemon && !slot.facts && slot.claim === undefined)).toBe(true);
    expect(view.round.lieIndex).toBeUndefined();
    expect(view.round.result).toBeUndefined();
    expect(view.history).toEqual([]);
    expect(view.round).not.toHaveProperty('candidates');
    state = act(state, { type: 'describe', index: 0 });
    view = engine.view(state, viewer);
    expect(view.round.slots[0].claim).toBe('water');
    expect(view.round.slots[0].pokemon).toBeUndefined();
    expect(view.round.slots[1].claim).toBeUndefined();
    state = act(act(state, { type: 'describe', index: 1 }), { type: 'describe', index: 2 });
    state = act(state, { type: 'decide', suspectIndex: 1, pickIndex: 1 });
    expect(engine.view(state, viewer).round.correct).toBeUndefined();
    state = act(state, { type: 'reveal', index: 0 });
    view = engine.view(state, viewer);
    expect(view.round.slots[0].pokemon?.id).toBe(7);
    expect(view.round.slots[1].pokemon).toBeUndefined();
    expect(view.round.slots[2].facts).toBeUndefined();
    expect(view.round.correct).toBeUndefined();
  });

  it('rejects invalid roles, stale/duplicated actions, invalid claims and changes after decisions lock', () => {
    let state = create();
    expect(() => engine.act(state, state.round.detectiveId, state.version, { type: 'category', category: state.round.categories[0] })).toThrow('wrongRole');
    const old = state;
    state = act(state, { type: 'category', category: state.round.categories[0] });
    expect(() => engine.act(state, state.round.liarId, old.version, { type: 'category', category: old.round.categories[0] })).toThrow('stale');
    expect(() => act(state, { type: 'prepare', claims: ['', '', ''], lieIndex: 0 })).toThrow();
    state = prepared();
    expect(() => act(state, { type: 'decide', suspectIndex: 1, pickIndex: 1 })).toThrow('invalidAction');
    for (const index of [0, 1, 2]) state = act(state, { type: 'describe', index });
    state = act(state, { type: 'decide', suspectIndex: 1, pickIndex: 1 });
    expect(() => act(state, { type: 'decide', suspectIndex: 0, pickIndex: 0 })).toThrow();
    expect(() => act(state, { type: 'reveal', index: 3 })).toThrow();
  });

  it('requires exactly one lie on the designated slot', () => {
    let state = create(); state.round.categories = ['type', 'height'];
    state = act(state, { type: 'category', category: 'type' });
    const truths = state.round.candidates.map((candidate) => candidate.facts.types[0]);
    expect(() => act(state, { type: 'prepare', claims: truths, lieIndex: 0 })).toThrow('oneLie');
    expect(() => engine.normalizeClaim('height', 'NaN')).toThrow('invalidClaim');
    expect(() => engine.normalizeClaim('bst', '12.5')).toThrow('invalidClaim');
    const facts = engine.facts(catalog.find((entry) => entry.id === 25)!);
    expect(engine.isTrue(facts, 'height', engine.normalizeClaim('height', '0,400'))).toBe(true);
    expect(facts.abilities).toContain('lightningrod');
    expect(engine.facts(catalog.find((entry) => entry.name === 'charizard-mega-x')!).bst).toBe(634);
    expect(engine.facts(catalog.find((entry) => entry.id === 133)!).stage).toBe('first');
  });

  it('generates exactly three unique training choices once, requires one, and preserves it in the team and history', () => {
    let state = reward(['move-random']);
    state = act(state, { type: 'card', cardId: 'move-random' });
    const saved = structuredClone(state);
    const options = state.round.reward!.options;
    expect(options).toHaveLength(3);
    expect(new Set(options.map((option) => option.id)).size).toBe(3);
    expect(options.some((option) => option.id === 'original')).toBe(false);
    expect(options.every((option) => Dex.moves.get(option.id).exists && !Dex.moves.get(option.id).isMax && !Dex.moves.get(option.id).isZ)).toBe(true);
    expect(() => act(state, { type: 'reject' })).toThrow('mandatoryOption');
    expect(() => act(state, { type: 'card', cardId: 'move-random' })).toThrow('invalidChoice');
    expect(() => act(state, { type: 'next' })).toThrow('invalidAction');
    expect(() => act(state, { type: 'option', optionId: 'original' })).toThrow('invalidChoice');
    expect(engine.view(JSON.parse(JSON.stringify(state)), state.round.detectiveId).round.reward!.options).toEqual(options);
    expect(state).toEqual(saved);
    state = act(state, { type: 'option', optionId: options[0].id });
    expect(state.round.result!.moveStickers).toEqual([options[0].name]);
    expect(state.players.find((p) => p.id === state.round.detectiveId)!.team[0].moveStickers).toEqual([options[0].name]);
    expect(state.history[0].result!.moveStickers).toEqual([options[0].name]);
    expect(() => act(state, { type: 'option', optionId: options[1].id })).toThrow();
  });

  it('only offers training moves compatible with the Pokémon and never repeats an existing training', () => {
    const restrictedIds = ['aurawheel', 'darkvoid', 'hyperspacefury', 'burnup', 'doubleshock', 'struggle'];
    const constrained = new VaultEngine(catalog, { ...festa, moves: festa.moves.filter((move) => restrictedIds.includes(move.id)) }, Dex);
    const bulbasaur = { id: 1, rawName: 'bulbasaur', name: 'Bulbasaur', sprite: '', artwork: '', types: ['grass', 'poison'] };
    expect(constrained.compatibleCards(bulbasaur, ['move-random'])).toEqual([]);
    const threeMoves = festa.moves.filter((move) => ['tackle', 'growl', 'protect'].includes(move.id));
    const limited = new VaultEngine(catalog, { ...festa, moves: threeMoves }, Dex);
    expect(limited.compatibleCards(bulbasaur, ['move-random'])).toEqual(['move-random']);
    expect(limited.compatibleCards({ ...bulbasaur, moveStickers: ['Protect'] }, ['move-random'])).toEqual([]);
  });

  it('allows rejecting training at the initial draw and never offers incompatible cards', () => {
    let state = reward(['move-random']);
    state = act(state, { type: 'reject' });
    expect(state.phase).toBe('summary');
    expect(state.round.result!.moveStickers).toBeUndefined();
    const single = catalog.find((entry) => entry.id === 132)!;
    const pokemon = { id: single.id, rawName: single.name, name: single.name, sprite: '', artwork: '', types: single.types };
    expect(engine.compatibleCards(pokemon, ['evolve', 'change-form', 'reveal-ditto'])).toEqual([]);
    expect(reward(['evolve', 'change-form']).round.reward!.offered).toEqual(['evolve']);
  });

  it('offers three new distinct abilities and a fourth original option', () => {
    let state = reward(['ability-unlimited']);
    state = act(state, { type: 'card', cardId: 'ability-unlimited' });
    const options = state.round.reward!.options;
    expect(options).toHaveLength(4);
    expect(options[0].id).toBe('original');
    expect(new Set(options.map((option) => option.id)).size).toBe(4);
    const original = state.round.candidates[state.round.pickIndex!].facts.abilities;
    expect(options.slice(1).every((option) => !original.includes(option.id))).toBe(true);
    const preserved = act(state, { type: 'option', optionId: 'original' });
    expect(preserved.round.result!.abilityOverride).toBeUndefined();
    state = act(state, { type: 'option', optionId: options[1].id });
    expect(state.round.result!.abilityOverride).toBe(options[1].name);
  });

  it('continues when the guess fails, the deck is empty, no card is compatible, or rewards are rejected', () => {
    expect(reward(VAULT_CARDS, false).phase).toBe('summary');
    expect(reward([]).phase).toBe('summary');
    let state = reward(['move-random']);
    state = act(state, { type: 'reject' });
    expect(state.history[0].reward?.rejected).toBe(true);
    expect(state.players.find((p) => p.id === state.round.detectiveId)!.team).toHaveLength(1);
    state = prepared(['evolve', 'change-form']);
    const ditto = catalog.find((entry) => entry.id === 132)!;
    state.round.candidates[1] = { facts: engine.facts(ditto), pokemon: { id: 132, name: 'Ditto', rawName: 'ditto', sprite: '', artwork: '', types: ['normal'] } };
    for (const index of [0, 1, 2]) state = act(state, { type: 'describe', index });
    state = act(state, { type: 'decide', suspectIndex: 1, pickIndex: 1 });
    for (const index of [0, 1, 2]) state = act(state, { type: 'reveal', index });
    expect(state.phase).toBe('summary');
    expect(state.round.reward?.offered).toEqual([]);
    expect(state.players.find((p) => p.id === state.round.detectiveId)!.team[0].id).toBe(132);
  });

  it('applies replacements immediately and reuses FESTA evolution alternatives', () => {
    for (const [cardId, id] of [['reveal-ditto', 132], ['reveal-zoroark', 571]] as const) {
      const state = act(reward([cardId]), { type: 'card', cardId });
      expect(state.phase).toBe('summary');
      expect(state.round.result?.id).toBe(id);
      expect(state.history[0].reward?.selected).toBe(cardId);
    }
    let state = act(reward(['evolve']), { type: 'card', cardId: 'evolve' });
    expect(state.round.reward!.options.map((option) => option.pokemon?.id)).toContain(2);
    state = act(state, { type: 'option', optionId: '2' });
    expect(state.round.result?.id).toBe(2);
    expect(engine.compatibleCards(state.round.result!, ['evolve'])).toEqual(['evolve']);
  });

  it('offers alternate forms without Gigantamax and preserves the required form item', () => {
    let state = prepared(['change-form']);
    const charizard = catalog.find((entry) => entry.id === 6)!;
    state.round.candidates[1] = { facts: engine.facts(charizard), pokemon: { id: 6, name: 'Charizard', rawName: 'charizard', types: charizard.types, sprite: '', artwork: '' } };
    for (const index of [0, 1, 2]) state = act(state, { type: 'describe', index });
    state = act(state, { type: 'decide', suspectIndex: 1, pickIndex: 1 });
    for (const index of [0, 1, 2]) state = act(state, { type: 'reveal', index });
    state = act(state, { type: 'card', cardId: 'change-form' });
    expect(state.round.reward!.options.every((option) => !option.pokemon!.rawName!.includes('-gmax'))).toBe(true);
    const mega = state.round.reward!.options.find((option) => option.pokemon!.rawName === 'charizard-mega-x')!;
    state = act(state, { type: 'option', optionId: mega.id });
    expect(state.round.result?.heldItem).toEqual({ id: 'charizarditex', name: 'Charizardite X' });
    expect(state.history[0].result).toEqual(state.round.result);
  });

  it('completes both configurable teams, alternates roles and never adds an extra Pokémon', () => {
    let state = create([], 2);
    const initialLiar = state.round.liarId;
    for (let round = 1; round <= 4; round++) {
      expect(state.round.liarId).toBe(round % 2 === 1 ? initialLiar : state.players.find((p) => p.id !== initialLiar)!.id);
      const category = state.round.categories[0];
      state = act(state, { type: 'category', category });
      const facts = state.round.candidates.map((c) => c.facts);
      const truths = facts.map((fact) => category === 'type' ? fact.types[0] : category === 'ability' ? fact.abilities[0]
        : category === 'stage' ? fact.stage : String(category === 'height' ? fact.height : category === 'bst' ? fact.bst : fact.generation));
      const liar = facts[0];
      truths[0] = category === 'type' ? ['water', 'fire', 'grass'].find((type) => !liar.types.includes(type))!
        : category === 'ability' ? engine.abilities.find((a) => !liar.abilities.includes(a.id))!.id
        : category === 'stage' ? liar.stage === 'single' ? 'final' : 'single'
        : String(category === 'height' ? liar.height + 1 : category === 'bst' ? liar.bst + 1 : liar.generation === 1 ? 2 : 1);
      state = act(state, { type: 'prepare', claims: truths, lieIndex: 0 });
      for (const index of [0, 1, 2]) state = act(state, { type: 'describe', index });
      state = act(state, { type: 'decide', suspectIndex: 0, pickIndex: 0 });
      for (const index of [2, 1, 0]) state = act(state, { type: 'reveal', index });
      state = act(state, { type: 'next' });
    }
    expect(state.phase).toBe('finished');
    expect(state.players.map((p) => p.team.length)).toEqual([2, 2]);
    expect(state.history).toHaveLength(4);
    expect(() => act(state, { type: 'next' })).toThrow();
  });

  it('keeps the original FESTA card and rules unchanged', () => {
    const original = FESTA_CARDS.find((card) => card.id === 'move-random')!;
    expect(original.nameKey).toBe('festaMoveRandomName');
    expect(festaModifierRule(original.effect)).toEqual({ kind: 'move', scope: 'all', target: 'random' });
  });
});
