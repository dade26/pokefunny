import { Injectable, inject } from '@angular/core';
import { Pokemon } from '../models/pokemon.model';
import { PokemonService } from './pokemon.service';
import { fixedFormItem } from '../models/fixed-form-items';
import { toShowdownSpeciesName } from '../models/pokemon-dex';

export class PokepasteError extends Error {
  constructor(readonly key: 'unknownForm' | 'unknownAbility', readonly pokemonName: string) {
    super(`${key}: ${pokemonName}`);
  }
}

@Injectable({ providedIn: 'root' })
export class PokepasteService {
  private readonly pokemonService = inject(PokemonService);

  async createText(team: Pokemon[]): Promise<string> {
    // Load Showdown names only when exporting, including form names and required items.
    const { Dex } = await import('@pkmn/dex');
    const sets = await Promise.all(team.map(async (pokemon) => {
      const detail = await this.pokemonService.getDetail(pokemon.id);
      let species = Dex.species.get(toShowdownSpeciesName(detail.name));
      if (!species.exists && detail.is_default) {
        species = Dex.species.get(detail.species.name);
      }
      if (!species.exists) {
        throw new PokepasteError('unknownForm', pokemon.name);
      }
      const transformationItem = fixedFormItem({ ...pokemon, rawName: detail.name });
      // Required items also belong to permanent forms such as Palkia-Origin.
      // Only battle transformations must start as their pre-transformation form.
      const battleOnly = transformationItem ? species.battleOnly : undefined;
      const startingForm = species.changesFrom || (Array.isArray(battleOnly) ? battleOnly[0] : battleOnly);
      const exportSpecies = battleOnly
        ? Dex.species.get(startingForm || species.baseSpecies)
        : species;
      if (!exportSpecies.exists) throw new PokepasteError('unknownForm', pokemon.name);
      const abilitySlot = [...detail.abilities]
        .sort((a, b) => Number(a.is_hidden) - Number(b.is_hidden) || a.slot - b.slot)[0];
      const formAbility = transformationItem ? exportSpecies.abilities['0'] : undefined;
      const ability = Dex.abilities.get(pokemon.abilityOverride || formAbility || abilitySlot?.ability.name || '');
      if (pokemon.abilityOverride && !ability.exists) throw new PokepasteError('unknownAbility', pokemon.name);
      const fixedGender = exportSpecies.gender === 'M' || exportSpecies.gender === 'F'
        ? exportSpecies.gender
        : /-female(?:-|$)/.test(detail.name) ? 'F' : /-male(?:-|$)/.test(detail.name) ? 'M' : '';
      const gender = fixedGender ? ` (${fixedGender})` : '';
      const assignedItem = typeof pokemon.heldItem === 'string' ? pokemon.heldItem : pokemon.heldItem?.name;
      const heldItem = transformationItem?.name || assignedItem || species.requiredItem;
      const item = heldItem ? ` @ ${heldItem}` : '';
      const nickname = this.cleanSetText(pokemon.nickname);
      const name = nickname ? `${nickname} (${exportSpecies.name})` : exportSpecies.name;
      const shiny = pokemon.shiny ? '\nShiny: Yes' : '';
      const abilityText = ability?.exists ? `\nAbility: ${ability.name}` : '';
      const moves = [...new Set(pokemon.moveStickers ?? [])].slice(-4).map((move) => `\n- ${Dex.moves.get(move).name || this.cleanSetText(move)}`).join('');
      return `${name}${gender}${item}${abilityText}${shiny}${moves}`;
    }));
    return sets.join('\n\n');
  }

  private cleanSetText(value: string | undefined): string {
    return value?.replace(/[\r\n]/g, ' ').trim() ?? '';
  }

}
