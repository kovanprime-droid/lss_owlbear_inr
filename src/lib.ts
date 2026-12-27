import './shared';
import OBR from '@owlbear-rodeo/sdk';
import { applyCreature, readLibrary } from './library';
import { normalizeName } from './keys';

OBR.onReady(async () => {
    const q = document.getElementById('q') as HTMLInputElement;
    const list = document.getElementById('list')!;
    const msg = document.getElementById('msg')!;
    const library = readLibrary().sort((a, b) => a.unitName.localeCompare(b.unitName, 'ru'));
    if (!library.length) {
        msg.textContent = 'Библиотека пуста. Загрузите файл в панели расширения, раздел «Библиотека НПС».';
        q.hidden = true;
        return;
    }
    const render = () => {
        const n = normalizeName(q.value);
        list.replaceChildren(...library.filter(c => !n || normalizeName(c.unitName).includes(n)).slice(0, 60).map(c => {
            const b = document.createElement('button');
            b.className = 'secondary';
            b.textContent = `${c.unitName} · ХП ${c.maxHP} · КД ${c.armorClass ?? '?'}`;
            b.addEventListener('click', async () => {
                const ids = (await OBR.player.getSelection()) ?? [];
                if (!ids.length) { msg.textContent = 'Выделите жетоны.'; return; }
                await applyCreature(ids, c);
                await OBR.notification.show(`«${c.unitName}»: карточка записана в ${ids.length} жет.`, 'SUCCESS');
            });
            return b;
        }));
    };
    q.addEventListener('input', render);
    render();
    q.focus();
});
