import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { LanguageService } from '../../services/language.service';
import { LiarsVaultService } from '../../services/liars-vault.service';
import { FestaCard } from '../../components/festa-card/festa-card';
import { FestaDeckOption, FestaDeckPicker } from '../../components/festa-deck-picker/festa-deck-picker';
import { TeamList } from '../../components/team-list/team-list';
import { getFestaCard } from '../../models/festa-cards';
import { DraftState, FestaCard as CardModel, POKEMON_TYPES, typeIcon, PokemonType } from '../../models/pokemon.model';
import { VAULT_CARDS, VaultAction, VaultCardId, VaultCategory, VaultFacts, VaultSetup, vaultActor } from '../../models/liars-vault.model';
import { vaultCardText, vaultEn, vaultEs, VaultMessageKey } from './liars-vault.messages';

@Component({
  selector: 'app-liars-vault', imports: [FormsModule, RouterLink, FestaCard, FestaDeckPicker, TeamList],
  templateUrl: './liars-vault.html', styleUrl: './liars-vault.css',
})
export class LiarsVault {
  readonly i18n = inject(LanguageService);
  readonly vault = inject(LiarsVaultService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  readonly cards = VAULT_CARDS;
  readonly types = POKEMON_TYPES;
  readonly generations = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  readonly stages = ['single', 'first', 'middle', 'final'];
  readonly typeIcon = typeIcon;
  readonly game = this.vault.view;
  readonly draftClaims = signal(['', '', '']);
  readonly lieChoice = signal(0);
  readonly suspectChoice = signal(-1);
  readonly pickChoice = signal(-1);
  readonly copied = signal(false);
  readonly deleteConfirm = signal(false);
  readonly requestedRoom = signal('');
  readonly loading = signal(true);
  readonly online = signal(false);
  teamSize = 6;
  firstName = '';
  secondName = '';
  joinCode = '';
  enabledCards: VaultCardId[] = [...VAULT_CARDS];
  readonly deckOptions = computed<FestaDeckOption[]>(() => this.cards.map((id) => ({
    card: this.card(id), heading: this.cardName(id), description: this.cardDescription(id),
  })));
  readonly canAct = computed(() => {
    const game = this.game();
    return !!game && game.viewerId === vaultActor(game) && !this.vault.busy()
      && (!!this.vault.local() || this.vault.connected());
  });
  readonly validPreparation = computed(() => this.draftClaims().every((claim, index) =>
    this.vault.preparationTruth(index, claim) === (index !== this.lieChoice())));
  readonly teamState = computed<DraftState | null>(() => {
    const game = this.game();
    return game ? { players: game.players, draftOrder: game.players.map((p) => p.id),
      teamSize: game.setup.teamSize, currentRound: game.round.number - 1, currentTurnIndex: 0,
      finished: game.phase === 'finished' } : null;
  });

  constructor() {
    let formRound = '';
    effect(() => {
      const game = this.game();
      const key = `${game?.round.number}-${game?.round.category}`;
      if (game?.phase === 'prepare' && game.viewerId === game.round.liarId && formRound !== key) {
        formRound = key;
        this.draftClaims.set(game.round.slots.map((slot) => this.defaultClaim(slot.facts!, game.round.category!)));
        this.lieChoice.set(0);
      }
      if (game?.phase !== 'decisions') { this.suspectChoice.set(-1); this.pickChoice.set(-1); }
    });
    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      const code = (params.get('roomCode') ?? '').toUpperCase();
      this.requestedRoom.set(code);
      this.online.set(params.get('modality') === 'online' || !!code);
      if (code && this.vault.room()?.roomCode !== code && this.vault.hasSession(code)) {
        void this.run(() => this.vault.joinRoom(code));
      }
    });
    void this.vault.load().catch(() => this.vault.error.set('connectionError')).finally(() => this.loading.set(false));
    this.destroyRef.onDestroy(() => this.vault.disconnect());
  }

  t(key: string): string {
    const messages = this.i18n.language() === 'es' ? vaultEs : vaultEn;
    return messages[key as VaultMessageKey] ?? messages.connectionError;
  }
  name(id: string): string { return this.game()?.players.find((p) => p.id === id)?.name ?? ''; }
  cardName(id: VaultCardId): string { return this.t(vaultCardText[id][0]); }
  cardDescription(id: VaultCardId): string { return this.t(vaultCardText[id][1]); }
  card(id: VaultCardId): CardModel {
    return id === 'ability-unlimited' ? { ...getFestaCard('ability-random')!, id } : getFestaCard(id)!;
  }
  toggleCard(id: string): void {
    const cardId = this.cards.find((card) => card === id);
    if (!cardId) return;
    this.enabledCards = this.enabledCards.includes(cardId) ? this.enabledCards.filter((card) => card !== cardId) : [...this.enabledCards, cardId];
  }
  setClaim(index: number, value: string): void {
    this.draftClaims.update((claims) => claims.map((claim, i) => i === index ? value : claim));
  }
  translatedAbility(id: string): string {
    const entry = this.vault.abilities().find((ability) => ability.id === id || ability.name === id);
    return entry ? this.i18n.language() === 'es' ? entry.es : entry.name : id;
  }
  optionName(id: string, name: string, card?: VaultCardId): string {
    if (id === 'original') return this.t('keepAbility');
    if (card === 'ability-unlimited') return this.translatedAbility(id);
    const move = card === 'move-random' ? this.vault.moves().find((move) => move.id === id) : undefined;
    return move ? this.i18n.language() === 'es' ? move.es : move.name : name;
  }
  claimText(category: VaultCategory | undefined, value: string): string {
    if (category === 'ability') return this.translatedAbility(value);
    if (category === 'type') return this.i18n.typeName(value);
    if (category === 'stage') return this.t(value);
    return category === 'height' ? `${value} m` : value;
  }
  factsText(facts: VaultFacts, category: VaultCategory | undefined): string {
    if (category === 'type') return facts.types.map((type) => this.i18n.typeName(type)).join(' / ');
    if (category === 'ability') return facts.abilities.map((ability) => this.translatedAbility(ability)).join(' / ');
    if (category === 'generation') return String(facts.generation);
    if (category === 'bst') return String(facts.bst);
    if (category === 'height') return `${facts.height} m`;
    return this.t(facts.stage);
  }
  typeForIcon(value: string): PokemonType { return value as PokemonType; }

  async create(): Promise<void> {
    await this.run(async () => {
      const setup: VaultSetup = { teamSize: Number(this.teamSize), enabledCards: this.enabledCards };
      if (!this.online()) await this.vault.startLocal(setup, [this.firstName, this.secondName]);
      else {
        const code = await this.vault.createRoom(setup, this.firstName);
        await this.router.navigateByUrl(`/liars-vault/room/${code}`);
        this.requestedRoom.set(code);
      }
    });
  }
  async join(): Promise<void> {
    await this.run(async () => {
      const code = (this.requestedRoom() || this.joinCode).trim().toUpperCase();
      if (!/^[A-Z2-9]{6}$/.test(code)) throw new Error('roomMissing');
      await this.vault.joinRoom(code, this.firstName);
      await this.router.navigateByUrl(`/liars-vault/room/${code}`);
      this.requestedRoom.set(code);
    });
  }
  async action(action: VaultAction): Promise<void> { await this.run(() => this.vault.act(action)); }
  async start(): Promise<void> { await this.run(() => this.vault.startRoom()); }
  async resume(): Promise<void> { await this.run(() => this.vault.resumeLocal()); }
  async deleteRoom(): Promise<void> { await this.run(() => this.vault.deleteRoom()); }
  async leave(): Promise<void> {
    this.vault.disconnect();
    this.requestedRoom.set('');
    this.deleteConfirm.set(false);
    await this.router.navigateByUrl('/liars-vault');
  }
  inviteLink(): string { return `${location.origin}/liars-vault/room/${this.vault.room()?.roomCode ?? ''}`; }
  async copyInvite(): Promise<void> {
    try { await navigator.clipboard.writeText(this.inviteLink()); this.copied.set(true); }
    catch { this.copied.set(false); }
  }
  private defaultClaim(facts: VaultFacts, category: VaultCategory): string {
    if (category === 'type') return facts.types[0];
    if (category === 'ability') return this.vault.abilities().find((a) => a.id === facts.abilities[0])?.name ?? facts.abilities[0];
    if (category === 'stage') return facts.stage;
    return String(category === 'height' ? facts.height : category === 'bst' ? facts.bst : facts.generation);
  }
  private async run(task: () => Promise<unknown>): Promise<void> {
    if (this.vault.busy()) return;
    this.vault.busy.set(true);
    this.vault.error.set('');
    try { await task(); }
    catch (error) { this.vault.error.set(error instanceof Error ? error.message : 'connectionError'); }
    finally { this.vault.busy.set(false); }
  }
}
