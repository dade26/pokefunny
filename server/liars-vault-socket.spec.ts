import { spawn, ChildProcess } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io, Socket } from 'socket.io-client';
import type { VaultAction, VaultRoomView } from '../src/app/models/liars-vault.model';

describe('Liar’s Vault over real sockets', () => {
  let server: ChildProcess;
  let url: string;
  const sockets: Socket[] = [];
  beforeAll(async () => {
    server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
      env: { ...process.env, MULTIPLAYER_PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    url = await new Promise<string>((resolve, reject) => {
      let output = '';
      const timeout = setTimeout(() => reject(new Error(output)), 15000);
      server.stdout!.on('data', (data) => {
        output += data.toString();
        const address = output.match(/listening on (http:\/\/localhost:\d+)/);
        if (address) { clearTimeout(timeout); resolve(address[1]); }
      });
      server.stderr!.on('data', (data) => output += data.toString());
      server.on('error', (error) => { clearTimeout(timeout); reject(error); });
    });
  }, 20000);
  afterAll(() => { sockets.forEach((socket) => socket.disconnect()); server?.kill(); });
  async function connect(namespace = '/vault'): Promise<Socket> {
    const socket = io(url + namespace, { transports: ['websocket'], forceNew: true });
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => { socket.once('connect', () => resolve()); socket.once('connect_error', reject); });
    return socket;
  }
  function command(socket: Socket, event: string, payload: unknown = {}): Promise<any> {
    return new Promise((resolve, reject) => socket.timeout(5000).emit(event, payload,
      (error: Error | null, response: unknown) => error ? reject(error) : resolve(response)));
  }

  it('protects secrets, enforces two players, preserves accepted training on reconnect and completes a game', async () => {
    const first = await connect();
    const second = await connect();
    const outsider = await connect();
    const rootClient = await connect('');
    const created = await command(first, 'create', { name: 'First', setup: { teamSize: 1, enabledCards: ['move-random'] } });
    expect(created.ok).toBe(true);
    expect((await command(first, 'start')).error).toBe('twoPlayers');
    const joined = await command(second, 'join', { roomCode: created.state.roomCode, name: 'Second' });
    expect(joined.ok).toBe(true);
    expect((await command(outsider, 'join', { roomCode: created.state.roomCode, name: 'Third' })).error).toBe('roomFull');
    expect((await command(rootClient, 'joinRoom', { roomCode: created.state.roomCode, name: 'Root spy' })).ok).toBe(false);
    const clients = new Map<string, { socket: Socket; token: string }>([
      [created.state.youId, { socket: first, token: created.token }], [joined.state.youId, { socket: second, token: joined.token }],
    ]);
    const views = new Map<string, VaultRoomView>();
    for (const [id, client] of clients) client.socket.on('state', (state) => views.set(id, state));
    const started = await command(first, 'start');
    let state: VaultRoomView = started.state;
    expect(state.game).toBeTruthy();
    expect(state.game!.players.every((player) => !('token' in player) && !('socketId' in player))).toBe(true);

    async function act(id: string, action: VaultAction): Promise<VaultRoomView> {
      const response = await command(clients.get(id)!.socket, 'act', { action, version: state.game!.version });
      expect(response.ok, JSON.stringify(response)).toBe(true);
      state = response.state;
      return state;
    }
    for (let roundNumber = 1; roundNumber <= 2; roundNumber++) {
      const liar = state.game!.round.liarId;
      const detective = state.game!.round.detectiveId;
      const restored = await command(clients.get(liar)!.socket, 'join', { roomCode: state.roomCode, token: clients.get(liar)!.token });
      state = restored.state;
      const secret = state.game!.round.slots;
      const publicView = views.get(detective)!.game!;
      expect(publicView.round.slots.every((slot) => !slot.pokemon && !slot.facts)).toBe(true);
      expect(publicView.round.lieIndex).toBeUndefined();
      expect(publicView.history).toHaveLength(roundNumber - 1);
      const category = state.game!.round.categories[0];
      await act(liar, { type: 'category', category });
      const claims = secret.map((slot) => {
        const fact = slot.facts!;
        return category === 'type' ? fact.types[0] : category === 'ability' ? fact.abilities[0]
          : category === 'stage' ? fact.stage : String(category === 'bst' ? fact.bst : category === 'height' ? fact.height : fact.generation);
      });
      const facts = secret[0].facts!;
      claims[0] = category === 'type' ? ['grass', 'water', 'fire'].find((type) => !facts.types.includes(type))!
        : category === 'ability' ? facts.abilities.includes('pressure') ? 'levitate' : 'pressure'
        : category === 'stage' ? facts.stage === 'single' ? 'final' : 'single'
        : String(category === 'bst' ? facts.bst + 1 : category === 'height' ? facts.height + 1 : facts.generation === 1 ? 2 : 1);
      await act(liar, { type: 'prepare', claims, lieIndex: 0 });
      expect((await command(clients.get(detective)!.socket, 'act', { version: state.game!.version, action: { type: 'describe', index: 0 } })).error).toBe('wrongRole');
      for (const index of [2, 1, 0]) await act(liar, { type: 'describe', index });
      await act(detective, { type: 'decide', suspectIndex: 0, pickIndex: 0 });
      for (const index of [2, 1, 0]) await act(liar, { type: 'reveal', index });
      expect(state.game!.phase).toBe('reward');
      expect(state.game!.round.reward!.offered).toEqual(['move-random']);
      if (roundNumber === 1) {
        await act(detective, { type: 'card', cardId: 'move-random' });
        const options = structuredClone(state.game!.round.reward!.options);
        const reconnect = await connect();
        const response = await command(reconnect, 'join', { roomCode: state.roomCode, token: clients.get(detective)!.token });
        expect(response.state.game.round.reward.options).toEqual(options);
        clients.set(detective, { socket: reconnect, token: clients.get(detective)!.token });
        reconnect.on('state', (view) => views.set(detective, view));
        state = response.state;
        for (const action of [{ type: 'reject' }, { type: 'next' }, { type: 'card', cardId: 'move-random' }, { type: 'option', optionId: 'original' }]) {
          expect((await command(reconnect, 'act', { action, version: state.game!.version })).ok).toBe(false);
        }
        expect((await command(reconnect, 'act', { action: { type: 'option', optionId: options[0].id }, version: state.game!.version - 1 })).error).toBe('stale');
        await act(detective, { type: 'option', optionId: options[0].id });
        expect(state.game!.players.find((p) => p.id === detective)!.team[0].moveStickers).toEqual([options[0].name]);
      } else await act(detective, { type: 'reject' });
      expect(state.game!.phase).toBe('summary');
      await act(detective, { type: 'next' });
    }
    expect(state.game!.phase).toBe('finished');
    expect(state.game!.players.map((player) => player.team.length)).toEqual([1, 1]);
    expect(state.game!.history).toHaveLength(2);
    const owner = clients.get(created.state.youId)!.socket;
    expect((await command(owner, 'delete')).ok).toBe(true);
    expect((await command(outsider, 'join', { roomCode: created.state.roomCode, token: created.token })).error).toBe('roomMissing');
  }, 20000);
});
