/** A journal of the party's money, built from the `coins` field of LSS snapshots. GM only. */
export type Coins = Record<string, number>;
export type CoinEntry = {
    at: number; characterId: string; name: string;
    /** Changes by coin kind, without `total`, e.g. `{ gp: -15, sp: 3 }`. */
    delta: Coins;
    /** Change of `total` (LSS counts it in gold), when the sheet sends one. */
    total?: number;
    /** The change was made while nobody kept the room open: only the sum is known. */
    offline?: boolean;
};

export const COIN_NAMES: Record<string, string> = { pp: 'пм', gp: 'зм', ep: 'эм', sp: 'см', cp: 'мм' };
const ORDER = ['pp', 'gp', 'ep', 'sp', 'cp'];

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function readCoins(snapshot: unknown): Coins | undefined {
    const coins = (snapshot as { coins?: unknown } | null | undefined)?.coins;
    if (!coins || typeof coins !== 'object') return;
    const out: Coins = {};
    for (const [k, v] of Object.entries(coins)) if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    return out;
}

/** `undefined` when nothing changed. */
export function diffCoins(before: Coins, after: Coins): { delta: Coins; total?: number } | undefined {
    const delta: Coins = {};
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (k === 'total') continue;
        const d = num(after[k]) - num(before[k]);
        if (d) delta[k] = Math.round(d * 100) / 100;
    }
    const total = 'total' in after || 'total' in before ? Math.round((num(after.total) - num(before.total)) * 100) / 100 : undefined;
    if (!Object.keys(delta).length && !total) return;
    return { delta, ...(total ? { total } : {}) };
}

export function formatCoins(coins: Coins, signed = false) {
    const keys = [...ORDER.filter(k => k in coins), ...Object.keys(coins).filter(k => !ORDER.includes(k) && k !== 'total')];
    return keys.map(k => `${signed && coins[k] > 0 ? '+' : ''}${coins[k]} ${COIN_NAMES[k] ?? k}`).join(', ');
}

const LOG = (room: string) => `lss-obr:coinlog:${room}`;
const LAST = (room: string) => `lss-obr:coinlast:${room}`;
const LIMIT = 2000;

export function readCoinLog(room: string): CoinEntry[] {
    try { return JSON.parse(localStorage.getItem(LOG(room)) ?? '[]'); } catch { return []; }
}

export function clearCoinLog(room: string) { localStorage.removeItem(LOG(room)); }

/** Record a snapshot: logs a change against the last known purse of that character. */
export function trackCoins(room: string, characterId: string, name: string, snapshot: unknown, live: boolean) {
    const coins = readCoins(snapshot);
    if (!coins) return;
    let last: Record<string, Coins> = {};
    try { last = JSON.parse(localStorage.getItem(LAST(room)) ?? '{}'); } catch { /* start over */ }
    const before = last[characterId];
    last[characterId] = coins;
    localStorage.setItem(LAST(room), JSON.stringify(last));
    if (!before) return; // first sight of this purse: nothing to compare with
    const change = diffCoins(before, coins);
    if (!change) return;
    const log = readCoinLog(room);
    log.push({ at: Date.now(), characterId, name, ...change, ...(live ? {} : { offline: true }) });
    localStorage.setItem(LOG(room), JSON.stringify(log.slice(-LIMIT)));
}
