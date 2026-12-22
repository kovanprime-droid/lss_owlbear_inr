import OBR, { type Item } from '@owlbear-rodeo/sdk';
import { CLASH, META, normalizeName, type Snapshot } from './keys';

/** A creature card in the shape of Clash's "Import Custom JSON". */
export type Creature = Record<string, unknown> & { unitName: string; maxHP: number };

const KEY = 'lss-obr:library';
const NS = 'com.battle-system.clash/';
/** Clash names two metadata keys differently from its JSON fields. */
const RENAMED: Record<string, string> = { legendaryDescription: 'clash_legendaryDesc', ownerId: 'clash_ownerid' };

export function readLibrary(): Creature[] {
    try {
        const value = JSON.parse(localStorage.getItem(KEY) ?? '[]');
        return Array.isArray(value) ? value : [];
    } catch { return []; }
}

export function writeLibrary(creatures: Creature[]) {
    localStorage.setItem(KEY, JSON.stringify(creatures));
}

/** Accepts one card or a list; keeps only entries that look like cards. */
export function parseLibrary(text: string): Creature[] {
    const value = JSON.parse(text);
    const list = Array.isArray(value) ? value : [value];
    return list.filter((c): c is Creature => c && typeof c.unitName === 'string' && typeof c.maxHP === 'number');
}

export function findCreature(name: string, library = readLibrary()) {
    const n = normalizeName(name);
    return library.find(c => normalizeName(c.unitName) === n);
}

/** A token name the GM chose (not an image file name left by upload). Players see this one. */
export function shownName(item: Item): string | undefined {
    const name = item.name?.trim();
    if (!name || /\.(png|jpe?g|webp|gif)\b|\btoken\b|^\d{3,}/i.test(name)) return undefined;
    return name;
}

/** What Clash itself writes onto a token when a unit joins it with this card. */
export function creatureMetadata(item: Item, creature: Creature, join = true): Record<string, unknown> {
    const meta: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(creature)) {
        if (field === 'dataSlug') continue;
        meta[NS + (RENAMED[field] ?? 'clash_' + field)] = value;
    }
    // Joining the initiative list is the GM's call: only "Add all to Clash" does it.
    if (join) meta[CLASH.member] = true;
    // Keep the GM's cover name ("Жуткая тварь") as the unit name, as Clash's own "Add to Clash!" does:
    // players can see it, and the real name would send them to the bestiary. The real name stays
    // in the card's description.
    const cover = shownName(item);
    if (cover) meta[CLASH.name] = cover;
    meta[CLASH.id] = item.id;
    meta[CLASH.hp] = creature.maxHP;
    meta[CLASH.hpMax] = creature.maxHP;
    meta[NS + 'clash_isMonster'] = true;
    meta[META.npc] = true;
    meta[NS + 'clash_ownerid'] ??= item.createdUserId;
    if (!(CLASH.initiative in item.metadata)) meta[CLASH.initiative] = 0;
    return meta;
}

export async function applyCreature(itemIds: string[], creature: Creature) {
    await OBR.scene.items.updateItems(itemIds, drafts => {
        for (const d of drafts) Object.assign(d.metadata, creatureMetadata(d, creature, false));
    });
}

/** An NPC's badge data, read live from its Clash values (the GM changes HP in Clash). */
export function npcSnapshot(item: Item): Snapshot | undefined {
    const m = item.metadata;
    const n = (v: unknown) => (v === '' || v === undefined || v === null ? 0 : Number(v));
    const current = n(m[CLASH.hp]), max = n(m[CLASH.hpMax]);
    if (!Number.isFinite(current) || !Number.isFinite(max)) return;
    const temp = n(m[CLASH.temp]);
    const ac = n(m[CLASH.ac]);
    return {
        characterId: item.id,
        // Players see the token's own name: the GM gives NPCs cover names.
        name: shownName(item) ?? String(m[CLASH.name] ?? item.name),
        hp: { current, max, temp: Number.isFinite(temp) ? temp : 0 },
        ac: Number.isFinite(ac) ? ac : undefined,
    };
}
