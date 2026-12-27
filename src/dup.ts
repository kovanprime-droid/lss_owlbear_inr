import './shared';
import { CLASH } from './keys';
import OBR, { buildText, isImage, type Image, type Item } from '@owlbear-rodeo/sdk';
import { META } from './keys';

/** Same text item as the "Token Counter" extension (paulus.max.token-counter), so it can edit these numbers. */
const COUNTER = 'paulus.max.token-counter/metadata';

async function counterFor(item: Image, n: number) {
    const dpi = await OBR.scene.grid.getDpi();
    const dpiScale = dpi / item.grid.dpi;
    const width = item.image.width * dpiScale;
    const height = item.image.height * dpiScale;
    const offsetX = (item.grid.offset.x / item.image.width) * item.scale.x * width;
    const offsetY = (item.grid.offset.y / item.image.height) * item.scale.y * height;
    return buildText()
        .textType('PLAIN')
        .plainText(String(n))
        .fontSize(52)
        .scale({ x: item.scale.x, y: item.scale.y })
        .position({ x: item.position.x - offsetX, y: item.position.y - offsetY })
        .fillColor('red').strokeColor('white').strokeWidth(1).strokeOpacity(1)
        .attachedTo(item.id)
        .locked(true)
        .visible(item.visible)
        .name('Token Counter')
        .metadata({ [COUNTER]: { enabled: true } })
        .layer('NOTE')
        .disableHit(true)
        .build();
}

function cloneItem(source: Item, position: { x: number; y: number }, visible: boolean): Item {
    const copy = structuredClone(source) as Item & { id: string; lastModified: string };
    copy.id = crypto.randomUUID();
    copy.position = position;
    copy.visible = visible;
    copy.lastModified = new Date().toISOString();
    // A copy is a separate creature: don't tie it to an LSS sheet.
    delete copy.metadata[META.characterId];
    // Clash looks a unit up by this id: a copy keeping the original's id stays invisible in Clash.
    if (CLASH.id in copy.metadata) copy.metadata[CLASH.id] = copy.id;
    delete copy.attachedTo;
    return copy;
}

OBR.onReady(async () => {
    const form = document.getElementById('form') as HTMLFormElement;
    const msg = document.getElementById('msg')!;
    const field = (id: string) => document.getElementById(id) as HTMLInputElement;
    form.addEventListener('submit', async event => {
        event.preventDefault();
        const button = form.querySelector('button')!;
        button.disabled = true;
        try {
            const selection = (await OBR.player.getSelection()) ?? [];
            const [source] = selection.length === 1 ? await OBR.scene.items.getItems(selection) : [];
            if (!source || !isImage(source)) { msg.textContent = 'Выберите один жетон.'; return; }
            const count = Math.max(1, Math.min(200, Math.floor(Number(field('count').value) || 0)));
            const start = Math.max(1, Math.floor(Number(field('start').value) || 1));
            const visible = !field('hide').checked;

            const bounds = await OBR.scene.items.getItemBounds([source.id]);
            const step = Math.max(bounds.width, bounds.height) * 1.15;
            const cols = Math.ceil(Math.sqrt(count));
            const copies: Image[] = [];
            for (let i = 0; i < count; i++) {
                const x = source.position.x + step * (1 + (i % cols));
                const y = source.position.y + step * Math.floor(i / cols);
                copies.push(cloneItem(source, { x, y }, visible) as Image);
            }
            const counters = await Promise.all(copies.map((c, i) => counterFor(c, start + i)));
            // Owlbear limits how much one call can carry, so add in batches.
            for (let i = 0; i < copies.length; i += 20) {
                await OBR.scene.items.addItems(copies.slice(i, i + 20));
                await OBR.scene.items.addItems(counters.slice(i, i + 20));
                msg.textContent = `Создано ${Math.min(i + 20, count)} из ${count}…`;
            }
            msg.textContent = `Готово: ${count} копий, номера ${start}–${start + count - 1}${visible ? '' : ', скрыты'}.`;
            await OBR.notification.show(msg.textContent, 'SUCCESS');
        } catch (error) {
            console.error('[lss-obr] duplicate', error);
            msg.textContent = 'Ошибка: ' + (error instanceof Error ? error.message : JSON.stringify(error));
        } finally { button.disabled = false; }
    });
});
