import OBR, { buildText, type Item, type Text } from '@owlbear-rodeo/sdk';
import { badgeTexts } from './badges';
import { clashPatch, inClash, matchCharacter } from './match';
import { META, type LiveState, type Settings } from './shared';

type Badge = { role: 'under'; owner: string };
const badgeOf = (item: Item) => item.metadata[META.badge] as Badge | undefined;

let running: Promise<void> | undefined;
let again = false;

/** Idempotent: writes only what differs, so its own scene changes end the loop. */
export function scheduleSync(live: () => LiveState, settings: () => Settings) {
    if (running) { again = true; return running; }
    running = (async () => {
        do {
            again = false;
            try {
                await syncOnce(live(), settings());
                localStorage.removeItem('lss-obr:syncError');
            } catch (error) {
                console.warn('[lss-obr] sync failed', error);
                const e = error as { message?: string; error?: { message?: string } } | undefined;
                localStorage.setItem('lss-obr:syncError', String(e?.message ?? e?.error?.message ?? JSON.stringify(error)));
            }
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
        const text = [texts.ac, texts.status].filter(Boolean).join('\n');
        if (text) want.push({ owner: token, role: 'under', text });
    }
    const existing = new Map(badges.map(b => [`${badgeOf(b)!.owner}:${badgeOf(b)!.role}`, b as Text]));
    const keep = new Set<string>();
    const toUpdate: { id: string; text: string }[] = [];
    const toAdd: Item[] = [];
    for (const w of want) {
        const key = `${w.owner.id}:${w.role}`;
        const found = existing.get(key);
        if (found && found.attachedTo === w.owner.id) {
            keep.add(found.id);
            if (found.text.plainText !== w.text) toUpdate.push({ id: found.id, text: w.text });
            continue;
        }
        toAdd.push(await buildBadge(w.owner, w.role, w.text));
    }
    const toDelete = badges.filter(b => !keep.has(b.id)).map(b => b.id);
    if (toDelete.length) await OBR.scene.items.deleteItems(toDelete);
    if (toUpdate.length) {
        const byId = new Map(toUpdate.map(u => [u.id, u.text]));
        await OBR.scene.items.updateItems<Text>([...byId.keys()], drafts => {
            for (const d of drafts) {
                const text = byId.get(d.id)!;
                d.text.plainText = text;
                d.text.type = 'PLAIN';
                if (typeof d.text.height === 'number') d.text.height = textHeight(text, d.text.style.fontSize);
            }
        });
    }
    if (toAdd.length) await OBR.scene.items.addItems(toAdd);
}

const LINE = 1.25;
const textHeight = (text: string, fontSize: number) => Math.ceil(text.split('\n').length * fontSize * LINE + fontSize * 0.4);

/**
 * A text item under the token. Unlike labels, text scales with the map, so it stays
 * in proportion to the token at any zoom. Above the token is left free for other extensions.
 */
async function buildBadge(owner: Item, role: Badge['role'], text: string) {
    const bounds = await OBR.scene.items.getItemBounds([owner.id]);
    const tokenWidth = Math.max(1, bounds.width);
    const fontSize = Math.max(6, Math.round(tokenWidth * 0.17));
    const width = Math.round(tokenWidth * 3.2);
    return buildText()
        .textType('PLAIN') // the builder defaults to an empty rich text
        .plainText(text)
        .width(width)
        .height(textHeight(text, fontSize))
        .fontSize(fontSize)
        .fontWeight(700)
        .lineHeight(LINE)
        .textAlign('CENTER')
        .textAlignVertical('TOP')
        .fillColor('#ffffff')
        .strokeColor('#000000')
        .strokeOpacity(0.9)
        .strokeWidth(Math.max(1, Math.round(fontSize * 0.18)))
        .padding(0)
        .position({ x: bounds.center.x - width / 2, y: bounds.max.y + fontSize * 0.15 })
        .attachedTo(owner.id)
        // Text on the ATTACHMENT layer isn't drawn; NOTE is where Token Counter puts its numbers too.
        .layer('NOTE')
        .locked(true)
        .disableHit(true)
        .disableAttachmentBehavior(['ROTATION', 'COPY'])
        .visible(owner.visible)
        .metadata({ [META.badge]: { role, owner: owner.id } satisfies Badge })
        .build();
}

/** Manual binding from the context menu. `null` unbinds and stops auto-binding for this token. */
export async function setBinding(tokenIds: string[], characterId: string | null) {
    await OBR.scene.items.updateItems(tokenIds, drafts => {
        for (const d of drafts) d.metadata[META.characterId] = characterId ?? '';
    });
}
