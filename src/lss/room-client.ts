// Adapted from tldrpg/lss-vtt-sdk (MIT), bridges/character-api-demo/src/room-client.ts
export type Access = { accessToken: string; roomId: string };

export function retryAt(value: string | null) {
    const now = Date.now();
    if (!value) return now + 15_000;
    const next = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
    return Number.isFinite(next) ? Math.max(now, next) : now + 15_000;
}

export class HttpError extends Error {
    constructor(readonly status: number, readonly retryAt?: number) { super(`HTTP ${status}`); }
}

export async function roomRequest(origin: string, access: Access, suffix: string, signal: AbortSignal,
    { allowNotFound = false, ...init }: RequestInit & { allowNotFound?: boolean } = {}) {
    const path = '/character-api/v1/rooms/' + encodeURIComponent(access.roomId) + suffix;
    const headers = new Headers(init.headers);
    headers.set('Authorization', 'Bearer ' + access.accessToken);
    const response = await fetch(new URL(path, origin), { ...init, headers, credentials: 'omit', redirect: 'error', signal });
    if (!response.ok && !(allowNotFound && response.status === 404)) throw new HttpError(response.status,
        response.status === 429 ? retryAt(response.headers.get('Retry-After')) : undefined);
    return response;
}

export async function readEvents(stream: ReadableStream<Uint8Array>, receive: (event: string, data: unknown) => void,
    onFrame?: () => void, signal?: AbortSignal) {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    const cancel = () => { void reader.cancel().catch(() => {}); };
    signal?.addEventListener('abort', cancel, { once: true });
    let buffer = '';
    try {
        while (!signal?.aborted) {
            const chunk = await reader.read();
            if (chunk.done) return;
            buffer += decoder.decode(chunk.value, { stream: true });
            let match: RegExpExecArray | null;
            while ((match = /\r?\n\r?\n/.exec(buffer))) {
                const lines = buffer.slice(0, match.index).split(/\r?\n/);
                buffer = buffer.slice(match.index + match[0].length);
                const name = lines.find(line => line.startsWith('event:'))?.slice(6).trim();
                if (name === 'heartbeat') { onFrame?.(); continue; }
                if (!name || !['character', 'roster', 'command', 'roll', 'spell.cast', 'roll.request', 'roll.executor'].includes(name)) continue;
                const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
                if (data) {
                    receive(name, JSON.parse(data));
                    onFrame?.();
                }
            }
        }
    } finally {
        signal?.removeEventListener('abort', cancel);
        await reader.cancel().catch(() => {});
        reader.releaseLock();
    }
}

export async function watchRoomEvents(origin: string, access: Access, signal: AbortSignal,
    receive: (event: string, data: unknown) => void, reconcile: (firstFrame: boolean) => void, rollExecutor?: string) {
    const stream = new AbortController();
    const stop = () => stream.abort();
    signal.addEventListener('abort', stop, { once: true });
    let timeout: ReturnType<typeof setTimeout>;
    let silent = false;
    const expectFrame = () => {
        clearTimeout(timeout);
        timeout = setTimeout(() => { silent = true; stop(); }, 75_000);
    };
    expectFrame();
    try {
        if (signal.aborted) return;
        const suffix = rollExecutor ? '/events?rollExecutor=' + encodeURIComponent(rollExecutor) : '/events';
        const response = await roomRequest(origin, access, suffix, stream.signal, { headers: { Accept: 'text/event-stream' } });
        if (!response.body) throw new Error('Поток событий недоступен.');
        let nextCheck: number | undefined;
        await readEvents(response.body, (event, data) => {
            if (!stream.signal.aborted) receive(event, data);
        }, () => {
            expectFrame();
            const now = Date.now();
            if (stream.signal.aborted || (nextCheck !== undefined && now < nextCheck)) return;
            // A room frame confirms the new cursor. Further frames also cover missed updates.
            const firstFrame = nextCheck === undefined;
            nextCheck = now + 15_000;
            reconcile(firstFrame);
        }, stream.signal);
    } finally {
        clearTimeout(timeout!);
        signal.removeEventListener('abort', stop);
        if (silent) throw new Error('Поток не прислал события вовремя.');
    }
}

export type Receipt = { rollId?: string; requestId: string; characterId: string; phase: string; chronicle?: 'pending' | 'unknown' };

export const awaitingReceipt = (receipt?: Receipt) => !receipt || ['queued', 'claimed', 'unknown'].includes(receipt.phase)
    || (receipt.phase === 'saved' && receipt.chronicle === 'pending');

export function mergeReceipt(previous: Receipt | undefined, incoming: Receipt) {
    if (previous?.phase === 'saved') {
        if (incoming.phase !== 'saved' || !previous.chronicle
            || (previous.chronicle === 'unknown' && incoming.chronicle === 'pending')) return previous;
        return incoming;
    }
    if (previous && (!awaitingReceipt(previous) || incoming.phase === 'queued'
        || (previous.phase === 'unknown' && incoming.phase === 'claimed'))) return previous;
    return incoming;
}
