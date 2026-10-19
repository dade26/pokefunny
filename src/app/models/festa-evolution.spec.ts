import { Dex } from '@pkmn/dex';
import { DraftState, FestaEffectType } from './pokemon.model';
import { evolutionAlternatives } from './festa-evolution';

describe('FESTA evolution rules', () => {
  const catalog = [
    [1, 'bulbasaur'], [2, 'ivysaur'], [3, 'venusaur'], [10033, 'venusaur-mega'],
    [4, 'charmander'], [5, 'charmeleon'], [6, 'charizard'], [10034, 'charizard-mega-x'], [10035, 'charizard-mega-y'],
    [52, 'meowth'], [53, 'persian'], [10107, 'meowth-alola'], [10108, 'persian-alola'],
    [10161, 'meowth-galar'], [863, 'perrserker'], [132, 'ditto'], [133, 'eevee'], [134, 'vaporeon'], [135, 'jolteon'],
    [667, 'litleo'], [668, 'pyroar-male'], [10295, 'pyroar-mega'],
    [359, 'absol'], [10057, 'absol-mega'], [10307, 'absol-mega-z'],
    [678, 'meowstic-male'], [10025, 'meowstic-female'], [10314, 'meowstic-male-mega'], [10326, 'meowstic-female-mega'],
    [978, 'tatsugiri-curly'], [10322, 'tatsugiri-curly-mega'],
  ].map(([id, name]) => ({ id: Number(id), name: String(name), generation: Number(id) >= 10100 || id === 863 ? 8 : 1 }));
  const state = { filters: { generations: [1,2,3,4,5,6,7,8,9], mega: true, gigantamax: false } } as DraftState;
  const ids = (id: number, effect: FestaEffectType, draft = state) => evolutionAlternatives(catalog, id, effect, draft, Dex).map((entry) => entry.id);

  it('moves exactly one stage in both directions', () => {
    expect(ids(1, 'evolve')).toEqual([2]);
    expect(ids(2, 'evolve')).toEqual([3]);
    expect(ids(3, 'devolve')).toEqual([2]);
    expect(ids(2, 'devolve')).toEqual([1]);
    expect(ids(1, 'devolve')).toEqual([]);
  });

  it('offers both Charizard Megas and returns a Mega to normal before any pre-evolution', () => {
    expect(ids(6, 'evolve')).toEqual([10034, 10035]);
    expect(ids(10034, 'devolve')).toEqual([6]);
    expect(ids(10034, 'evolve')).toEqual([]);
    expect(ids(10033, 'devolve')).toEqual([3]);
  });

  it('preserves regional evolutionary lines', () => {
    expect(ids(10107, 'evolve')).toEqual([10108]);
    expect(ids(10108, 'devolve')).toEqual([10107]);
    expect(ids(10161, 'evolve')).toEqual([863]);
    expect(ids(863, 'devolve')).toEqual([10161]);
  });

  it('offers branches, excludes single-stage species and respects filters', () => {
    expect(ids(133, 'evolve')).toEqual([134, 135]);
    expect(ids(132, 'evolve')).toEqual([]);
    expect(ids(132, 'devolve')).toEqual([]);
    expect(ids(6, 'evolve', { ...state, filters: { ...state.filters!, mega: false } })).toEqual([]);
    expect(ids(10161, 'evolve', { ...state, filters: { ...state.filters!, generations: [1] } })).toEqual([]);
  });

  it('handles catalog names and newer Megas even when the Dex does not mark them as Mega', () => {
    expect(ids(667, 'evolve')).toEqual([668]);
    expect(ids(668, 'evolve')).toEqual([10295]);
    expect(ids(10295, 'devolve')).toEqual([668]);
    expect(ids(359, 'evolve')).toEqual([10057, 10307]);
    expect(ids(10307, 'devolve')).toEqual([359]);
    expect(ids(10307, 'evolve')).toEqual([]);
    expect(ids(678, 'evolve')).toEqual([10314]);
    expect(ids(10025, 'evolve')).toEqual([10326]);
    expect(ids(10326, 'devolve')).toEqual([10025]);
    expect(ids(978, 'evolve')).toEqual([10322]);
    expect(ids(10322, 'devolve')).toEqual([978]);
  });
});
