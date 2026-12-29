export const EXT = 'app.lss-owlbear-sync';
/** Token metadata keys of this extension. */
export const META = {
    characterId: `${EXT}/characterId`,
    /** Marks attachments drawn by this extension: `{ role: 'att', owner: tokenId }`. */
    badge: `${EXT}/badge`,
    /** `true` on NPC tokens: their info is shown to the GM only. */
    gmOnly: `${EXT}/gmOnly`,
    /** `true` on tokens that got a card from the NPC library: their info comes from Clash. */
    npc: `${EXT}/npc`,
    /** `true` when the GM lets players see an NPC's name. */
    showName: `${EXT}/showName`,
} as const;
/** Room metadata: token picture → bound character, so a token keeps its sheet on every map. */
export const BINDINGS = `${EXT}/bindingsByImage`;

/** Clash! (Battle-System) keeps its values on token metadata under this prefix. */
export const CLASH = {
    member: 'com.battle-system.clash/clash',
    /** Clash finds a unit by this id; it must equal the token's own id. */
    id: 'com.battle-system.clash/clash_id',
    hp: 'com.battle-system.clash/clash_currentHP',
    hpMax: 'com.battle-system.clash/clash_maxHP',
    temp: 'com.battle-system.clash/clash_tempHP',
    ac: 'com.battle-system.clash/clash_armorClass',
    name: 'com.battle-system.clash/clash_unitName',
    initiative: 'com.battle-system.clash/clash_initiative',
} as const;

export type Hp = { current: number; max: number; temp?: number; isDying?: boolean; deathFails?: number; deathSuccesses?: number };
export type Status = { kind: 'condition' | 'effect'; id: string; name: string; icon?: string; tone?: 'buff' | 'debuff' };
export type Snapshot = {
    characterId: string; name: string; hp: Hp; ac?: number; initiative?: number;
    conditions?: string[]; statuses?: Status[]; exhaustion?: number;
};
export type RosterEntry = { characterId: string; name: string; color?: string };

/** What the background page shares with the popover and the bind menu (same origin, same storage). */
export type LiveState = {
    stream: 'idle' | 'connecting' | 'live' | 'reconnecting' | 'consent' | 'error';
    error?: string;
    roster: RosterEntry[];
    snapshots: Record<string, Snapshot | null>;
    updatedAt: number;
};
export type Settings = { clientId: string; roomName: string; sheetUrl?: string; showName?: boolean; showHp: boolean; showAc: boolean; showStatuses: boolean };

export function normalizeName(value: string) {
    return value.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
