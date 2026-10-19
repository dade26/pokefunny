import { Component, ElementRef, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Pokemon } from '../../models/pokemon.model';
import { LanguageService } from '../../services/language.service';

export function matchesPokemonSearch(pokemon: Pokemon, query: string): boolean {
  const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const search = normalize(query);
  return !search || [pokemon.name, pokemon.rawName ?? '', pokemon.nickname ?? '', String(pokemon.id)]
    .some((value) => normalize(value).includes(search));
}

@Component({
  selector: 'app-pokemon-choice',
  imports: [FormsModule],
  templateUrl: './pokemon-choice.html',
  styleUrl: './pokemon-choice.css',
})
export class PokemonChoice {
  readonly i18n = inject(LanguageService);
  readonly choices = input.required<Pokemon[]>();
  readonly requireNickname = input(false);
  readonly busy = input(false);
  readonly picked = output<{ pokemon: Pokemon; nickname: string }>();
  readonly query = signal('');
  readonly selected = signal<Pokemon | null>(null);
  readonly nickname = signal('');
  readonly filtered = computed(() => this.choices().filter((pokemon) => matchesPokemonSearch(pokemon, this.query())));
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  select(pokemon: Pokemon): void {
    this.selected.set(pokemon);
    this.nickname.set(pokemon.nickname ?? '');
    this.dialog().nativeElement.showModal();
  }

  close(): void {
    if (this.busy()) return;
    this.dialog().nativeElement.close();
    this.selected.set(null);
  }

  onDialogClick(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) this.close();
  }

  confirm(): void {
    const pokemon = this.selected();
    if (!pokemon || this.busy() || !this.choices().some((choice) => choice.id === pokemon.id)
      || this.requireNickname() && !this.nickname().trim()) return;
    this.picked.emit({ pokemon, nickname: this.nickname().trim() });
  }
}
