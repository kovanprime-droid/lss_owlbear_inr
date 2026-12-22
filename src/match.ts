import type { Item } from '@owlbear-rodeo/sdk';
import { CLASH, normalizeName, type LiveState, type Snapshot } from './keys';

const isImage = (item: Item): item is Item & { text?: { plainText?: string } } => item.type === 'IMAGE';

/** Names a token is known by: its name, its label text and the name Clash lists it under. */
export function tokenNames(item: Item) {
    const names = new Set<string>();
    if (item.name) names.add(normalizeName(item.name));
    if (isImage(item) && item.text?.plainText) names.add(normalizeName(item.text.plainText));
    const clashName = item.metadata[CLASH.name];
    if (typeof clashName === 'string' && clashName) names.add(normalizeName(clashName));
    names.delete('');
    return names;
}

/** Exact name, or the first word of the LSS name ("Хольм" for "Хольм Железобок"), when it is unique. */
export function matchCharacter(item: Item, roster: LiveState['roster']) {
    const names = tokenNames(item);
    const exact = roster.filter(c => names.has(normalizeName(c.name)));
    if (exact.length === 1) return exact[0].characterId;
    if (exact.length > 1) return undefined;
    const first = roster.filter(c => names.has(normalizeName(c.name).split(' ')[0]));
    return first.length === 1 ? first[0].characterId : undefined;
}

export const inClash = (item: Item) => Boolean(item.metadata[CLASH.member]) || CLASH.hp in item.metadata || CLASH.hpMax in item.metadata;

/** Clash keeps current and temp HP as strings and max HP and AC as numbers. */
export function clashPatch(item: Item, snapshot: Snapshot) {
    const patch: Record<string, unknown> = {};
    const m = item.metadata;
    const hp = snapshot.hp;
    if (hp && Number.isFinite(hp.current) && m[CLASH.hp] !== String(hp.current)) patch[CLASH.hp] = String(hp.current);
    if (hp && Number.isFinite(hp.max) && m[CLASH.hpMax] !== hp.max) patch[CLASH.hpMax] = hp.max;
    // Clash only creates this key once its temp HP column is used, so write it regardless.
    if (hp) {
        const temp = String(hp.temp ?? 0);
        if (m[CLASH.temp] !== temp && !(temp === '0' && !(CLASH.temp in m))) patch[CLASH.temp] = temp;
    }
    if (typeof snapshot.ac === 'number' && m[CLASH.ac] !== snapshot.ac) patch[CLASH.ac] = snapshot.ac;
    return patch;
}


/** The roll event does not name the roll kind in a fixed field, so look for "initiative" anywhere but the numbers. */
export function initiativeRoll(data: unknown): { characterId: string; total: number } | undefined {
    const value = data as { characterId?: unknown; roll?: { record?: { total?: unknown } } } | undefined;
    const total = value?.roll?.record?.total;
    if (typeof value?.characterId !== 'string' || typeof total !== 'number' || !Number.isFinite(total)) return;
    const { record: _record, ...rest } = value.roll as Record<string, unknown>;
    const text = JSON.stringify(rest).toLowerCase();
    return /initiative|инициатив/.test(text) ? { characterId: value.characterId, total } : undefined;
}

