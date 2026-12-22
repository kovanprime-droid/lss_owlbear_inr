import type { Settings, Snapshot, Status } from './keys';

/** D&D 5e condition codes (as LSS sends them in `statuses[].id`) to a short icon. */
const ICONS: Record<string, string> = {
    blinded: '🙈', charmed: '💘', deafened: '🔇', frightened: '😱', grappled: '🤼',
    incapacitated: '💫', invisible: '👻', paralyzed: '⚡', petrified: '🗿', poisoned: '🤢',
    prone: '🛌', restrained: '⛓️', stunned: '😵', unconscious: '💤', exhaustion: '🥱',
    concentration: '🎯', concentrating: '🎯',
};

function statusList(snapshot: Snapshot): { icon: string; name: string }[] {
    const out: { icon: string; name: string }[] = [];
    const statuses: Status[] | undefined = snapshot.statuses;
    if (statuses?.length) {
        for (const status of statuses) {
            if (status.id === 'exhaustion' && snapshot.exhaustion) continue;
            out.push({ icon: ICONS[status.id] ?? (status.tone === 'buff' ? '✨' : '•'), name: status.name });
        }
    } else {
        for (const name of snapshot.conditions ?? []) out.push({ icon: '•', name });
    }
    if (snapshot.exhaustion) out.push({ icon: ICONS.exhaustion, name: `Истощение ${snapshot.exhaustion}` });
    return out;
}

/** Text for the badges over a token. `undefined` means: no badge. */
export function badgeTexts(snapshot: Snapshot | null | undefined, settings: Settings) {
    if (!snapshot) return { ac: undefined, status: undefined };
    const top: string[] = [];
    const hp = snapshot.hp;
    if (settings.showHp && hp && Number.isFinite(hp.current) && Number.isFinite(hp.max)) top.push(`❤ ${hp.current}/${hp.max}`);
    if ((settings.showHp || settings.showAc) && hp?.temp) top.push(`✚${hp.temp}`);
    if (settings.showAc && typeof snapshot.ac === 'number') top.push(`🛡 ${snapshot.ac}`);
    const ac = top.length ? top.join('  ') : undefined;
    let status: string | undefined;
    if (settings.showStatuses) {
        const parts = statusList(snapshot).map(s => `${s.icon} ${s.name}`);
        if (hp?.isDying || (hp && hp.current <= 0)) {
            parts.unshift(`💀 При смерти ✔${hp.deathSuccesses ?? 0} ✖${hp.deathFails ?? 0}`);
        }
        if (parts.length) {
            // Two per line keeps the label narrow under a 1x1 token.
            const lines: string[] = [];
            for (let i = 0; i < parts.length; i += 2) lines.push(parts.slice(i, i + 2).join('   '));
            status = lines.join('\n');
        }
    }
    return { ac, status };
}
