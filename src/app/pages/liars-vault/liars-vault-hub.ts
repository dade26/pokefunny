import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LanguageService } from '../../services/language.service';
import { vaultEn, vaultEs, VaultMessageKey } from './liars-vault.messages';

@Component({
  selector: 'app-liars-vault-hub',
  imports: [RouterLink],
  templateUrl: './liars-vault-hub.html',
  styleUrl: './liars-vault-hub.css',
})
export class LiarsVaultHub {
  readonly i18n = inject(LanguageService);
  t(key: VaultMessageKey): string {
    return (this.i18n.language() === 'es' ? vaultEs : vaultEn)[key];
  }
}
