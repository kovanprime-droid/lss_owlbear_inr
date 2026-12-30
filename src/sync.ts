import OBR, { buildText, type Item, type Text } from '@owlbear-rodeo/sdk';
import { badgeTexts } from './badges';
import { clashPatch, inClash, matchCharacter } from './match';
import { creatureMetadata, findCreature, npcSnapshot, readLibrary } from './library';
import { CLASH, META, type LiveState, type Settings } from './shared';
import { BINDINGS } from './keys';

type Badge = { role: 'att' | 'name'; owner: string; below?: boolean; sx?: number; sy?: number };
/**
 * What Clash itself writes for a new unit with no saved card. Clash draws its list row by row and
 * calls toString() on several of these (speed, HP, initiative): one missing value stops the whole list.
 */
const P = 'com.battle-system.clash/clash_';
const CLASH_DEFAULTS: Record<string, unknown> = {
    [P + 'initiative']: 0, [P + 'maxHP']: 4, [P + 'currentHP']: 4, [P + 'armorClass']: 10,
    [P + 'unitType']: 'Humanoid', [P + 'unitSize']: 'Medium', [P + 'unitDesc']: '', [P + 'alignment']: 'True Neutral',
    [P + 'strScore']: 10, [P + 'dexScore']: 10, [P + 'conScore']: 10, [P + 'intScore']: 10, [P + 'wisScore']: 10, [P + 'chaScore']: 10,
    [P + 'strSave']: 0, [P + 'dexSave']: 0, [P + 'conSave']: 0, [P + 'intSave']: 0, [P + 'wisSave']: 0, [P + 'chaSave']: 0,
    [P + 'damageVulnerabilities']: 'None.', [P + 'damageImmunities']: 'None.', [P + 'damageResistances']: 'None.', [P + 'conditionImmunities']: 'None.',
    [P + 'challengeRating']: '0', [P + 'experiencePoints']: 0,
    [P + 'standardActions']: [], [P + 'bonusActions']: [], [P + 'reactions']: [], [P + 'legendaryDesc']: '', [P + 'legendaryActions']: [],
    [P + 'specialAbilities']: [], [P + 'spellActions']: [], [P + 'spellList']: [],
    [P + 'senses']: 'No unique senses.', [P + 'skills']: 'Unskilled.', [P + 'languages']: 'No known languages.',
    [P + 'speedWalk']: 30, [P + 'speedFly']: 0, [P + 'speedClimb']: 0, [P + 'speedBurrow']: 0, [P + 'speedSwim']: 0,
};
/** Values a listed unit lacks, filled the way Clash would. */
function missingClashValues(item: Item): Record<string, unknown> {
    const m = item.metadata;
    const fix: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(CLASH_DEFAULTS)) if (m[key] == null) fix[key] = value;
    if (m[CLASH.hpMax] == null && m[CLASH.hp] != null && Number.isFinite(Number(m[CLASH.hp]))) fix[CLASH.hpMax] = Number(m[CLASH.hp]);
    if (m[CLASH.hp] == null && m[CLASH.hpMax] != null) fix[CLASH.hp] = String(m[CLASH.hpMax]);
    if (typeof m[CLASH.name] !== 'string') fix[CLASH.name] = m[CLASH.name] == null ? item.name || 'Unit' : String(m[CLASH.name]);
    if (m[P + 'ownerid'] == null) fix[P + 'ownerid'] = item.createdUserId;
    return fix;
}

/** The badge ignores the token's scale (a flipped token would mirror the text), so it is rebuilt when the size changes. */
const BEHAVIOR: ('ROTATION' | 'COPY' | 'VISIBLE' | 'SCALE')[] = ['ROTATION', 'COPY', 'VISIBLE', 'SCALE'];
const absScale = (item: Item) => ({ sx: Math.abs(item.scale.x), sy: Math.abs(item.scale.y) });
const imageUrl = (item: Item) => (item as Item & { image?: { url?: string } }).image?.url;

// Kept in this browser, not in the room: Owlbear gives all extensions of a room only 16 KB of
// room metadata together, and long picture addresses there can leave Clash without room to save.
const BINDINGS_STORE = 'lss-obr:bindingsByImage';
async function readBindings(): Promise<Record<string, string>> {
    let saved: Record<string, string> = {};
    try { saved = JSON.parse(localStorage.getItem(BINDINGS_STORE) ?? '{}'); } catch { /* start over */ }
    // Move what an earlier version put into the room metadata, and free that space.
    const room = (await OBR.room.getMetadata())[BINDINGS];
    if (room && typeof room === 'object') {
        saved = { ...(room as Record<string, string>), ...saved };
        localStorage.setItem(BINDINGS_STORE, JSON.stringify(saved));
        await OBR.room.setMetadata({ [BINDINGS]: undefined });
    }
    return saved;
}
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
    // Tokens the GM owns are NPCs: only tokens handed to a player show their info to everyone.
    const gmIds = new Set([await OBR.player.getId(), ...(await OBR.party.getPlayers()).filter(p => p.role === 'GM').map(p => p.id)]);
    const gmOnly = (token: Item) => token.metadata[META.gmOnly] === true || gmIds.has(token.createdUserId);

    // 1. Auto-bind by name. An empty string means the GM unbound the token by hand: leave it.
    const bind: Record<string, string> = {};
    const remembered = await readBindings();
    for (const token of tokens) {
        if (META.characterId in token.metadata) continue;
        const url = imageUrl(token);
        const id = (url && url in remembered ? remembered[url] : undefined) ?? matchCharacter(token, live.roster);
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
    // Clash stops drawing its whole list at the first unit without these values
    // (it calls toString() on them), so fill in whatever is missing.
    for (const token of tokens) {
        if (token.metadata[CLASH.member] !== true) continue;
        const fix = missingClashValues(token);
        if (Object.keys(fix).length) patches[token.id] = { ...(patches[token.id] ?? {}), ...fix };
    }
    // A token copied from another map keeps the old token's clash_id, and Clash then lists it
    // but doesn't draw it. Point the id back at the token itself.
    for (const token of tokens) {
        if (token.metadata[CLASH.member] === true && CLASH.id in token.metadata && token.metadata[CLASH.id] !== token.id) {
            patches[token.id] = { ...(patches[token.id] ?? {}), [CLASH.id]: token.id };
        }
    }
    // A token fresh from the asset list has no Clash values yet (Clash fills them only when its card
    // is opened). If its name matches a library creature, give it that card right away.
    const library = readLibrary();
    if (library.length) for (const token of tokens) {
        if (token.type !== 'IMAGE' || CLASH.name in token.metadata || CLASH.hpMax in token.metadata) continue;
        if (bind[token.id] || (typeof token.metadata[META.characterId] === 'string' && token.metadata[META.characterId])) continue;
        const creature = findCreature(token.name, library);
        if (creature) patches[token.id] = creatureMetadata(token, creature, false);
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
    const want: { owner: Item; role: Badge['role']; text: string; visible: boolean }[] = [];
    for (const seen of tokens) {
        const token = patches[seen.id] ? { ...seen, metadata: { ...seen.metadata, ...patches[seen.id] } } : seen;
        const id = bind[token.id] ?? token.metadata[META.characterId];
        const lss = typeof id === 'string' && !!id && known.has(id);
        // NPCs (a library card or any card saved in Clash): name and stats come from their Clash values.
        const snapshot = lss ? live.snapshots[id as string] : (token.metadata[META.npc] === true || hasClashCard(token)) ? npcSnapshot(token) : undefined;
        if (!lss && !snapshot) continue;
        // The name is shown to everyone, also on the GM's tokens.
        const name = snapshot?.name || live.roster.find(c => c.characterId === id)?.name;
        // A sheet's name is public; an NPC's only once the GM ticks "Показывать имя" on it.
        const nameShown = lss || token.metadata[META.showName] === true;
        if (settings.showName !== false && name) want.push({ owner: token, role: 'name', text: name, visible: token.visible && nameShown });
        const texts = badgeTexts(snapshot, settings);
        const text = [texts.ac, texts.status].filter(Boolean).join('\n');
        // A hidden item is drawn for the GM only. Attachments don't follow the token's visibility by themselves.
        if (text) want.push({ owner: token, role: 'att', text, visible: token.visible && !gmOnly(token) });
    }
    const existing = new Map(badges.map(b => [`${badgeOf(b)!.owner}:${badgeOf(b)!.role}`, b as Text]));
    const keep = new Set<string>();
    const toUpdate: { id: string; text: string; visible: boolean }[] = [];
    const toAdd: Item[] = [];
    for (const w of want) {
        const key = `${w.owner.id}:${w.role}`;
        const found = existing.get(key);
        const below = w.role === 'att' && want.some(o => o.owner === w.owner && o.role === 'name');
        const meta = found && (found.metadata[META.badge] as Badge);
        const size = absScale(w.owner);
        if (found && meta && found.attachedTo === w.owner.id && meta.below === below && meta.sx === size.sx && meta.sy === size.sy && found.scale.x > 0 && found.scale.y > 0) {
            keep.add(found.id);
            if (found.text.plainText !== w.text || found.visible !== w.visible || !found.disableAttachmentBehavior?.includes('SCALE')) toUpdate.push({ id: found.id, text: w.text, visible: w.visible });
            continue;
        }
        toAdd.push(await buildBadge(w.owner, w.role, w.text, w.visible, below));
    }
    const toDelete = badges.filter(b => !keep.has(b.id)).map(b => b.id);
    if (toDelete.length) await OBR.scene.items.deleteItems(toDelete);
    if (toUpdate.length) {
        const byId = new Map(toUpdate.map(u => [u.id, u]));
        await OBR.scene.items.updateItems<Text>([...byId.keys()], drafts => {
            for (const d of drafts) {
                const { text, visible } = byId.get(d.id)!;
                d.visible = visible;
                d.disableAttachmentBehavior = BEHAVIOR;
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
async function buildBadge(owner: Item, role: Badge['role'], text: string, visible: boolean, below = false) {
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
        // Info goes one line lower when the name sits right under the token.
        .position({ x: bounds.center.x - width / 2, y: bounds.max.y + fontSize * 0.15 + (below ? fontSize * LINE : 0) })
        .attachedTo(owner.id)
        // ATTACHMENT moves together with the token while it is dragged; NOTE lags behind.
        .layer('ATTACHMENT')
        .locked(true)
        .disableHit(true)
        // VISIBLE: Owlbear would show every badge for a moment when the token is revealed,
        // before this sync hides the GM-only ones again. Visibility is set here only.
        // SCALE: a token flipped by dragging its side handle must not mirror the text.
        .disableAttachmentBehavior(BEHAVIOR)
        .visible(visible)
        .metadata({ [META.badge]: { role, owner: owner.id, below, ...absScale(owner) } })
        .build();
}

/** NPC tokens: their info is drawn for the GM only. */
export async function setGmOnly(tokenIds: string[], gmOnly: boolean) {
    await OBR.scene.items.updateItems(tokenIds, drafts => {
        for (const d of drafts) d.metadata[META.gmOnly] = gmOnly;
    });
}

/** Manual binding from the context menu. `null` unbinds and stops auto-binding for this token. */
export async function setBinding(tokenIds: string[], characterId: string | null) {
    const urls: string[] = [];
    await OBR.scene.items.updateItems(tokenIds, drafts => {
        for (const d of drafts) {
            d.metadata[META.characterId] = characterId ?? '';
            const url = imageUrl(d as Item);
            if (url) urls.push(url);
        }
    });
    // Remember the choice for the picture, so the same token dragged onto another map is bound at once.
    if (!urls.length) return;
    const remembered = await readBindings();
    for (const url of urls) {
        if (characterId) remembered[url] = characterId; else delete remembered[url];
    }
    localStorage.setItem(BINDINGS_STORE, JSON.stringify(remembered));
}

/** An initiative roll from the sheet: put its total into Clash on every token bound to that character. */
export async function setInitiative(characterId: string, total: number) {
    const tokens = (await OBR.scene.items.getItems()).filter(i => i.metadata[META.characterId] === characterId && inClash(i));
    if (!tokens.length) return 0;
    await OBR.scene.items.updateItems(tokens.map(t => t.id), drafts => {
        for (const d of drafts) {
            // Keep whatever type Clash already stores there.
            d.metadata[CLASH.initiative] = typeof d.metadata[CLASH.initiative] === 'string' ? String(total) : total;
        }
    });
    return tokens.length;
}

/**
 * Like Clash's own "Add to Clash!", for every token on the scene at once. Stats saved on a token stay.
 * Clash finds a unit by clash_id, which has to be the token's own id: copied tokens keep the
 * original's id, so they are fixed here too, even when already marked as added.
 */
export async function addAllToClash() {
    const tokens = (await OBR.scene.items.getItems())
        .filter(i => i.layer === 'CHARACTER' && i.type === 'IMAGE'
            && (i.metadata[CLASH.member] !== true || i.metadata[CLASH.id] !== i.id));
    if (!tokens.length) return 0;
    const library = readLibrary();
    await OBR.scene.items.updateItems(tokens.map(t => t.id), drafts => {
        for (const d of drafts) {
            const fresh = !(CLASH.id in d.metadata);
            const creature = fresh ? findCreature(d.name, library) : undefined;
            if (creature) Object.assign(d.metadata, creatureMetadata(d, creature));
            d.metadata[CLASH.member] = true;
            d.metadata[CLASH.id] = d.id;
            Object.assign(d.metadata, missingClashValues(d as Item));
        }
    });
    return tokens.length;
}

/** A card saved in Clash for this token: it has a unit name and max HP. */
const hasClashCard = (token: Item) => CLASH.name in token.metadata && CLASH.hpMax in token.metadata;

export async function setShowName(tokenIds: string[], show: boolean) {
    await OBR.scene.items.updateItems(tokenIds, drafts => {
        for (const d of drafts) d.metadata[META.showName] = show;
    });
}
