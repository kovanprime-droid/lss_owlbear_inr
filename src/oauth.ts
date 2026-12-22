import { SHEET, connection, extRoomId, redirectUri, storeKey } from './shared';

function base64url(bytes: Uint8Array) {
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Opens the LSS consent page in a separate window (Owlbear runs extensions in iframes,
 * where LSS can't be shown). The window returns to callback.html, which posts only
 * `code`/`error` and `state` back here. The PKCE verifier never leaves this page.
 */
export async function connectRoom(opts: { clientId: string; obrRoomId: string; roomName: string; roomId?: string }) {
    const state = crypto.randomUUID();
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    const url = new URL('/oauth/authorize/', SHEET);
    url.search = new URLSearchParams({
        response_type: 'code', client_id: opts.clientId, scope: 'room:read', redirect_uri: redirectUri,
        state, code_challenge: challenge, code_challenge_method: 'S256',
        ext_room_id: extRoomId(opts.obrRoomId), room_name: opts.roomName,
    }).toString();
    if (opts.roomId) url.searchParams.set('room_id', opts.roomId);

    const popup = window.open(url.href, 'lss-oauth', 'popup,width=520,height=720');
    if (!popup) throw new Error('Браузер заблокировал окно входа. Разрешите всплывающие окна для owlbear.rodeo.');

    const callbackOrigin = new URL(redirectUri).origin;
    const reply = await new Promise<{ code?: string; error?: string }>((resolve, reject) => {
        const timer = setInterval(() => {
            if (popup.closed) { cleanup(); reject(new Error('Окно входа закрыто до подтверждения.')); }
        }, 500);
        const onMessage = (event: MessageEvent) => {
            if (event.origin !== callbackOrigin || event.source !== popup) return;
            const data = event.data;
            if (!data || data.type !== 'lss-oauth' || data.state !== state) return;
            cleanup();
            resolve({ code: typeof data.code === 'string' ? data.code : undefined, error: data.error });
        };
        const cleanup = () => { clearInterval(timer); window.removeEventListener('message', onMessage); };
        window.addEventListener('message', onMessage);
    });
    try { popup.close(); } catch { /* already closed */ }
    if (reply.error || !reply.code) throw new Error('Доступ к комнате не предоставлен.');

    return connection(opts.clientId).connect(storeKey(opts.obrRoomId), {
        code: reply.code, redirectUri, verifier, roomId: opts.roomId,
    });
}
