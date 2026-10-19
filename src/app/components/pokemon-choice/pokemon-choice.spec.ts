import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { PokemonChoice } from './pokemon-choice';
import { Pokemon } from '../../models/pokemon.model';

describe('Searchable Pokémon choice', () => {
  const choices: Pokemon[] = [
    { id: 25, name: 'Pikachu', sprite: '', artwork: '', types: [] },
    { id: 10034, name: 'Charizard Mega X', rawName: 'charizard-mega-x', sprite: '', artwork: '', types: [] },
  ];
  function setup(required = false) {
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal: { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } },
      close: { configurable: true, value: function (this: HTMLDialogElement) { this.open = false; } },
    });
    const fixture = TestBed.createComponent(PokemonChoice);
    fixture.componentRef.setInput('choices', choices);
    fixture.componentRef.setInput('requireNickname', required);
    fixture.detectChanges();
    const picked = vi.fn();
    fixture.componentInstance.picked.subscribe(picked);
    return { fixture, component: fixture.componentInstance, picked };
  }
  afterEach(() => {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    vi.restoreAllMocks();
  });

  it('searches by number and tolerates accents, punctuation and spaces', () => {
    const { component } = setup();
    component.query.set('#25');
    expect(component.filtered()).toEqual([choices[0]]);
    component.query.set('chárizard-mega x');
    expect(component.filtered()).toEqual([choices[1]]);
    component.query.set('missing');
    expect(component.filtered()).toEqual([]);
  });

  it('opens the Pokémon before asking for the required nickname and confirms only after naming it', () => {
    const { fixture, component, picked } = setup(true);
    fixture.nativeElement.querySelector('.choice-grid button').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('dialog').open).toBe(true);
    expect(fixture.nativeElement.querySelector('dialog h2').textContent).toBe('Pikachu');
    component.confirm();
    expect(picked).not.toHaveBeenCalled();
    component.nickname.set('   Compa   ');
    component.confirm();
    expect(picked).toHaveBeenCalledWith({ pokemon: choices[0], nickname: 'Compa' });
  });

  it('allows optional nicknames and prevents submission of stale or pending choices', () => {
    const { fixture, component, picked } = setup();
    component.select(choices[0]);
    component.confirm();
    expect(picked).toHaveBeenCalledWith({ pokemon: choices[0], nickname: '' });
    picked.mockClear();
    fixture.componentRef.setInput('busy', true);
    component.confirm();
    component.close();
    expect(fixture.nativeElement.querySelector('dialog').open).toBe(true);
    expect(picked).not.toHaveBeenCalled();
    fixture.componentRef.setInput('busy', false);
    fixture.componentRef.setInput('choices', [choices[1]]);
    component.confirm();
    expect(picked).not.toHaveBeenCalled();
    component.close();
    expect(component.selected()).toBeNull();
    expect(fixture.nativeElement.querySelector('dialog').open).toBe(false);
  });
});
