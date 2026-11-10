import type { ClientSession } from 'mongoose';
import { User, type DayPriority } from '../models/User.js';
import { MyTaskCard } from '../models/MyTaskCard.js';
import { getOwnedHabiticaTodo } from './habitica.js';
import { activeCard, changeBoard, missingCard, MyTasksError } from './my-tasks.js';

const projection = 'dayPriorities habiticaUserId habiticaApiKey';

function response(account: { dayPriorities?: DayPriority[]; habiticaUserId?: string; habiticaApiKey?: string }) {
    return {
        priorities: (account.dayPriorities ?? []).map(({ source, id }) => ({ source, id })),
        habiticaConfigured: !!(account.habiticaUserId && account.habiticaApiKey),
    };
}

export async function getDayPlan(owner: string) {
    const account = await User.findById(owner).select(projection).lean();
    if (!account) throw new MyTasksError(404, 'ACCOUNT_NOT_FOUND', 'Nie znaleziono konta.');
    if (account.dayPriorities !== undefined) return response(account);

    // Initialize once from the legacy value at the time of the atomic write.
    // An explicitly empty shared list stays empty even if an older client writes again.
    const migrated = await User.findOneAndUpdate(
        { _id: owner, dayPriorities: { $exists: false } },
        [{ $set: { dayPriorities: {
            $map: {
                input: { $slice: [{ $ifNull: ['$habiticaPreferences.pinnedTaskIds', []] }, 3] },
                as: 'id',
                in: { source: 'habitica', id: '$$id' },
            },
        } } }],
        { new: true, updatePipeline: true },
    ).select(projection).lean();
    if (migrated) return response(migrated);
    const latest = await User.findById(owner).select(projection).lean();
    if (!latest) throw new MyTasksError(404, 'ACCOUNT_NOT_FOUND', 'Nie znaleziono konta.');
    return response(latest);
}

async function pin(owner: string, priority: DayPriority, session?: ClientSession, habiticaUserId?: string) {
    const updated = await User.findOneAndUpdate({
        _id: owner,
        ...(habiticaUserId ? { habiticaUserId } : {}),
        'dayPriorities.2': { $exists: false },
        dayPriorities: { $not: { $elemMatch: priority } },
    }, { $push: { dayPriorities: priority } }, { new: true, session }).select(projection).lean();
    if (updated) return response(updated);

    const current = await User.findById(owner).select(projection).session(session ?? null).lean();
    if (!current) throw new MyTasksError(404, 'ACCOUNT_NOT_FOUND', 'Nie znaleziono konta.');
    if (habiticaUserId && habiticaUserId !== current.habiticaUserId) {
        throw new MyTasksError(409, 'HABITICA_CHANGED', 'Połączenie z Habitica zmieniło się. Odśwież listę.');
    }
    if (current.dayPriorities?.some(item => item.source === priority.source && item.id === priority.id)) return response(current);
    throw new MyTasksError(409, 'PRIORITY_LIMIT', 'Możesz przypiąć maksymalnie trzy priorytety.');
}

export async function setDayPriority(owner: string, priority: DayPriority, pinned: boolean) {
    const plan = await getDayPlan(owner);
    if (!pinned) {
        const account = await User.findByIdAndUpdate(owner, {
            $pull: { dayPriorities: priority },
        }, { new: true }).select(projection).lean();
        if (!account) throw new MyTasksError(404, 'ACCOUNT_NOT_FOUND', 'Nie znaleziono konta.');
        return response(account);
    }
    if (priority.source === 'own') {
        // Archiving and pinning take the same board lock, so an archived card cannot occupy a slot.
        return changeBoard(owner, async (_board, session) => {
            if (!await MyTaskCard.exists(activeCard(owner, priority.id)).session(session)) throw missingCard();
            return pin(owner, priority, session);
        });
    }
    if (!plan.habiticaConfigured) {
        throw new MyTasksError(409, 'HABITICA_NOT_CONFIGURED', 'Najpierw połącz konto z Habitica.');
    }
    const { habiticaUserId } = await getOwnedHabiticaTodo(owner, priority.id);
    return pin(owner, priority, undefined, habiticaUserId);
}
