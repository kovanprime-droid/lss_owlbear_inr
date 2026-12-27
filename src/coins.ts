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

function readLast(room: string): Record<string, Coins> {
    try { return JSON.parse(localStorage.getItem(LAST(room)) ?? '{}'); } catch { return {}; }
}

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
    const entry: CoinEntry = { at: Date.now(), characterId, name, ...change, ...(live ? {} : { offline: true }) };
    log.push(entry);
    localStorage.setItem(LOG(room), JSON.stringify(log.slice(-LIMIT)));
    queue(room, [entry]);
}

// --- Google Sheet: entries are queued here and sent to the GM's Apps Script web app. ---
/** The table or group name written to the sheet; each Owlbear room keeps its own. */
const TABLE = (room: string) => `lss-obr:table:${room}`;
export const tableName = (room: string, fallback: string) => localStorage.getItem(TABLE(room)) || fallback;
export function setTableName(room: string, name: string) {
    if (name) localStorage.setItem(TABLE(room), name); else localStorage.removeItem(TABLE(room));
}

const QUEUE = (room: string) => `lss-obr:coinqueue:${room}`;

function readQueue(room: string): CoinEntry[] {
    try { return JSON.parse(localStorage.getItem(QUEUE(room)) ?? '[]'); } catch { return []; }
}

export function queue(room: string, entries: CoinEntry[]) {
    localStorage.setItem(QUEUE(room), JSON.stringify([...readQueue(room), ...entries].slice(-LIMIT)));
}

/** One spreadsheet row per entry. */
export function sheetRow(e: CoinEntry, roomName: string) {
    return {
        at: new Date(e.at).toISOString(), room: roomName, name: e.name,
        pp: e.delta.pp ?? '', gp: e.delta.gp ?? '', ep: e.delta.ep ?? '', sp: e.delta.sp ?? '', cp: e.delta.cp ?? '',
        total: e.total ?? '', note: e.offline ? 'пока комната была закрыта' : '', characterId: e.characterId,
    };
}

let sending = false;
/** Sends what is queued. The web app answers without CORS, so a delivered request counts as saved. */
export async function flushQueue(room: string, url: string, roomName: string) {
    if (sending || !url) return;
    const pending = readQueue(room);
    if (!pending.length) return;
    sending = true;
    try {
        await fetch(url, {
            method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ room: roomName, rows: pending.map(e => sheetRow(e, roomName)), purses: readLast(room) }),
        });
        const rest = readQueue(room).slice(pending.length);
        localStorage.setItem(QUEUE(room), JSON.stringify(rest));
        localStorage.removeItem('lss-obr:sheetError');
    } catch (error) {
        localStorage.setItem('lss-obr:sheetError', error instanceof Error ? error.message : String(error));
    } finally { sending = false; }
}

export const queuedCount = (room: string) => readQueue(room).length;

const cell = (v: unknown) => (v === '' || v === null || v === undefined ? undefined : Number(v));

/**
 * Reads the journal and the last purses back from the sheet, so that any computer continues where
 * another stopped. The sheet replaces the local journal; purses fill in what this browser lacks.
 */
export async function pullSheet(room: string, url: string, roomName: string) {
    const address = new URL(url);
    address.searchParams.set('room', roomName);
    const data = await (await fetch(address, { redirect: 'follow' })).json() as {
        error?: string; rows?: Record<string, unknown>[]; purses?: Record<string, Coins>;
    };
    if (data.error) throw new Error(data.error === 'forbidden' ? 'неверный секрет в адресе' : data.error);
    const log: CoinEntry[] = (data.rows ?? []).map(r => {
        const delta: Coins = {};
        for (const k of ['pp', 'gp', 'ep', 'sp', 'cp']) { const v = cell(r[k]); if (v) delta[k] = v; }
        const total = cell(r.total);
        return {
            at: Number(r.at), characterId: String(r.characterId ?? ''), name: String(r.name ?? ''), delta,
            ...(total ? { total } : {}), ...(r.note ? { offline: true } : {}),
        };
    });
    // Entries still waiting to be sent are not in the sheet yet: keep them on top.
    const pending = readQueue(room);
    localStorage.setItem(LOG(room), JSON.stringify([...log, ...pending].slice(-LIMIT)));
    const last = readLast(room);
    for (const [id, coins] of Object.entries(data.purses ?? {})) last[id] ??= coins;
    localStorage.setItem(LAST(room), JSON.stringify(last));
    return log.length;
}
