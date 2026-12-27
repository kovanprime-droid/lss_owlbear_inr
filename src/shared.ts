import { RoomConnection } from './lss/room-connection';
import { createBrowserRoomStore } from './lss/browser-room-store';
import type { LiveState, Settings } from './keys';

export * from './keys';

export const API = 'https://api.longstoryshort.app';
export const SHEET = 'https://longstoryshort.app';

const base = new URL(import.meta.env.BASE_URL, location.origin);
export const redirectUri = new URL('callback.html', base).href;

const settingsKey = 'lss-obr:settings';
export function readSettings(): Settings {
    let saved: Partial<Settings> = {};
    try { saved = JSON.parse(localStorage.getItem(settingsKey) || '{}'); } catch { /* defaults */ }
    return {
        clientId: import.meta.env.VITE_LSS_CLIENT_ID || '',
        roomName: 'Стол Owlbear', showHp: true, showAc: true, showStatuses: true, ...saved,
    };
}
export function writeSettings(next: Settings) {
    localStorage.setItem(settingsKey, JSON.stringify(next));
    channel().postMessage({ type: 'settings' });
}

/** One LSS room per Owlbear room. */
export const storeKey = (obrRoomId: string) => `lss-obr:room:${obrRoomId}`;
export const extRoomId = (obrRoomId: string) => `obr-${obrRoomId}`;

let browserStore: ReturnType<typeof createBrowserRoomStore> | undefined;
export function roomStore() { return (browserStore ??= createBrowserRoomStore()); }
export function connection(clientId: string) { return new RoomConnection(API, clientId, roomStore().store); }

const liveKey = (obrRoomId: string) => `lss-obr:live:${obrRoomId}`;
export function readLive(obrRoomId: string): LiveState {
    try {
        const value = JSON.parse(localStorage.getItem(liveKey(obrRoomId)) || 'null');
        if (value && Array.isArray(value.roster)) return value;
    } catch { /* empty */ }
    return { stream: 'idle', roster: [], snapshots: {}, updatedAt: 0 };
}
export function writeLive(obrRoomId: string, state: LiveState) {
    localStorage.setItem(liveKey(obrRoomId), JSON.stringify(state));
    channel().postMessage({ type: 'live' });
}

export type ChannelMessage = { type: 'live' | 'settings' | 'connected' | 'disconnected' | 'resync' };
let bc: BroadcastChannel | undefined;
export function channel() { return (bc ??= new BroadcastChannel('lss-obr')); }
export function onChannel(handler: (message: ChannelMessage) => void) {
    const listener = (event: MessageEvent) => handler(event.data);
    channel().addEventListener('message', listener);
    return () => channel().removeEventListener('message', listener);
}


// A short glow after each button click, in every panel.
if (typeof document !== 'undefined') {
    document.addEventListener('click', event => {
        const button = (event.target as Element | null)?.closest?.('button');
        if (!button || button.disabled) return;
        button.classList.remove('clicked');
        void button.offsetWidth; // restart the animation on repeated clicks
        button.classList.add('clicked');
        button.addEventListener('animationend', () => button.classList.remove('clicked'), { once: true });
    });
}
