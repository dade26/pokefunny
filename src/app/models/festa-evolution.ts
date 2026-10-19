import type { Dex } from '@pkmn/dex';
import { ALL_GENERATIONS, BANNED_POKEMON_ID, DraftState, FestaEffectType } from './pokemon.model';

export function isEvolutionEffect(effect: FestaEffectType): boolean {
  return ['evolve', 'devolve', 'evolve-all', 'devolve-all'].includes(effect);
}

export function evolutionDirection(effect: FestaEffectType): 'up' | 'down' {
  return effect.startsWith('devolve') ? 'down' : 'up';
}

export function evolutionAlternatives<T extends { id: number; name: string; generation: number }>(
  catalog: T[], id: number, effect: FestaEffectType, state: DraftState, dex: typeof Dex,
): T[] {
  const entry = catalog.find((candidate) => candidate.id === id);
  if (!entry) return [];
  const isMega = (name: string) => /-mega(?:-|$)/.test(name);
  const megaBase = (name: string) => name.replace(/-mega(?:-[xyz])?$/, '');
  // PokeAPI and Showdown use different names for several gender and regional forms.
  const aliases: Record<string, string> = {
    'meowstic-female': 'meowstic-f', 'indeedee-female': 'indeedee-f',
    'basculegion-female': 'basculegion-f', 'oinkologne-female': 'oinkologne-f',
    'maushold-family-of-four': 'maushold-four', 'maushold-family-of-three': 'maushold',
    'rockruff-own-tempo': 'rockruff-dusk',
  };
  const speciesForName = (name: string) => dex.species.get(aliases[name] ?? name
    .replace(/-male$/, '').replace(/-standard$/, '').replace(/-breed$/, '').replace(/-cap$/, ''));
  const species = speciesForName(entry.name);
  const down = evolutionDirection(effect) === 'down';
  // A Mega goes back to its base form, never directly to its pre-evolution.
  if (!down && isMega(entry.name)) return [];
  const names = down
    ? isMega(entry.name) ? [megaBase(entry.name)] : species.prevo ? [species.prevo] : []
    : species.evos ?? [];
  const ids = new Set(names.map((name) => speciesForName(name.toLowerCase()).id));
  return catalog.filter((candidate) => candidate.id !== id && candidate.id !== BANNED_POKEMON_ID
    && (ids.has(speciesForName(candidate.name).id)
      || !down && isMega(candidate.name) && speciesForName(megaBase(candidate.name)).id === species.id)
    && (state.filters?.generations ?? ALL_GENERATIONS).includes(candidate.generation)
    && (state.filters?.mega !== false || !/-mega(?:-|$)/.test(candidate.name)));
}
