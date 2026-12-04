import { Injectable, computed, inject, signal } from '@angular/core';
import { io, Socket } from 'socket.io-client';
import { PokemonService } from './pokemon.service';
import { FavoritePokemonService } from './favorite-pokemon.service';
import { VaultEngine } from '../models/liars-vault.engine';
import { VaultAction, VaultRoomView, VaultSetup, VaultState, vaultActor } from '../models/liars-vault.model';
import { multiplayerEndpoint } from './multiplayer/multiplayer-endpoint';

const localKey = 'pokefunny.vault.local.v1';
interface VaultAck { ok: boolean; error?: string; token?: string; state?: VaultRoomView; }

@Injectable({ providedIn: 'root' })
export class LiarsVaultService {
  private readonly pokemon = inject(PokemonService);
  private readonly favorites = inject(FavoritePokemonService);
  private rules?: VaultEngine;
  private loading?: Promise<VaultEngine>;
  private socket?: Socket;
  private session?: { roomCode: string; token: string };
  readonly local = signal<VaultState | null>(null);
  readonly room = signal<VaultRoomView | null>(null);
  readonly readyFor = signal('');
  readonly connected = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly deleted = signal(false);
  readonly hasLocalSave = signal(this.read(localKey) !== null);
  readonly view = computed(() => {
    const local = this.local();
    return local && this.rules ? this.rules.view(local, this.readyFor()) : this.room()?.game ?? null;
  });
  readonly handoff = computed(() => {
    const state = this.local();
    return state && state.phase !== 'finished' && this.readyFor() !== vaultActor(state)
      ? state.players.find((player) => player.id === vaultActor(state)) : undefined;
  });
  readonly abilities = signal<{ id: string; name: string; es: string }[]>([]);
  readonly moves = signal<{ id: string; name: string; es: string }[]>([]);

  async load(): Promise<VaultEngine> {
    return this.loading ??= Promise.all([this.pokemon.getPokemonCatalog(), this.pokemon.getFestaCatalog(), import('@pkmn/dex')])
      .then(([catalog, festa, { Dex }]) => {
        this.rules = new VaultEngine(catalog, festa, Dex);
        this.abilities.set(this.rules.abilities);
        this.moves.set(festa.moves);
        return this.rules;
      }).catch((error) => { this.loading = undefined; throw error; });
  }

  async startLocal(setup: VaultSetup, names: string[]): Promise<void> {
    const rules = await this.load();
    const state = rules.create(setup, names.map((name, i) => ({ id: `local-${i}`, name,
      favoritePokemon: i === 0 ? this.favorites.favorite()?.key : undefined })));
    this.disconnect();
    this.readyFor.set('');
    this.local.set(state);
    this.saveLocal(state);
  }

  async resumeLocal(): Promise<void> {
    const rules = await this.load();
    try {
      const state = JSON.parse(this.read(localKey) ?? 'null') as VaultState | null;
      if (!state || state.schema !== 1 || state.players.length !== 2 || !state.round?.candidates?.length
        || !Array.isArray(state.history) || !Number.isInteger(state.version)) throw new Error();
      rules.normalizeSetup(state.setup);
      this.disconnect();
      this.readyFor.set('');
      this.local.set(state);
    } catch { this.error.set('invalidSave'); }
  }

  unlockLocal(): void {
    const state = this.local();
    if (state) this.readyFor.set(vaultActor(state));
  }

  preparationTruth(index: number, claim: string): boolean | undefined {
    const round = this.view()?.round;
    const facts = round?.slots[index]?.facts;
    if (!facts || !round?.category || !this.rules) return undefined;
    try { return this.rules.isTrue(facts, round.category, this.rules.normalizeClaim(round.category, claim)); }
    catch { return undefined; }
  }

  async act(action: VaultAction): Promise<void> {
    const state = this.local();
    if (state) {
      const next = this.rules!.act(state, this.readyFor(), state.version, action);
      if (vaultActor(next) !== this.readyFor()) this.readyFor.set('');
      this.local.set(next);
      this.saveLocal(next);
    } else {
      const response = await this.request('act', { action, version: this.room()?.game?.version });
      if (response.state) this.accept(response.state);
    }
  }

  async createRoom(setup: VaultSetup, name: string): Promise<string> {
    this.disconnect();
    const response = await this.request('create', { setup, name, favoritePokemon: this.favorites.favorite()?.key });
    this.remember(response);
    return response.state!.roomCode;
  }

  async joinRoom(roomCode: string, name = ''): Promise<void> {
    const token = this.read(this.tokenKey(roomCode));
    const response = await this.request('join', { roomCode, token: token ?? undefined, name,
      favoritePokemon: this.favorites.favorite()?.key });
    this.remember(response);
  }

  hasSession(code: string): boolean { return !!this.read(this.tokenKey(code)); }

  async startRoom(): Promise<void> {
    const response = await this.request('start', {});
    if (response.state) this.accept(response.state);
  }

  async deleteRoom(): Promise<void> { await this.request('delete', {}); }

  disconnect(): void {
    this.socket?.removeAllListeners();
    this.socket?.disconnect();
    this.socket = undefined;
    this.session = undefined;
    this.connected.set(false);
    this.room.set(null);
    this.local.set(null);
    this.readyFor.set('');
    this.deleted.set(false);
    this.error.set('');
  }

  private connect(): Socket {
    if (this.socket) return this.socket;
    const socket = this.socket = io(`${multiplayerEndpoint()}/vault`, { transports: ['websocket', 'polling'] });
    socket.on('connect', () => {
      this.connected.set(true);
      const session = this.session;
      if (session) void this.request('join', session).then((response) => {
        if (response.state) this.accept(response.state);
        this.error.set('');
      }).catch((error) => this.error.set(error.message));
    });
    socket.on('disconnect', () => this.connected.set(false));
    socket.on('state', (state: VaultRoomView) => this.accept(state));
    socket.on('deleted', () => {
      if (this.session) {
        try { localStorage.removeItem(this.tokenKey(this.session.roomCode)); } catch { /* Session only. */ }
      }
      this.session = undefined;
      this.room.set(null);
      this.deleted.set(true);
    });
    return socket;
  }

  private request(event: string, payload: unknown): Promise<VaultAck> {
    const socket = this.connect();
    return new Promise((resolve, reject) => {
      socket.timeout(15000).emit(event, payload, (error: Error | null, response: VaultAck) => {
        if (this.socket !== socket) reject(new Error('invalidSession'));
        else if (error || !response?.ok) reject(new Error(error ? 'connectionError' : response?.error ?? 'connectionError'));
        else resolve(response);
      });
    });
  }

  private accept(state: VaultRoomView): void {
    const previous = this.room();
    if (previous?.roomCode === state.roomCode && (previous.game?.version ?? 0) > (state.game?.version ?? 0)) return;
    this.local.set(null);
    this.room.set(state);
  }

  private remember(response: VaultAck): void {
    if (!response.state || !response.token) throw new Error('invalidSession');
    this.session = { roomCode: response.state.roomCode, token: response.token };
    try { localStorage.setItem(this.tokenKey(response.state.roomCode), response.token); } catch { /* Connection remains playable. */ }
    this.accept(response.state);
  }

  private tokenKey(code: string): string { return `pokefunny.vault.room.${code.toUpperCase()}`; }
  private read(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
  private saveLocal(state: VaultState): void {
    try { localStorage.setItem(localKey, JSON.stringify(state)); this.hasLocalSave.set(true); } catch { /* Keep the active game. */ }
  }
}
