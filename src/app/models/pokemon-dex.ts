/** PokeAPI and Showdown spell several forms differently. */
export function toShowdownSpeciesName(name: string): string {
  const aliases: Record<string, string> = {
    'maushold-family-of-three': 'Maushold', 'maushold-family-of-four': 'Maushold-Four',
    'raticate-totem-alola': 'Raticate-Alola-Totem', 'marowak-totem': 'Marowak-Alola-Totem',
    'mimikyu-totem-disguised': 'Mimikyu-Totem', 'mimikyu-totem-busted': 'Mimikyu-Busted-Totem',
    'rockruff-own-tempo': 'Rockruff-Dusk', 'zygarde-10-power-construct': 'Zygarde-10%',
    'zygarde-50-power-construct': 'Zygarde', 'darmanitan-galar-standard': 'Darmanitan-Galar',
    'squawkabilly-green-plumage': 'Squawkabilly',
  };
  if (aliases[name]) return aliases[name];
  if (/^minior-(red|orange|yellow|green|blue|indigo|violet)-meteor$/.test(name)) return 'Minior-Meteor';
  if (/^koraidon-(limited|sprinting|swimming|gliding)-build$/.test(name)) return 'Koraidon';
  if (/^miraidon-(low-power|drive|aquatic|glide)-mode$/.test(name)) return 'Miraidon';
  if (/^(frillish|jellicent|pyroar)-(male|female)$/.test(name)) return name.replace(/-(male|female)$/, '');
  if (/^(meowstic|indeedee|basculegion|oinkologne)-(male|female)(-mega)?$/.test(name)) {
    return name.replace(/-female/, '-f').replace(/-male/, name.endsWith('-mega') ? '-m' : '');
  }
  return name.replace(/-breed$/, '').replace(/^(pikachu-.+)-cap$/, '$1').replace(/-plumage$/, '');
}
