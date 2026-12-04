import type { Server, Socket } from 'socket.io';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { VaultEngine, VaultError } from '../src/app/models/liars-vault.engine';
import type { VaultAction, VaultRoomView, VaultSetup } from '../src/app/models/liars-vault.model';
import { ALL_GENERATIONS } from '../src/app/models/pokemon.model';
import { favoritePokemonImage } from '../src/app/models/favorite-pokemon';
import type { GameRoom, RoomPlayer, RoomRepository } from './room-repository';

export function attachVaultServer(io: Server, rooms: RoomRepository): void {
  const namespace = io.of('/vault');
  let loading: Promise<VaultEngine> | undefined;
  const engine = () => loading ??= Promise.all([
    readFile(join(process.cwd(), 'public/data/pokemon-catalog.v1.json'), 'utf8'),
    readFile(join(process.cwd(), 'public/data/festa-catalog.v1.json'), 'utf8'),
    import('@pkmn/dex'),
  ]).then(([catalog, festa, { Dex }]) => new VaultEngine(JSON.parse(catalog), JSON.parse(festa), Dex))
    .catch((error) => { loading = undefined; throw error; });

  function view(room: GameRoom, player: RoomPlayer, rules: VaultEngine): VaultRoomView {
    return { roomCode: room.roomCode, ownerId: room.players[0].id, youId: player.id, setup: room.vaultSetup!,
      players: room.players.map(({ id, name, connected, favoritePokemon }) => ({ id, name, connected, favoritePokemon })),
      game: room.vault ? rules.view(room.vault, player.id) : undefined };
  }
  async function publish(room: GameRoom, rules: VaultEngine): Promise<void> {
    if (await rooms.get(room.roomCode) !== room) return;
    for (const player of room.players) if (player.socketId) namespace.to(player.socketId).emit('state', view(room, player, rules));
  }
  async function roomFor(code: unknown): Promise<GameRoom> {
    if (typeof code !== 'string') throw new VaultError('roomMissing');
    const room = await rooms.get(code.toUpperCase());
    if (!room || room.game !== 'liars-vault') throw new VaultError('roomMissing');
    return room;
  }
  function playerFor(room: GameRoom, socket: Socket): RoomPlayer {
    const player = room.players.find((p) => p.id === socket.data['playerId'] && p.socketId === socket.id);
    if (!player) throw new VaultError('invalidSession');
    return player;
  }
  function assertFree(socket: Socket): void {
    if (socket.data['roomCode']) throw new VaultError('alreadyInRoom');
  }
  function bind(room: GameRoom, player: RoomPlayer, socket: Socket): void {
    const previous = player.socketId && namespace.sockets.get(player.socketId);
    if (previous && previous.id !== socket.id) previous.disconnect(true);
    player.socketId = socket.id;
    player.connected = true;
    room.lastEmptyAt = undefined;
    room.hostConnected = room.players[0].connected;
    room.hostSocketId = room.players[0].socketId;
    socket.data['roomCode'] = room.roomCode;
    socket.data['playerId'] = player.id;
  }
  namespace.on('connection', (socket) => {
    const handle = (event: string, command: (payload: any, rules: VaultEngine) => Promise<object>) => {
      socket.on(event, async (payload, callback) => {
        try { const result = await command(payload ?? {}, await engine()); callback?.({ ok: true, ...(result ?? {}) }); }
        catch (error) { callback?.({ ok: false, error: error instanceof VaultError ? error.message : 'connectionError' }); }
      });
    };
    handle('create', async (payload, rules) => {
      assertFree(socket);
      const setup = rules.normalizeSetup(payload.setup ?? {});
      const name = typeof payload.name === 'string' ? payload.name.trim().slice(0, 24) : '';
      if (!name) throw new VaultError('invalidSetup');
      let code: string;
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      do { code = Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join(''); }
      while (await rooms.get(code));
      const player: RoomPlayer = { id: crypto.randomUUID(), token: crypto.randomUUID(), name, connected: true,
        favoritePokemon: favoritePokemonImage(payload.favoritePokemon) ? payload.favoritePokemon : undefined };
      const room: GameRoom = { roomCode: code, game: 'liars-vault', vaultSetup: setup,
        hostToken: crypto.randomUUID(), hostConnected: true, phase: 'lobby',
        setup: { mode: 'normal', teamSize: setup.teamSize, filters: { generations: ALL_GENERATIONS, mega: true, gigantamax: false } },
        players: [player], stateVersion: 1, processedActions: [], createdAt: Date.now(), updatedAt: Date.now() };
      bind(room, player, socket);
      await rooms.create(room);
      return { token: player.token, state: view(room, player, rules) };
    });
    handle('join', async (payload, rules) => {
      const room = await roomFor(payload.roomCode);
      if (socket.data['roomCode'] && socket.data['roomCode'] !== room.roomCode) throw new VaultError('alreadyInRoom');
      let player: RoomPlayer | undefined;
      if (payload.token) {
        player = room.players.find((p) => p.token === payload.token);
        if (!player) throw new VaultError('invalidSession');
      } else {
        if (socket.data['roomCode']) throw new VaultError('alreadyInRoom');
        if (room.phase !== 'lobby' || room.players.length !== 1) throw new VaultError('roomFull');
        const name = typeof payload.name === 'string' ? payload.name.trim().slice(0, 24) : '';
        if (!name) throw new VaultError('invalidSetup');
        player = { id: crypto.randomUUID(), token: crypto.randomUUID(), name, connected: true,
          favoritePokemon: favoritePokemonImage(payload.favoritePokemon) ? payload.favoritePokemon : undefined };
        room.players.push(player);
      }
      bind(room, player, socket);
      await rooms.save(room);
      await publish(room, rules);
      return { token: player.token, state: view(room, player, rules) };
    });
    handle('start', async (_payload, rules) => {
      const room = await roomFor(socket.data['roomCode']);
      const player = playerFor(room, socket);
      if (room.players[0].id !== player.id || room.vault) throw new VaultError('invalidAction');
      if (room.players.length !== 2 || room.players.some((p) => !p.connected)) throw new VaultError('twoPlayers');
      room.vault = rules.create(room.vaultSetup!, room.players);
      room.phase = 'playing';
      await rooms.save(room);
      await publish(room, rules);
      return { state: view(room, player, rules) };
    });
    handle('act', async (payload, rules) => {
      const room = await roomFor(socket.data['roomCode']);
      const player = playerFor(room, socket);
      if (!room.vault || !payload.action || typeof payload.action !== 'object') throw new VaultError('invalidAction');
      // The transition is synchronous and checks the version before any mutation.
      room.vault = rules.act(room.vault, player.id, payload.version, payload.action as VaultAction);
      room.stateVersion = room.vault.version;
      if (room.vault.phase === 'finished') room.phase = 'finished';
      await rooms.save(room);
      await publish(room, rules);
      return { state: view(room, player, rules) };
    });
    handle('delete', async (_payload, _rules) => {
      const room = await roomFor(socket.data['roomCode']);
      const player = playerFor(room, socket);
      if (room.players[0].id !== player.id) throw new VaultError('wrongRole');
      await rooms.delete(room.roomCode);
      for (const participant of room.players) if (participant.socketId) {
        const member = namespace.sockets.get(participant.socketId);
        member?.emit('deleted');
        if (member) { delete member.data['roomCode']; delete member.data['playerId']; }
      }
      return {};
    });
    socket.on('disconnect', () => {
      void (async () => {
        const code = socket.data['roomCode'];
        if (!code) return;
        const room = await rooms.get(code);
        if (!room || room.game !== 'liars-vault') return;
        const player = room.players.find((p) => p.socketId === socket.id);
        if (!player) return;
        player.connected = false;
        player.socketId = undefined;
        room.hostConnected = room.players[0].connected;
        room.hostSocketId = room.players[0].socketId;
        if (room.players.every((p) => !p.connected)) room.lastEmptyAt = Date.now();
        await rooms.save(room);
        await publish(room, await engine());
      })().catch(() => undefined);
    });
  });
}
