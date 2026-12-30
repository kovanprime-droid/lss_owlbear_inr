import OBR, { type Item } from '@owlbear-rodeo/sdk';
import { connectRoom } from './oauth';
import { addAllToClash } from './sync';
import { clearCoinLog, pullSheet, setTableName, tableName, formatCoins, queuedCount, readCoinLog, type CoinEntry } from './coins';
import { parseLibrary, readLibrary, writeLibrary } from './library';
import {
    CLASH, META, channel, onChannel, readLive, readSettings, redirectUri, roomStore, storeKey, writeSettings,
    type Snapshot,
} from './shared';

const app = document.getElementById('app')!;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const STREAM: Record<string, string> = {
    idle: 'не подключено', connecting: 'подключаюсь…', live: 'на связи', reconnecting: 'переподключаюсь…',
    consent: 'нужно подключить заново', error: 'ошибка',
};

function hpText(s: Snapshot | null | undefined) {
    if (!s?.hp) return 'нет данных (лист ещё не открывали)';
    let t = `❤ ${s.hp.current}/${s.hp.max}`;
    if (s.hp.temp) t += ` ✚${s.hp.temp}`;
    if (typeof s.ac === 'number') t += ` · 🛡 ${s.ac}`;
    const cond = s.statuses?.map(x => x.name) ?? s.conditions ?? [];
    if (s.exhaustion) cond.push(`Истощение ${s.exhaustion}`);
    if (cond.length) t += ` · ${cond.join(', ')}`;
    return t;
}

OBR.onReady(async () => {
    if ((await OBR.player.getRole()) !== 'GM') {
        app.innerHTML = '<p>Это расширение нужно только мастеру. Значки на жетонах вы видите и без него.</p>';
        return;
    }
    const obrRoomId = OBR.room.id;
    const key = storeKey(obrRoomId);
    let busy = false;
    let error = '';
    let tokens: Item[] = [];

    let badgeCount = 0;
    let debug = '';
    async function loadDebug() {
        const ids = (await OBR.player.getSelection()) ?? [];
        const [item] = ids.length ? await OBR.scene.items.getItems([ids[0]]) : [];
        debug = item ? [`id = ${item.id} (${item.layer}, ${item.type})`, ...Object.entries(item.metadata)
            .map(([k, v]) => `${k.replace('com.battle-system.', '')} = ${JSON.stringify(v).slice(0, 60)}`)].join('\n') : '';
        const roomBytes = new TextEncoder().encode(JSON.stringify(await OBR.room.getMetadata())).length;
        debug += `${debug ? '\n\n' : ''}Метаданные комнаты: ${(roomBytes / 1024).toFixed(1)} из 16 КБ`;
        // Every unit Clash lists, with the values its list needs (it stops drawing at the first bad one).
        const units = await OBR.scene.items.getItems(i => i.metadata[CLASH.member] === true);
        const show = (v: unknown) => v === undefined ? '—' : `${JSON.stringify(v)}`.slice(0, 24);
        if (units.length) debug += `\n\nВ Clash (${units.length}):\n` + units.map(i => [
            i.name, i.layer, i.visible ? 'видим' : 'скрыт', `ини ${show(i.metadata[CLASH.initiative])}`,
            `хп ${show(i.metadata[CLASH.hp])}/${show(i.metadata[CLASH.hpMax])}`, `имя ${show(i.metadata[CLASH.name])}`, `шаг ${show(i.metadata['com.battle-system.clash/clash_speedWalk'])}`,
            i.metadata[CLASH.id] === i.id ? 'id ок' : `id чужой ${show(i.metadata[CLASH.id])}`,
        ].join(' · ')).join('\n');
    }
    async function loadTokens() {
        await loadDebug().catch(() => {});
        const ready = await OBR.scene.isReady();
        tokens = ready ? await OBR.scene.items.getItems(i => typeof i.metadata[META.characterId] === 'string') : [];
        badgeCount = ready ? (await OBR.scene.items.getItems(i => META.badge in i.metadata)).length : 0;
    }

    let coinsOpen = false, coinWho = '', clearArmed = false;
    let coinLog: CoinEntry[] = [];
    const coinTime = (e: CoinEntry) => new Date(e.at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    function render() {
        coinLog = readCoinLog(obrRoomId);
        const settings = readSettings();
        const live = readLive(obrRoomId);
        const binding = roomStore().binding(key);
        const connected = roomStore().connected(key);
        const boundTo = (id: string) => tokens.filter(t => t.metadata[META.characterId] === id).map(t => t.name);

        app.innerHTML = `
          <h1>LSS → Owlbear</h1>
          ${settings.clientId ? '' : `
            <h2>Настройка</h2>
            <p class="muted">Вставьте Client ID приложения из LSS (Профиль → Разработчикам).
            Адрес возврата для регистрации:<br><code>${esc(redirectUri)}</code></p>`}
          <div class="row"><input id="clientId" type="text" placeholder="Client ID" value="${esc(settings.clientId)}"></div>
          <div class="row"><input id="roomName" type="text" placeholder="Название комнаты в LSS" value="${esc(settings.roomName)}"></div>

          <h2>Комната LSS</h2>
          <div class="row">Статус: <span class="status" data-state="${esc(live.stream)}">${esc(STREAM[live.stream] ?? live.stream)}</span></div>
          ${live.error ? `<div class="error">${esc(live.error)}</div>` : ''}
          ${binding ? `
            <div class="row">Код для игроков: <span class="code">${esc(binding.roomCode)}</span>
              <button id="copy" class="secondary">Копировать</button></div>
            <p class="muted">Игрок открывает своего персонажа в LSS, нажимает на портрет, выбирает «Комната» и вводит код.</p>` : ''}
          <div class="row">
            <button id="connect" ${busy || !settings.clientId ? 'disabled' : ''}>${connected ? 'Переподключить' : binding ? 'Подключить заново' : 'Подключить LSS'}</button>
            ${binding ? '<button id="disconnect" class="secondary">Отключить</button>' : ''}
          </div>
          ${error ? `<div class="error">${esc(error)}</div>` : ''}

          <h2>Персонажи (${live.roster.length})</h2>
          <ul class="chars">
            ${live.roster.map(c => {
                const names = boundTo(c.characterId);
                return `<li><div class="name">${esc(c.name)}</div>
                  <div>${esc(hpText(live.snapshots[c.characterId]))}</div>
                  <div class="bound">${names.length ? 'Жетон: ' + esc(names.join(', ')) : 'Жетон не привязан. ПКМ по жетону → «Персонаж LSS».'}</div></li>`;
            }).join('') || '<li class="muted">Пока никто не вошёл в комнату.</li>'}
          </ul>

          <h2>Деньги (видно только тебе)</h2>
          <label class="row">Google Таблица (адрес скрипта) <input id="sheetUrl" type="text" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(settings.sheetUrl ?? '')}"></label>
          <label class="row">Стол или группа (для таблицы) <input id="tableName" type="text" placeholder="${esc(settings.roomName)}" value="${esc(tableName(obrRoomId, ''))}"></label>
          ${settings.sheetUrl ? `<p class="muted">Ждут отправки в таблицу: ${queuedCount(obrRoomId)}. <button id="sheetPull" class="secondary">Обновить из таблицы</button></p>` : ''}
          ${localStorage.getItem('lss-obr:sheetError') ? `<div class="error">Таблица недоступна: ${esc(localStorage.getItem('lss-obr:sheetError'))}</div>` : ''}
          <details ${coinsOpen ? 'open' : ''} id="coinDetails"><summary>Журнал доходов и трат (${coinLog.length})</summary>
            <select id="coinWho"><option value="">Все</option>${live.roster.map(c => `<option value="${esc(c.characterId)}" ${coinWho === c.characterId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
            <ul class="coinlog">${coinLog.filter(e => !coinWho || e.characterId === coinWho).slice(-100).reverse().map(e =>
                `<li class="${(e.total ?? 0) < 0 ? 'spend' : 'gain'}"><span class="muted">${esc(coinTime(e))}</span> <b>${esc(e.name)}</b>: ${esc(formatCoins(e.delta, true) || '')}${e.total ? ` (${e.total > 0 ? '+' : ''}${esc(e.total)} зм)` : ''}${e.offline ? ' <span class="muted">· пока комната была закрыта</span>' : ''}</li>`).join('') || '<li class="muted">Пока пусто. Записи появятся, когда игроки изменят монеты в листах.</li>'}</ul>
            <div class="row"><button id="coinCopy" class="secondary">Скопировать журнал</button><button id="coinClear" class="secondary">${clearArmed ? 'Точно очистить?' : 'Очистить'}</button></div>
          </details>

          <h2>Clash</h2>
          <div class="row"><button id="addAllClash">Add all to Clash</button></div>
          <p class="muted">Добавляет в Clash все жетоны сцены, которых там ещё нет, включая скрытые.</p>

          <h2>Библиотека НПС</h2>
          <p class="muted">Карточек: ${readLibrary().length}. ПКМ по жетонам → «Карточка из библиотеки». «Add all to Clash» сам берёт карточку, если имя жетона совпадает с существом.</p>
          <label class="row">Загрузить файл <input id="libFile" type="file" accept=".json,application/json"></label>

          <h2>Значки на жетонах</h2>
          <label class="row"><input id="showName" type="checkbox" ${settings.showName !== false ? 'checked' : ''}> Имена (у персонажей LSS видны всем, у НПС после ПКМ → «Показывать имя»)</label>
          <label class="row"><input id="showHp" type="checkbox" ${settings.showHp ? 'checked' : ''}> ХП (текущие/макс. и временные)</label>
          <label class="row"><input id="showAc" type="checkbox" ${settings.showAc ? 'checked' : ''}> КД</label>
          <label class="row"><input id="showStatuses" type="checkbox" ${settings.showStatuses ? 'checked' : ''}> Состояния</label>
          <p class="muted">ХП, макс. ХП и КД также записываются в Clash.</p>
          <p class="muted">Подписей на сцене: ${badgeCount}</p>
          ${debug ? `<details open><summary>Данные выделенного жетона</summary><pre style="white-space:pre-wrap;font-size:10px">${esc(debug)}</pre></details>` : ''}
          ${localStorage.getItem('lss-obr:syncError') ? `<div class="error">Ошибка обновления жетонов: ${esc(localStorage.getItem('lss-obr:syncError'))}</div>` : ''}`;

        const input = (id: string) => document.getElementById(id) as HTMLInputElement;
        const save = () => writeSettings({
            ...readSettings(), clientId: input('clientId').value.trim(), roomName: input('roomName').value.trim() || 'Стол Owlbear',
            showName: input('showName').checked, showHp: input('showHp').checked, showAc: input('showAc').checked, showStatuses: input('showStatuses').checked,
        });
        for (const id of ['clientId', 'roomName']) input(id).addEventListener('change', () => { save(); render(); });
        for (const id of ['showName', 'showHp', 'showAc', 'showStatuses']) input(id).addEventListener('change', save);
        document.getElementById('copy')?.addEventListener('click', async () => {
            const code = binding!.roomCode;
            // The iframe may not get clipboard access: fall back to the old copy command.
            let copied = await navigator.clipboard.writeText(code).then(() => true, () => false);
            if (!copied) {
                const area = document.createElement('textarea');
                area.value = code;
                area.style.position = 'fixed'; area.style.opacity = '0';
                document.body.append(area);
                area.select();
                try { copied = document.execCommand('copy'); } catch { copied = false; }
                area.remove();
            }
            await OBR.notification.show(copied ? `Код ${code} скопирован` : `Не удалось скопировать. Код: ${code}`, copied ? 'SUCCESS' : 'WARNING');
        });
        document.getElementById('addAllClash')?.addEventListener('click', async () => {
            try {
                const n = await addAllToClash();
                await OBR.notification.show(n ? `Добавлено в Clash: ${n}` : 'Все жетоны уже в Clash', 'SUCCESS');
            } catch (e) {
                await OBR.notification.show('Не получилось: ' + (e instanceof Error ? e.message : String(e)), 'ERROR');
            }
        });
        document.getElementById('libFile')?.addEventListener('change', async event => {
            const file = (event.target as HTMLInputElement).files?.[0];
            if (!file) return;
            try {
                const cards = parseLibrary(await file.text());
                const byName = new Map(readLibrary().map(c => [c.unitName, c]));
                for (const c of cards) byName.set(c.unitName, c);
                writeLibrary([...byName.values()]);
                await OBR.notification.show(`Загружено карточек: ${cards.length}`, 'SUCCESS');
            } catch (e) {
                await OBR.notification.show('Файл не прочитан: ' + (e instanceof Error ? e.message : String(e)), 'ERROR');
            }
            render();
        });
        document.getElementById('tableName')?.addEventListener('change', e => {
            setTableName(obrRoomId, (e.target as HTMLInputElement).value.trim());
            render();
        });
        document.getElementById('sheetUrl')?.addEventListener('change', e => {
            writeSettings({ ...readSettings(), sheetUrl: (e.target as HTMLInputElement).value.trim() });
            const s = readSettings();
            if (s.sheetUrl) void pullSheet(obrRoomId, s.sheetUrl, tableName(obrRoomId, s.roomName)).then(
                () => localStorage.removeItem('lss-obr:sheetError'),
                err => localStorage.setItem('lss-obr:sheetError', err instanceof Error ? err.message : String(err)),
            ).finally(render);
            render();
        });
        document.getElementById('sheetPull')?.addEventListener('click', async () => {
            const s = readSettings();
            try {
                const n = await pullSheet(obrRoomId, s.sheetUrl ?? '', tableName(obrRoomId, s.roomName));
                localStorage.removeItem('lss-obr:sheetError');
                await OBR.notification.show(`Из таблицы прочитано записей: ${n}`, 'SUCCESS');
            } catch (e) {
                localStorage.setItem('lss-obr:sheetError', e instanceof Error ? e.message : String(e));
            }
            render();
        });
        document.getElementById('coinDetails')?.addEventListener('toggle', e => { coinsOpen = (e.target as HTMLDetailsElement).open; });
        document.getElementById('coinWho')?.addEventListener('change', e => { coinWho = (e.target as HTMLSelectElement).value; render(); });
        document.getElementById('coinCopy')?.addEventListener('click', async () => {
            const text = coinLog.map(e => `${coinTime(e)}\t${e.name}\t${formatCoins(e.delta, true)}\t${e.total ?? ''}${e.offline ? '\tпока комната была закрыта' : ''}`).join('\n');
            const ok = await navigator.clipboard.writeText(text).then(() => true, () => false);
            await OBR.notification.show(ok ? 'Журнал скопирован (можно вставить в таблицу)' : 'Браузер не дал скопировать', ok ? 'SUCCESS' : 'WARNING');
        });
        document.getElementById('coinClear')?.addEventListener('click', () => {
            if (!clearArmed) { clearArmed = true; render(); setTimeout(() => { clearArmed = false; render(); }, 4000); return; }
            clearArmed = false; clearCoinLog(obrRoomId); render();
        });
        document.getElementById('disconnect')?.addEventListener('click', () => {
            localStorage.removeItem(key);
            channel().postMessage({ type: 'disconnected' });
            render();
        });
        document.getElementById('connect')?.addEventListener('click', async () => {
            busy = true; error = ''; render();
            try {
                const s = readSettings();
                await connectRoom({ clientId: s.clientId, obrRoomId, roomName: s.roomName, roomId: roomStore().binding(key)?.roomId });
                channel().postMessage({ type: 'connected' });
            } catch (e) {
                error = e instanceof Error ? e.message : String(e);
            } finally { busy = false; render(); }
        });
    }

    const typing = () => document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'text';
    onChannel(() => { if (!typing()) render(); });
    OBR.scene.items.onChange(async () => { await loadTokens(); render(); });
    OBR.player.onChange(async () => { await loadDebug().catch(() => {}); if (!typing()) render(); });
    await loadTokens();
    render();
});
