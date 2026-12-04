import type { Player, Pokemon } from './pokemon.model';

export const VAULT_CATEGORIES = ['type', 'generation', 'bst', 'stage', 'ability', 'height'] as const;
export type VaultCategory = typeof VAULT_CATEGORIES[number];
export const VAULT_CARDS = ['reveal-zoroark', 'reveal-ditto', 'change-form', 'evolve', 'move-random', 'ability-unlimited'] as const;
export type VaultCardId = typeof VAULT_CARDS[number];
export type VaultPhase = 'category' | 'prepare' | 'interrogation' | 'decisions' | 'reveal' | 'reward' | 'summary' | 'finished';
export interface VaultSetup { teamSize: number; enabledCards: VaultCardId[]; }
export interface VaultPlayer extends Player { liesFound: number; interrogations: number; cardsUsed: number; }
export interface VaultFacts {
  types: string[]; generation: number; bst: number; stage: 'single' | 'first' | 'middle' | 'final';
  abilities: string[]; height: number;
}
export interface VaultCandidate { pokemon: Pokemon; facts: VaultFacts; }
export interface VaultOption { id: string; name: string; pokemon?: Pokemon; }
export interface VaultReward {
  offered: VaultCardId[]; selected?: VaultCardId; options: VaultOption[]; resolved: boolean; rejected: boolean;
}
export interface VaultRound {
  number: number; liarId: string; detectiveId: string; candidates: VaultCandidate[];
  categories: VaultCategory[]; category?: VaultCategory; claims?: string[]; lieIndex?: number;
  shownClaims: boolean[]; shownPokemon: boolean[]; suspectIndex?: number; pickIndex?: number;
  correct?: boolean; reward?: VaultReward; result?: Pokemon;
}
export interface VaultState {
  schema: 1; version: number; phase: VaultPhase; setup: VaultSetup; players: VaultPlayer[];
  round: VaultRound; history: VaultRound[];
}
export interface VaultSlotView {
  pokemon?: Pokemon; facts?: VaultFacts; claim?: string; trueClaim?: boolean; revealed: boolean;
}
export interface VaultView extends Omit<VaultState, 'round'> {
  viewerId: string;
  round: Omit<VaultRound, 'candidates' | 'claims' | 'lieIndex'> & { slots: VaultSlotView[]; lieIndex?: number };
}
export type VaultAction =
  | { type: 'category'; category: VaultCategory }
  | { type: 'prepare'; claims: string[]; lieIndex: number }
  | { type: 'describe'; index: number }
  | { type: 'decide'; suspectIndex: number; pickIndex: number }
  | { type: 'reveal'; index: number }
  | { type: 'card'; cardId: VaultCardId }
  | { type: 'option'; optionId: string }
  | { type: 'reject' }
  | { type: 'next' };

export interface VaultRoomView {
  roomCode: string; ownerId: string; youId: string; setup: VaultSetup;
  players: { id: string; name: string; connected: boolean; favoritePokemon?: string }[];
  game?: VaultView;
}

export function vaultActor(state: Pick<VaultState, 'phase'> & { round: Pick<VaultRound, 'liarId' | 'detectiveId'> }): string {
  return ['category', 'prepare', 'interrogation', 'reveal'].includes(state.phase)
    ? state.round.liarId : state.round.detectiveId;
}
