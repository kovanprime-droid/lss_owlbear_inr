import OBR from '@owlbear-rodeo/sdk';
import { RoomConsentRequired } from './lss/room-connection';
import {
    EXT, connection, onChannel, readLive, readSettings, roomStore, storeKey, writeLive,
    type LiveState, type RosterEntry, type Snapshot,
} from './shared';
import { initiativeRoll } from './match';
import { flushQueue, pullSheet, tableName, trackCoins } from './coins';
import { setShowName, setInitiative, scheduleSync, setBinding } from './sync';

/**
 * Runs unseen in every Owlbear tab of the room, but only the GM's tab connects to LSS:
 * the room token stays in the GM's browser and never reaches players. Owlbear then
 * shares the token changes with everyone.
 */
OBR.onReady(async () => {
    const role = await OBR.player.getRole();
    if (role !== 'GM') return;
    const obrRoomId = OBR.room.id;
    const key = storeKey(obrRoomId);

    const seen = new Set<string>();
    let live: LiveState = { ...readLive(obrRoomId), stream: 'idle', error: undefined };
    let settings = readSettings();
    const publish = () => { live.updatedAt = Date.now(); writeLive(obrRoomId, live); };
    const sync = () => void scheduleSync(() => live, () => settings);

    let watching: AbortController | undefined;
    function stop() { watching?.abort(); watching = undefined; }

    function start() {
        stop();
        settings = readSettings();
        if (!settings.clientId || !roomStore().connected(key)) {
            live.stream = roomStore().binding(key) ? 'consent' : 'idle';
            publish();
            return;
        }
        const ctrl = new AbortController();
        watching = ctrl;
        live.stream = 'connecting';
        live.error = undefined;
        publish();
        connection(settings.clientId).watch(key, {
            signal: ctrl.signal,
            onLive: () => { if (live.stream !== 'live') { live.stream = 'live'; publish(); } },
            onReconnect: () => { live.stream = 'reconnecting'; publish(); },
            receive(event, data) {
                if (event === 'roster') {
                    const roster = (data as { characters?: RosterEntry[] })?.characters ?? [];
                    live.roster = roster;
                    const ids = new Set(roster.map(c => c.characterId));
                    for (const id of Object.keys(live.snapshots)) if (!ids.has(id)) delete live.snapshots[id];
                } else if (event === 'character') {
                    const state = data as { characterId?: string; snapshot?: Snapshot | null };
                    if (!state?.characterId) return;
                    // Keep the last known snapshot while LSS has none yet, so badges don't blink.
                    if (state.snapshot || !(state.characterId in live.snapshots)) {
                        live.snapshots[state.characterId] = state.snapshot ?? null;
                    }
                    if (state.snapshot) {
                        // The first snapshot after connecting may carry changes made while the room was closed.
                        const name = state.snapshot.name || live.roster.find(c => c.characterId === state.characterId)?.name || '?';
                        trackCoins(obrRoomId, state.characterId, name, state.snapshot, seen.has(state.characterId));
                        seen.add(state.characterId);
                        void flushQueue(obrRoomId, readSettings().sheetUrl ?? '', tableName(obrRoomId, readSettings().roomName));
                    }
                } else if (event === 'roll') {
                    handleRoll(data);
                    return;
                } else return;
                publish();
                sync();
            },
            reconcile: async () => {},
        }).catch(error => {
            if (ctrl.signal.aborted) return;
            live.stream = error instanceof RoomConsentRequired ? 'consent' : 'error';
            live.error = error instanceof Error ? error.message : String(error);
            publish();
        });
    }

    onChannel(message => {
        if (message.type === 'connected' || message.type === 'resync') start();
        if (message.type === 'disconnected') { stop(); live = { stream: 'idle', roster: [], snapshots: {}, updatedAt: 0 }; publish(); }
        if (message.type === 'settings') { settings = readSettings(); sync(); }
    });

    // New tokens, renamed tokens and tokens added to Clash get picked up here.
    let timer: ReturnType<typeof setTimeout> | undefined;
    OBR.scene.items.onChange(() => { clearTimeout(timer); timer = setTimeout(sync, 400); });
    OBR.scene.onReadyChange(ready => { if (ready) sync(); });
    OBR.party.onChange(() => sync());

    await OBR.contextMenu.create({
        id: `${EXT}/bind`,
        icons: [{
            icon: new URL('icon.svg', new URL(import.meta.env.BASE_URL, location.origin)).href,
            label: 'Персонаж LSS',
            filter: { roles: ['GM'], every: [{ key: 'layer', value: 'CHARACTER' }], max: 1 },
        }],
        embed: { url: new URL('bind.html', new URL(import.meta.env.BASE_URL, location.origin)).href, height: 220 },
    });
    await OBR.contextMenu.create({
        id: `${EXT}/unbind`,
        icons: [{
            icon: new URL('icon-off.svg', new URL(import.meta.env.BASE_URL, location.origin)).href,
            label: 'Отвязать от LSS',
            filter: { roles: ['GM'], some: [{ key: ['metadata', 'app.lss-owlbear-sync/characterId'], value: undefined, operator: '!=' }] },
        }],
        onClick: context => void setBinding(context.items.map(i => i.id), null),
    });

    const npcToken = [{ key: 'layer', value: 'CHARACTER' }, { key: 'type', value: 'IMAGE' }] as const;
    const showKey = ['metadata', 'app.lss-owlbear-sync/showName'];
    await OBR.contextMenu.create({
        id: `${EXT}/showName`,
        icons: [{
            icon: new URL('icon-eye.svg', new URL(import.meta.env.BASE_URL, location.origin)).href,
            label: 'Показывать имя',
            filter: { roles: ['GM'], every: [...npcToken, { key: showKey, value: true, operator: '!=' }] },
        }, {
            icon: new URL('icon-eye-off.svg', new URL(import.meta.env.BASE_URL, location.origin)).href,
            label: 'Скрыть имя',
            filter: { roles: ['GM'], every: [...npcToken, { key: showKey, value: true }] },
        }],
        onClick: context => {
            const show = context.items.some(i => i.metadata['app.lss-owlbear-sync/showName'] !== true);
            void setShowName(context.items.map(i => i.id), show);
        },
    });

    await OBR.contextMenu.create({
        id: `${EXT}/duplicate`,
        icons: [{
            icon: new URL('icon-copy.svg', new URL(import.meta.env.BASE_URL, location.origin)).href,
            label: 'Размножить жетон',
            filter: { roles: ['GM'], every: [{ key: 'layer', value: 'CHARACTER' }, { key: 'type', value: 'IMAGE' }], max: 1 },
        }],
        embed: { url: new URL('dup.html', new URL(import.meta.env.BASE_URL, location.origin)).href, height: 170 },
    });

    OBR.contextMenu.create({
        id: `${EXT}/library`,
        icons: [{
            icon: new URL('icon-book.svg', new URL(import.meta.env.BASE_URL, location.origin)).href,
            label: 'Карточка из библиотеки',
            filter: { roles: ['GM'], every: [{ key: 'layer', value: 'CHARACTER' }, { key: 'type', value: 'IMAGE' }] },
        }],
        embed: { url: new URL('lib.html', new URL(import.meta.env.BASE_URL, location.origin)).href, height: 320 },
    });

    // Before the stream starts, take the purses saved by another computer, so no change is missed.
    const sheet = readSettings();
    if (sheet.sheetUrl) await pullSheet(obrRoomId, sheet.sheetUrl, tableName(obrRoomId, sheet.roomName)).catch(error => {
        localStorage.setItem('lss-obr:sheetError', error instanceof Error ? error.message : String(error));
    });
    // Retry what didn't reach the sheet (offline, wrong address) every minute.
    setInterval(() => void flushQueue(obrRoomId, readSettings().sheetUrl ?? '', tableName(obrRoomId, readSettings().roomName)), 60_000);
    start();
});

function handleRoll(data: unknown) {
    // Last rolls for diagnostics: the roll event shape is not documented in detail.
    try {
        const log = JSON.parse(localStorage.getItem('lss-obr:rolls') ?? '[]') as unknown[];
        localStorage.setItem('lss-obr:rolls', JSON.stringify([data, ...log].slice(0, 5)));
    } catch { /* ignore */ }
    const roll = initiativeRoll(data);
    if (roll) void setInitiative(roll.characterId, roll.total).catch(error => console.warn('[lss-obr] initiative failed', error));
}
