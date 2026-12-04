import type { Dex as DexType } from '@pkmn/dex';
import { ALL_GENERATIONS, BANNED_POKEMON_ID, DraftState, Pokemon } from './pokemon.model';
import { FestaCatalog, normalizeFestaName } from './festa-modifiers';
import { evolutionAlternatives } from './festa-evolution';
import { withFixedFormItem } from './fixed-form-items';
import { pokemonArtworkUrl } from './pokemon-images';
import { toShowdownSpeciesName } from './pokemon-dex';
import {
  VAULT_CARDS, VAULT_CATEGORIES, VaultAction, VaultCandidate, VaultCardId, VaultCategory,
  VaultFacts, VaultOption, VaultPlayer, VaultSetup, VaultState, VaultView, vaultActor,
} from './liars-vault.model';

export interface VaultCatalogEntry {
  id: number; speciesId?: number; name: string; generation: number; family: string; types: string[]; images: number; height?: number;
}
export class VaultError extends Error {}

/** Shared rules: the server owns online state; local play uses the same transitions. */
export class VaultEngine {
  readonly catalog: VaultCatalogEntry[];
  readonly abilities: { id: string; name: string; es: string }[];
  private readonly moves: { id: string; name: string; es: string }[];

  constructor(catalog: VaultCatalogEntry[], readonly festa: FestaCatalog, private readonly dex: typeof DexType,
    private readonly random: () => number = Math.random) {
    this.catalog = catalog.filter((entry) => entry.id !== BANNED_POKEMON_ID && !/-gmax(?:-|$)/.test(entry.name));
    this.abilities = festa.abilities.filter((ability) => {
      const value = dex.abilities.get(ability.id);
      return value.exists && value.isNonstandard !== 'CAP';
    });
    this.moves = festa.moves.filter((move) => {
      const value = dex.moves.get(move.id);
      return value.exists && !value.isZ && !value.isMax && value.isNonstandard !== 'CAP';
    });
  }

  normalizeSetup(setup: VaultSetup): VaultSetup {
    if (!Number.isInteger(setup.teamSize) || setup.teamSize < 1 || setup.teamSize > 30) throw new VaultError('invalidSetup');
    return { teamSize: setup.teamSize, enabledCards: VAULT_CARDS.filter((card) => Array.isArray(setup.enabledCards) && setup.enabledCards.includes(card)) };
  }

  create(setup: VaultSetup, participants: { id: string; name: string; favoritePokemon?: string }[]): VaultState {
    if (participants.length !== 2 || new Set(participants.map((p) => p.id)).size !== 2
      || participants.some((p) => !p.name.trim())) throw new VaultError('twoPlayers');
    const players: VaultPlayer[] = participants.map((p) => ({ id: p.id, name: p.name.trim().slice(0, 24), favoritePokemon: p.favoritePokemon,
      team: [], liesFound: 0, interrogations: 0, cardsUsed: 0 }));
    const liarId = players[Math.floor(this.random() * 2)].id;
    return { schema: 1, version: 1, setup: this.normalizeSetup(setup), players, phase: 'category', history: [],
      round: this.newRound(1, liarId, players.find((p) => p.id !== liarId)!.id) };
  }

  act(current: VaultState, playerId: string, version: number, action: VaultAction): VaultState {
    if (current.version !== version) throw new VaultError('stale');
    if (current.phase === 'finished' || vaultActor(current) !== playerId) throw new VaultError('wrongRole');
    const state = structuredClone(current);
    const round = state.round;
    const index = (value: number) => Number.isInteger(value) && value >= 0 && value < 3;
    switch (action.type) {
      case 'category':
        this.phase(state, 'category');
        if (!round.categories.includes(action.category)) throw new VaultError('invalidChoice');
        round.category = action.category;
        state.phase = 'prepare';
        break;
      case 'prepare': {
        this.phase(state, 'prepare');
        if (!Array.isArray(action.claims) || action.claims.length !== 3 || !index(action.lieIndex)) throw new VaultError('oneLie');
        const claims = action.claims.map((claim) => this.normalizeClaim(round.category!, claim));
        if (claims.some((claim, i) => this.isTrue(round.candidates[i].facts, round.category!, claim) !== (i !== action.lieIndex))) {
          throw new VaultError('oneLie');
        }
        round.claims = claims;
        round.lieIndex = action.lieIndex;
        state.phase = 'interrogation';
        break;
      }
      case 'describe':
        this.phase(state, 'interrogation');
        if (!index(action.index) || round.shownClaims[action.index]) throw new VaultError('invalidChoice');
        round.shownClaims[action.index] = true;
        if (round.shownClaims.every(Boolean)) state.phase = 'decisions';
        break;
      case 'decide':
        this.phase(state, 'decisions');
        if (!index(action.suspectIndex) || !index(action.pickIndex)) throw new VaultError('invalidChoice');
        round.suspectIndex = action.suspectIndex;
        round.pickIndex = action.pickIndex;
        round.correct = action.suspectIndex === round.lieIndex;
        state.phase = 'reveal';
        break;
      case 'reveal':
        this.phase(state, 'reveal');
        if (!index(action.index) || round.shownPokemon[action.index]) throw new VaultError('invalidChoice');
        round.shownPokemon[action.index] = true;
        if (round.shownPokemon.every(Boolean)) {
          round.result = structuredClone(round.candidates[round.pickIndex!].pokemon);
          const offered = round.correct ? this.sample(this.compatibleCards(round.result, state.setup.enabledCards), 2) : [];
          round.reward = { offered, options: [], resolved: !offered.length, rejected: false };
          if (offered.length) state.phase = 'reward';
          else this.completeRound(state);
        }
        break;
      case 'reject':
        this.phase(state, 'reward');
        if (round.reward!.selected) throw new VaultError('mandatoryOption');
        round.reward!.rejected = true;
        round.reward!.resolved = true;
        this.completeRound(state);
        break;
      case 'card': {
        this.phase(state, 'reward');
        const reward = round.reward!;
        if (reward.selected || !reward.offered.includes(action.cardId)) throw new VaultError('invalidChoice');
        const options = this.rewardOptions(round.result!, action.cardId);
        if (!options.length || (action.cardId === 'move-random' && options.length !== 3)) throw new VaultError('invalidChoice');
        reward.selected = action.cardId;
        reward.options = options;
        if (action.cardId === 'reveal-zoroark' || action.cardId === 'reveal-ditto') {
          round.result = structuredClone(options[0].pokemon!);
          reward.resolved = true;
          this.completeRound(state);
        }
        break;
      }
      case 'option': {
        this.phase(state, 'reward');
        const reward = round.reward!;
        const option = reward.options.find((item) => item.id === action.optionId);
        if (!reward.selected || !option || reward.resolved) throw new VaultError('invalidChoice');
        if (reward.selected === 'ability-unlimited') {
          if (option.id !== 'original') round.result!.abilityOverride = option.name;
        } else if (reward.selected === 'move-random') {
          round.result!.moveStickers = [...(round.result!.moveStickers ?? []), option.name];
        } else {
          if (!option.pokemon) throw new VaultError('invalidChoice');
          round.result = structuredClone(option.pokemon);
        }
        reward.resolved = true;
        this.completeRound(state);
        break;
      }
      case 'next':
        this.phase(state, 'summary');
        if (state.players.every((player) => player.team.length === state.setup.teamSize)) state.phase = 'finished';
        else {
          state.round = this.newRound(round.number + 1, round.detectiveId, round.liarId);
          state.phase = 'category';
        }
        break;
      default: throw new VaultError('invalidAction');
    }
    state.version++;
    return state;
  }

  view(state: VaultState, viewerId: string): VaultView {
    const round = state.round;
    const privateView = viewerId === round.liarId;
    const lieVisible = round.lieIndex !== undefined && round.shownPokemon[round.lieIndex];
    return structuredClone({ schema: 1, version: state.version, phase: state.phase, setup: state.setup,
      players: state.players, history: state.history, viewerId,
      round: {
        number: round.number, liarId: round.liarId, detectiveId: round.detectiveId,
        categories: privateView ? round.categories : [], category: round.category,
        shownClaims: round.shownClaims, shownPokemon: round.shownPokemon,
        suspectIndex: round.suspectIndex, pickIndex: round.pickIndex,
        correct: lieVisible ? round.correct : undefined,
        lieIndex: privateView || lieVisible ? round.lieIndex : undefined,
        reward: round.reward, result: round.result,
        slots: round.candidates.map((candidate, i) => ({
          ...(privateView || round.shownPokemon[i] ? candidate : {}),
          claim: privateView || round.shownClaims[i] ? round.claims?.[i] : undefined,
          trueClaim: privateView || round.shownPokemon[i] ? (round.lieIndex === undefined ? undefined : round.lieIndex !== i) : undefined,
          revealed: round.shownPokemon[i],
        })),
      },
    });
  }

  facts(entry: VaultCatalogEntry): VaultFacts {
    const species = this.dex.species.get(toShowdownSpeciesName(entry.name));
    if (!species.exists || !entry.height || entry.height <= 0) throw new VaultError('unknownPokemon');
    const base = species.battleOnly || /-mega(?:-|$)/.test(entry.name) ? this.dex.species.get(species.baseSpecies) : species;
    const prevo = !!base.prevo;
    const evos = !!base.evos?.length;
    return { types: [...entry.types], generation: entry.generation,
      bst: Object.values(species.baseStats).reduce((a, b) => a + b, 0),
      height: entry.height ?? 0, abilities: [...new Set(Object.values(species.abilities))].map(normalizeFestaName),
      stage: prevo ? evos ? 'middle' : 'final' : evos ? 'first' : 'single' };
  }

  normalizeClaim(category: VaultCategory, raw: string): string {
    if (typeof raw !== 'string' || raw.length > 100) throw new VaultError('invalidClaim');
    const value = raw.trim().toLowerCase();
    if (category === 'height' || category === 'bst' || category === 'generation') {
      if (!/^\d+(?:[.,]\d{1,3})?$/.test(value)) throw new VaultError('invalidClaim');
      const number = Number(value.replace(',', '.'));
      if (!Number.isFinite(number) || number <= 0 || (category === 'height' ? number > 1000
        : !Number.isInteger(number) || number > (category === 'generation' ? 9 : 2000))) throw new VaultError('invalidClaim');
      return String(number);
    }
    if (category === 'type' && !this.dex.types.get(value).exists) throw new VaultError('invalidClaim');
    if (category === 'stage' && !['single', 'first', 'middle', 'final'].includes(value)) throw new VaultError('invalidClaim');
    if (category === 'ability' && !this.abilities.some((ability) => ability.id === normalizeFestaName(value))) throw new VaultError('invalidClaim');
    return category === 'ability' ? normalizeFestaName(value) : value;
  }

  isTrue(facts: VaultFacts, category: VaultCategory, claim: string): boolean {
    if (category === 'type') return facts.types.includes(claim);
    if (category === 'ability') return facts.abilities.includes(claim);
    if (category === 'height') return Math.round(Number(claim) * 1000) === Math.round(facts.height * 1000);
    if (category === 'bst') return Number(claim) === facts.bst;
    if (category === 'generation') return Number(claim) === facts.generation;
    return claim === facts.stage;
  }

  compatibleCards(pokemon: Pokemon, enabled: VaultCardId[]): VaultCardId[] {
    return VAULT_CARDS.filter((card) => enabled.includes(card) && (card === 'move-random' ? this.trainingPool(pokemon).length >= 3
      : card === 'ability-unlimited' ? this.abilityPool(pokemon).length >= 3
      : card === 'change-form' ? this.forms(pokemon).length > 0
      : card === 'evolve' ? this.evolutions(pokemon).length > 0
      : pokemon.id !== (card === 'reveal-ditto' ? 132 : 571) && this.catalog.some((entry) => entry.id === (card === 'reveal-ditto' ? 132 : 571))));
  }

  private newRound(number: number, liarId: string, detectiveId: string): VaultState['round'] {
    return { number, liarId, detectiveId, categories: this.sample([...VAULT_CATEGORIES], 2),
      candidates: Array.from({ length: 3 }, () => {
        const entry = this.catalog[Math.floor(this.random() * this.catalog.length)];
        return { pokemon: this.pokemon(entry), facts: this.facts(entry) };
      }), shownClaims: [false, false, false], shownPokemon: [false, false, false] };
  }

  private pokemon(entry: VaultCatalogEntry, previous?: Pokemon): Pokemon {
    const artworkId = entry.images & 5 ? entry.id : entry.speciesId ?? entry.id;
    return withFixedFormItem({ id: entry.id, rawName: entry.name, name: this.dex.species.get(toShowdownSpeciesName(entry.name)).name,
      types: entry.types, generation: entry.generation, baseStatsTotal: this.facts(entry).bst,
      sprite: pokemonArtworkUrl(artworkId), artwork: pokemonArtworkUrl(artworkId),
      ...(previous?.nickname ? { nickname: previous.nickname } : {}),
      ...(previous?.moveStickers ? { moveStickers: [...previous.moveStickers] } : {}),
      ...(previous?.abilityOverride ? { abilityOverride: previous.abilityOverride } : {}),
    });
  }

  private forms(pokemon: Pokemon): VaultCatalogEntry[] {
    const original = this.catalog.find((entry) => entry.id === pokemon.id);
    return this.catalog.filter((entry) => entry.id !== pokemon.id && original
      && (entry.speciesId ?? this.dex.species.get(toShowdownSpeciesName(entry.name)).num)
      === (original.speciesId ?? this.dex.species.get(toShowdownSpeciesName(original.name)).num));
  }

  private evolutions(pokemon: Pokemon): VaultCatalogEntry[] {
    const state: DraftState = { players: [], draftOrder: [], teamSize: 1, currentRound: 0, currentTurnIndex: 0, finished: false,
      filters: { generations: ALL_GENERATIONS, mega: true, gigantamax: false } };
    return evolutionAlternatives(this.catalog, pokemon.id, 'evolve', state, this.dex);
  }

  private trainingPool(pokemon: Pokemon) {
    // FESTA training grants an extra move, including moves outside the natural learnset.
    // Z/Max moves cannot be assigned as regular moves; an existing sticker is not a new training.
    const existing = new Set((pokemon.moveStickers ?? []).map(normalizeFestaName));
    const rawName = pokemon.rawName ?? this.catalog.find((entry) => entry.id === pokemon.id)?.name ?? pokemon.name;
    const speciesId = this.dex.species.get(toShowdownSpeciesName(rawName)).id;
    const speciesOnly: Record<string, string[]> = {
      aurawheel: ['morpeko', 'morpekohangry'], darkvoid: ['darkrai'], hyperspacefury: ['hoopaunbound'],
    };
    const requiredType: Record<string, string> = { burnup: 'fire', doubleshock: 'electric' };
    return this.moves.filter((move) => !existing.has(move.id) && move.id !== 'struggle'
      && (!speciesOnly[move.id] || speciesOnly[move.id].includes(speciesId))
      && (!requiredType[move.id] || pokemon.types.some((type) => type.toLowerCase() === requiredType[move.id])));
  }

  private abilityPool(pokemon: Pokemon) {
    const entry = this.catalog.find((entry) => entry.id === pokemon.id)!;
    const original = this.facts(entry).abilities;
    return this.abilities.filter((ability) => !original.includes(ability.id) && ability.name !== pokemon.abilityOverride);
  }

  private rewardOptions(pokemon: Pokemon, card: VaultCardId): VaultOption[] {
    if (card === 'move-random') return this.sample(this.trainingPool(pokemon), 3).map(({ id, name }) => ({ id, name }));
    if (card === 'ability-unlimited') return [{ id: 'original', name: 'original' }, ...this.sample(this.abilityPool(pokemon), 3).map(({ id, name }) => ({ id, name }))];
    const entries = card === 'change-form' ? this.forms(pokemon) : card === 'evolve' ? this.evolutions(pokemon)
      : this.catalog.filter((entry) => entry.id === (card === 'reveal-ditto' ? 132 : 571));
    return entries.map((entry) => ({ id: String(entry.id), name: this.dex.species.get(toShowdownSpeciesName(entry.name)).name,
      pokemon: this.pokemon(entry, pokemon) }));
  }

  private completeRound(state: VaultState): void {
    const round = state.round;
    const detective = state.players.find((player) => player.id === round.detectiveId)!;
    if (!round.result || detective.team.length >= state.setup.teamSize) throw new VaultError('invalidAction');
    detective.team.push(structuredClone(round.result));
    detective.interrogations++;
    if (round.correct) detective.liesFound++;
    if (round.reward?.selected) detective.cardsUsed++;
    state.history.push(structuredClone(round));
    state.phase = 'summary';
  }

  private phase(state: VaultState, phase: VaultState['phase']): void {
    if (state.phase !== phase) throw new VaultError('invalidAction');
  }

  private sample<T>(items: readonly T[], count: number): T[] {
    const shuffled = [...items];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled.slice(0, count);
  }
}
