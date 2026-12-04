import { Component, input, output } from '@angular/core';
import { FestaCard } from '../festa-card/festa-card';
import type { FestaCard as CardModel } from '../../models/pokemon.model';

export interface FestaDeckOption {
  card: CardModel;
  heading?: string;
  description?: string;
}

@Component({
  selector: 'app-festa-deck-picker',
  imports: [FestaCard],
  templateUrl: './festa-deck-picker.html',
  styleUrl: './festa-deck-picker.css',
})
export class FestaDeckPicker {
  readonly options = input.required<readonly FestaDeckOption[]>();
  readonly enabledIds = input.required<readonly string[]>();
  readonly label = input.required<string>();
  readonly hint = input('');
  readonly toggled = output<string>();
}
