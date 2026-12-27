import { describe, expect, it } from 'vitest';
import { badgeTexts } from '../src/badges';
import { CLASH, type Settings, type Snapshot } from '../src/keys';
import { clashPatch, initiativeRoll, matchCharacter } from '../src/match';

const settings: Settings = { clientId: 'x', roomName: 'r', showHp: true, showAc: true, showStatuses: true };
// Trimmed from the LSS docs example (reference/characters).
const mira: Snapshot = { characterId: '654000000000000000000002', name: 'Мира Янтарная',
    hp: { current: 16, max: 20, temp: 0, isDying: false, deathFails: 0, deathSuccesses: 0 }, ac: 16,
    conditions: [], statuses: [], exhaustion: 0 };
const token = (name: string, metadata: Record<string, unknown> = {}) =>
    ({ id: 't1', type: 'IMAGE', name, layer: 'CHARACTER', metadata, text: { plainText: '' } }) as never;
const roster = [
    { characterId: 'a', name: 'Хольм Железобок' },
    { characterId: 'b', name: 'Эдит' },
    { characterId: 'c', name: 'Мира Янтарная' },
];

describe('matchCharacter', () => {
    it('matches exact names, ignoring case and ё', () => expect(matchCharacter(token('эдит'), roster)).toBe('b'));
    it('matches the first word of the LSS name', () => expect(matchCharacter(token('Хольм'), roster)).toBe('a'));
    it('uses the Clash unit name', () => expect(matchCharacter(token('Token 3', { [CLASH.name]: 'Мира Янтарная' }), roster)).toBe('c'));
    it('does not guess between two candidates', () =>
        expect(matchCharacter(token('Хольм'), [...roster, { characterId: 'd', name: 'Хольм Второй' }])).toBeUndefined());
});

describe('clashPatch', () => {
    it('writes current HP as a string and the rest as numbers', () => {
        expect(clashPatch(token('Мира', { [CLASH.hp]: '4', [CLASH.hpMax]: 20 }), mira))
            .toEqual({ [CLASH.hp]: '16', [CLASH.ac]: 16 });
    });
    it('writes nothing when Clash already agrees', () => {
        expect(clashPatch(token('Мира', { [CLASH.hp]: '16', [CLASH.hpMax]: 20, [CLASH.ac]: 16 }), mira)).toEqual({});
    });
    it('writes temp HP even before Clash created its column, but not a needless zero', () => {
        const withTemp = { ...mira, hp: { ...mira.hp, temp: 5 } };
        expect(clashPatch(token('Мира', { [CLASH.hp]: '16', [CLASH.hpMax]: 20, [CLASH.ac]: 16 }), withTemp)).toEqual({ [CLASH.temp]: '5' });
        expect(clashPatch(token('Мира', { [CLASH.hp]: '16', [CLASH.hpMax]: 20, [CLASH.ac]: 16 }), mira)).toEqual({});
        expect(clashPatch(token('Мира', { [CLASH.hp]: '16', [CLASH.hpMax]: 20, [CLASH.ac]: 16, [CLASH.temp]: '0' }), withTemp))
            .toEqual({ [CLASH.temp]: '5' });
    });
});

describe('badgeTexts', () => {
    it('shows AC and no status badge for a healthy character', () =>
        expect(badgeTexts(mira, settings)).toEqual({ ac: '❤ 16/20  🛡 16', status: undefined }));
    it('adds temp HP between HP and AC', () =>
        expect(badgeTexts({ ...mira, hp: { ...mira.hp, temp: 5 } }, settings).ac).toBe('❤ 16/20  ✚5  🛡 16'));
    it('lists conditions with icons, two per line, and exhaustion once', () => {
        const s = { ...mira, exhaustion: 2, statuses: [
            { kind: 'condition', id: 'prone', name: 'Лежит' },
            { kind: 'condition', id: 'poisoned', name: 'Отравлен' },
            { kind: 'condition', id: 'exhaustion', name: 'Истощение' },
        ] } as Snapshot;
        expect(badgeTexts(s, settings).status).toBe('🛌 Лежит   🤢 Отравлен\n🥱 Истощение 2');
    });
    it('marks a dying character with death saves', () => {
        const s = { ...mira, hp: { current: 0, max: 20, isDying: true, deathSuccesses: 1, deathFails: 2 } };
        expect(badgeTexts(s, settings).status).toBe('💀 При смерти ✔1 ✖2');
    });
    it('respects the toggles', () =>
        expect(badgeTexts(mira, { ...settings, showHp: false, showAc: false })).toEqual({ ac: undefined, status: undefined }));
});

describe('initiativeRoll', () => {
    it('takes the total of a roll titled as initiative', () => {
        expect(initiativeRoll({ id: 'r', characterId: 'c', roll: { record: { notation: '1d20+3', total: 17 }, display: { title: 'Инициатива' } } }))
            .toEqual({ characterId: 'c', total: 17 });
        expect(initiativeRoll({ characterId: 'c', roll: { record: { total: 9 }, source: { kind: 'initiative.roll' } } }))
            .toEqual({ characterId: 'c', total: 9 });
    });
    it('ignores other rolls', () => {
        expect(initiativeRoll({ characterId: 'c', roll: { record: { notation: '1d20+5', total: 12 }, display: { title: 'Атака' } } })).toBeUndefined();
    });
});

import { diffCoins, formatCoins } from '../src/coins';
describe('coins', () => {
    it('reports spending and income by coin kind', () => {
        expect(diffCoins({ gp: 25, sp: 3, total: 25.3 }, { gp: 10, sp: 8, total: 10.8 })).toEqual({ delta: { gp: -15, sp: 5 }, total: -14.5 });
        expect(diffCoins({ gp: 5 }, { gp: 5 })).toBeUndefined();
        expect(formatCoins({ sp: 5, gp: -15 }, true)).toBe('-15 зм, +5 см');
    });
});
