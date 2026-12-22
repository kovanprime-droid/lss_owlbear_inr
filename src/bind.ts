import OBR from '@owlbear-rodeo/sdk';
import { META, readLive } from './shared';
import { setBinding } from './sync';

OBR.onReady(async () => {
    const list = document.getElementById('list')!;
    const selection = (await OBR.player.getSelection()) ?? [];
    const [token] = selection.length ? await OBR.scene.items.getItems(selection) : [];
    const live = readLive(OBR.room.id);
    list.textContent = '';
    if (!token) { list.textContent = 'Выберите один жетон.'; return; }
    if (!live.roster.length) {
        list.textContent = 'В комнате LSS пока нет персонажей. Откройте панель расширения и подключите комнату.';
        return;
    }
    const current = token.metadata[META.characterId];
    for (const character of live.roster) {
        const button = document.createElement('button');
        button.textContent = character.name;
        if (character.characterId === current) button.classList.add('active');
        button.addEventListener('click', async () => {
            await setBinding([token.id], character.characterId);
            await OBR.notification.show(`«${token.name}» привязан к ${character.name}`, 'SUCCESS');
        });
        list.append(button);
    }
});
