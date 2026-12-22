import OBR, { buildLabel, type Item, type Label } from '@owlbear-rodeo/sdk';
import { badgeTexts } from './badges';
import { clashPatch, inClash, matchCharacter } from './match';
import { META, type LiveState, type Settings } from './shared';

type Badge = { role: 'top' | 'status'; owner: string };
const badgeOf = (item: Item) => item.metadata[META.badge] as Badge | undefined;

let running: Promise<void> | undefined;
let again = false;

/** Idempotent: writes only what differs, so its own scene changes end the loop. */
export function scheduleSync(live: () => LiveState, settings: () => Settings) {
    if (running) { again = true; return running; }
    running = (async () => {
        do {
            again = false;
            try { await syncOnce(live(), settings()); } catch (error) { console.warn('[lss-obr] sync failed', error); }
        } while (again);
    })().finally(() => { running = undefined; });
    return running;
}

async function syncOnce(live: LiveState, settings: Settings) {
    if (!(await OBR.scene.isReady())) return;
    const items = await OBR.scene.items.getItems();
    const tokens = items.filter(i => i.layer === 'CHARACTER' || i.layer === 'MOUNT');
    const badges = items.filter(i => badgeOf(i));
    const known = new Set(live.roster.map(c => c.characterId));

    // 1. Auto-bind by name. An empty string means the GM unbound the token by hand: leave it.
    const bind: Record<string, string> = {};
    for (const token of tokens) {
        if (META.characterId in token.metadata) continue;
        const id = matchCharacter(token, live.roster);
        if (id) bind[token.id] = id;
    }

    // 2. Clash fields on bound tokens.
    const patches: Record<string, Record<string, unknown>> = {};
    for (const token of tokens) {
        const id = bind[token.id] ?? token.metadata[META.characterId];
        if (typeof id !== 'string' || !id || !known.has(id)) continue;
        const snapshot = live.snapshots[id];
        if (!snapshot || !inClash(token)) continue;
        const patch = clashPatch(token, snapshot);
        if (Object.keys(patch).length) patches[token.id] = patch;
    }
    const touched = [...new Set([...Object.keys(bind), ...Object.keys(patches)])];
    if (touched.length) {
        await OBR.scene.items.updateItems(touched, drafts => {
            for (const draft of drafts) {
                if (bind[draft.id]) draft.metadata[META.characterId] = bind[draft.id];
                Object.assign(draft.metadata, patches[draft.id] ?? {});
            }
        });
    }

    // 3. Badges (AC and conditions), drawn as labels attached to the token.
    const want: { owner: Item; role: Badge['role']; text: string }[] = [];
    for (const token of tokens) {
        const id = bind[token.id] ?? token.metadata[META.characterId];
        if (typeof id !== 'string' || !id || !known.has(id)) continue;
        const texts = badgeTexts(live.snapshots[id], settings);
        if (texts.ac) want.push({ owner: token, role: 'top', text: texts.ac });
        if (texts.status) want.push({ owner: token, role: 'status', text: texts.status });
    }
    const existing = new Map(badges.map(b => [`${badgeOf(b)!.owner}:${badgeOf(b)!.role}`, b as Label]));
    const keep = new Set<string>();
    const toUpdate: { id: string; text: string }[] = [];
    const toAdd: Item[] = [];
    const dpi = await OBR.scene.grid.getDpi();
    for (const w of want) {
        const key = `${w.owner.id}:${w.role}`;
        const found = existing.get(key);
        if (found && found.attachedTo === w.owner.id) {
            keep.add(found.id);
            if (found.text.plainText !== w.text) toUpdate.push({ id: found.id, text: w.text });
            continue;
        }
        toAdd.push(await buildBadge(w.owner, w.role, w.text, dpi));
    }
    const toDelete = badges.filter(b => !keep.has(b.id)).map(b => b.id);
    if (toDelete.length) await OBR.scene.items.deleteItems(toDelete);
    if (toUpdate.length) {
        const byId = new Map(toUpdate.map(u => [u.id, u.text]));
        await OBR.scene.items.updateItems<Label>([...byId.keys()], drafts => {
            for (const d of drafts) d.text.plainText = byId.get(d.id)!;
        });
    }
    if (toAdd.length) await OBR.scene.items.addItems(toAdd);
}

async function buildBadge(owner: Item, role: Badge['role'], text: string, dpi: number) {
    const bounds = await OBR.scene.items.getItemBounds([owner.id]);
    const size = Math.max(12, Math.round(dpi * 0.15));
    const label = buildLabel()
        .plainText(text)
        .fontSize(size)
        .fontWeight(600)
        .padding(Math.round(size * 0.3))
        .cornerRadius(Math.round(size * 0.5))
        .pointerWidth(0)
        .pointerHeight(0)
        .attachedTo(owner.id)
        .layer('ATTACHMENT')
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION', 'COPY'])
        .visible(owner.visible)
        .metadata({ [META.badge]: { role, owner: owner.id } satisfies Badge });
    if (role === 'top') {
        label.position({ x: bounds.center.x, y: bounds.min.y })
            .textAlign('CENTER')
            .pointerDirection('DOWN')
            .backgroundColor('#1f3a5f')
            .backgroundOpacity(0.9)
            .fillColor('#ffffff');
    } else {
        label.position({ x: bounds.center.x, y: bounds.max.y })
            .pointerDirection('UP')
            .backgroundColor('#4a1d1d')
            .backgroundOpacity(0.85)
            .fillColor('#ffffff')
            .textAlign('CENTER');
    }
    return label.build();
}

/** Manual binding from the context menu. `null` unbinds and stops auto-binding for this token. */
export async function setBinding(tokenIds: string[], characterId: string | null) {
    await OBR.scene.items.updateItems(tokenIds, drafts => {
        for (const d of drafts) d.metadata[META.characterId] = characterId ?? '';
    });
}
