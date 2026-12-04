export function multiplayerEndpoint(): string {
  const configured = (globalThis as { ngMultiplayerUrl?: string }).ngMultiplayerUrl;
  if (configured) return configured.replace(/\/$/, '');
  try { return (localStorage.getItem('pokefunny.multiplayer.url') || location.origin).replace(/\/$/, ''); }
  catch { return location.origin; }
}
