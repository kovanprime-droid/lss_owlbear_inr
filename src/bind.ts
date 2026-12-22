import OBR from '@owlbear-rodeo/sdk';
import { META, readLive } from './shared';
import { setBinding, setGmOnly } from './sync';

const list = document.getElementById('list')!;
const show = (text: string) => { list.textContent = text; };
const hang = setTimeout(() => show('Owlbear не ответил расширению. Закройте меню и откройте снова.'), 4000);

OBR.onReady(async () => {
    clearTimeout(hang);
    try {
        const selection = (await OBR.player.getSelection()) ?? [];
        const [token] = selection.length ? await OBR.scene.items.getItems(selection) : [];
        const live = readLive(OBR.room.id);
        list.textContent = '';
        if (!token) return show('Выберите один жетон.');
        if (!live.roster.length) {
            return show('В комнате LSS пока нет персонажей. Откройте панель расширения и подключите комнату.');
        }
        const current = token.metadata[META.characterId];
        const npc = document.createElement('label');
        npc.className = 'row';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = token.metadata[META.gmOnly] === true;
        box.addEventListener('change', () => void setGmOnly([token.id], box.checked));
        npc.append(box, ' НПС: подпись видна только мне');
        list.append(npc);
        for (const character of live.roster) {
            const button = document.createElement('button');
            button.textContent = character.name;
            if (character.characterId === current) button.classList.add('active');
            button.addEventListener('click', async () => {
                try {
                    await setBinding([token.id], character.characterId);
                    await OBR.notification.show(`«${token.name}» привязан к ${character.name}`, 'SUCCESS');
                    for (const b of list.querySelectorAll('button')) b.classList.toggle('active', b === button);
                } catch (error) {
                    show('Не удалось привязать: ' + (error instanceof Error ? error.message : String(error)));
                }
            });
            list.append(button);
        }
    } catch (error) {
        console.error('[lss-obr] bind menu', error);
        show('Ошибка: ' + (error instanceof Error ? error.message : String(error)));
    }
});
