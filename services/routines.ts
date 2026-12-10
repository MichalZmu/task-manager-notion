import { Types } from 'mongoose';
import { Routine } from '../models/Routine.js';
import { RoutineExecution } from '../models/RoutineExecution.js';
import { User } from '../models/User.js';
import type { RoutineCompleteInput, RoutineDto, RoutineHabit, RoutineInput, RoutineOrderInput, RoutineRead } from './routines-contract.js';
import { assertHabiticaAccount, completeHabiticaRoutineHabit, readHabiticaRoutines, RoutineHabitIneligibleError, RoutinesContextChangedError, RoutinesIntegrationMissingError, RoutinesUpstreamError, validateNewHabitIds } from './routines-habitica.js';

export class RoutineNotFoundError extends Error {}

function dto(record: { _id: Types.ObjectId | string; name: string; habitIds: string[] }): RoutineDto {
    return { id: String(record._id), name: record.name, habitIds: [...record.habitIds] };
}

async function userExists(owner: string): Promise<void> {
    if (!await User.exists({ _id: owner })) throw new RoutineNotFoundError('Użytkownik nie istnieje.');
}

async function validateAccountAndHabits(owner: string, input: RoutineInput): Promise<void> {
    await userExists(owner);
    await assertHabiticaAccount(owner, input.habiticaUserId);
    await validateNewHabitIds(owner, input.habiticaUserId, input.habitIds);
    await assertHabiticaAccount(owner, input.habiticaUserId);
}

export async function getRoutines(owner: string, now = new Date()): Promise<RoutineRead> {
    const user = await User.findById(owner).select('habiticaUserId');
    if (!user) throw new RoutineNotFoundError('Użytkownik nie istnieje.');
    const remote = await readHabiticaRoutines(owner, now);
    const accountId = remote.integration.habiticaUserId;
    const routines = accountId ? await Routine.find({ owner, habiticaUserId: accountId }).sort({ createdAt: 1, _id: 1 }).lean() : [];
    const current = await User.findById(owner).select('habiticaUserId routineOrders');
    if (!current || (remote.integration.configured && current.habiticaUserId !== accountId)) {
        throw new RoutinesContextChangedError('Habitica account changed during the request.');
    }
    if (!remote.integration.configured) return { ...remote, routines: [] };
    const order = current.routineOrders?.get(accountId!) ?? [];
    const ranks = new Map(order.map((id, index) => [id, index]));
    routines.sort((a, b) => (ranks.get(String(a._id)) ?? order.length) - (ranks.get(String(b._id)) ?? order.length));
    const habits = [...remote.habits];
    if (remote.day) {
        const executions = await RoutineExecution.find({ owner, habiticaUserId: accountId, dayId: remote.day.id }).lean();
        const byId = new Map(executions.map(item => [item.habitId, item]));
        for (const habit of habits) {
            const execution = byId.get(habit.id);
            if (!execution) continue;
            if (habit.state === 'done' && execution.state !== 'done') {
                await RoutineExecution.updateOne({ _id: execution._id }, { $set: { state: 'done' } });
                habit.state = 'done';
            } else if (execution.state !== 'done' && habit.state !== 'done') {
                (habit as RoutineHabit).state = execution.state;
            }
        }
    }
    const seen = new Set(habits.map(habit => habit.id));
    for (const routine of routines) for (const id of routine.habitIds) {
        if (!seen.has(id)) {
            seen.add(id);
            habits.push({ id, text: 'Niedostępny nawyk', available: false, state: 'open' });
        }
    }
    return { ...remote, habits, routines: routines.map(dto) };
}

export class RoutineCompletionConflictError extends Error {}

export async function reorderRoutines(owner: string, input: RoutineOrderInput): Promise<{ routineIds: string[] }> {
    await userExists(owner);
    await assertHabiticaAccount(owner, input.habiticaUserId);
    const routines = await Routine.find({ owner, habiticaUserId: input.habiticaUserId }).select('_id').lean();
    const ids = new Set(routines.map(item => String(item._id)));
    if (input.routineIds.length !== ids.size || input.routineIds.some(id => !ids.has(id))) {
        throw new RoutinesContextChangedError('Lista rutyn zmieniła się. Odśwież rutyny i spróbuj ponownie.');
    }
    const saved = await User.updateOne({ _id: owner, habiticaUserId: input.habiticaUserId }, {
        $set: { [`routineOrders.${input.habiticaUserId}`]: input.routineIds },
    }, { runValidators: true });
    if (saved.matchedCount !== 1) throw new RoutinesContextChangedError('Konto Habitica uległo zmianie.');
    return { routineIds: [...input.routineIds] };
}

export async function completeRoutineHabit(owner: string, habitId: string, input: RoutineCompleteInput, now = new Date(), clock: () => Date = () => new Date()): Promise<{ habit: RoutineHabit; day: NonNullable<RoutineRead['day']> }> {
    await RoutineExecution.createIndexes();
    await assertHabiticaAccount(owner, input.habiticaUserId);
    const current = await readHabiticaRoutines(owner, now);
    if (!current.day || current.day.id !== input.dayId) throw new RoutinesContextChangedError('Dzień Habitica zmienił się. Odśwież rutyny.');
    if (!current.habits.some(item => item.id === habitId)) throw new RoutineHabitIneligibleError('Nawyk nie jest dostępny.');
    if (!await Routine.exists({ owner, habiticaUserId: input.habiticaUserId, habitIds: habitId })) {
        throw new RoutineHabitIneligibleError('Nawyk nie jest przypisany do rutyny.');
    }
    const scope = { owner, habiticaUserId: input.habiticaUserId, habitId, dayId: input.dayId };
    let lock = await RoutineExecution.findOne(scope).lean();
    let created = false;
    if (!lock) {
        try {
            lock = await RoutineExecution.create({ ...scope, operationIds: [input.operationId], state: 'pending' });
            created = true;
        } catch (error) {
            if (!(error && typeof error === 'object' && 'code' in error && error.code === 11000)) throw error;
            lock = await RoutineExecution.findOne(scope).lean();
            if (!lock) throw new RoutineCompletionConflictError('Identyfikator operacji został już wykorzystany.');
        }
    }
    if (!lock) throw new RoutineCompletionConflictError('Nie udało się zarezerwować wykonania.');
    if (!lock.operationIds.includes(input.operationId)) {
        try { await RoutineExecution.updateOne({ _id: lock._id }, { $addToSet: { operationIds: input.operationId } }); }
        catch (error) { if (error && typeof error === 'object' && 'code' in error && error.code === 11000) throw new RoutineCompletionConflictError('Identyfikator operacji został już wykorzystany.'); throw error; }
    }
    if (!created || lock.state !== 'pending') {
        const latest = await RoutineExecution.findOne(scope).lean();
        const habit = current.habits.find(item => item.id === habitId)!;
        return { habit: { ...habit, state: latest?.state ?? 'pending' }, day: current.day };
    }
    let outcome: 'done' | 'uncertain';
    try {
        // Recheck account, day, assignment, habit ownership/type/eligibility and history under the durable unique claim.
        await assertHabiticaAccount(owner, input.habiticaUserId);
        if (!await Routine.exists({ owner, habiticaUserId: input.habiticaUserId, habitIds: habitId })) throw new RoutineHabitIneligibleError('Nawyk nie jest przypisany do rutyny.');
        outcome = await completeHabiticaRoutineHabit(owner, input.habiticaUserId, habitId, input.dayId, now, clock);
    } catch (error) {
        // Pre-score validation/upstream errors are safe to release. The Habitica adapter handles all post-send ambiguity as uncertain.
        await RoutineExecution.deleteOne({ _id: lock._id, state: 'pending' });
        throw error;
    }
    await RoutineExecution.updateOne({ _id: lock._id }, { $set: { state: outcome } });
    const latest = await RoutineExecution.findOne(scope).lean();
    const habit = current.habits.find(item => item.id === habitId)!;
    return { habit: { ...habit, state: latest?.state ?? 'uncertain' }, day: current.day };
}

export async function createRoutine(owner: string, input: RoutineInput): Promise<{ routine: RoutineDto }> {
    await validateAccountAndHabits(owner, input);
    const created = await Routine.create({ owner, habiticaUserId: input.habiticaUserId, name: input.name, habitIds: input.habitIds });
    await assertHabiticaAccount(owner, input.habiticaUserId);
    return { routine: dto(created) };
}

export async function updateRoutine(owner: string, routineId: string, input: RoutineInput): Promise<{ routine: RoutineDto }> {
    await userExists(owner);
    await assertHabiticaAccount(owner, input.habiticaUserId);
    const existing = await Routine.findOne({ _id: routineId, owner, habiticaUserId: input.habiticaUserId }).lean();
    if (!existing) throw new RoutineNotFoundError('Rutyna nie istnieje.');
    const newIds = input.habitIds.filter(id => !existing.habitIds.includes(id));
    await validateNewHabitIds(owner, input.habiticaUserId, newIds);
    await assertHabiticaAccount(owner, input.habiticaUserId);
    const updated = await Routine.findOneAndUpdate(
        { _id: routineId, owner, habiticaUserId: input.habiticaUserId },
        { $set: { name: input.name, habitIds: input.habitIds } }, { new: true, runValidators: true },
    );
    if (!updated) throw new RoutineNotFoundError('Rutyna nie istnieje.');
    await assertHabiticaAccount(owner, input.habiticaUserId);
    return { routine: dto(updated) };
}

export async function deleteRoutine(owner: string, routineId: string, habiticaUserId: string): Promise<{ deleted: true }> {
    await userExists(owner);
    await assertHabiticaAccount(owner, habiticaUserId);
    const deleted = await Routine.findOneAndDelete({ _id: routineId, owner, habiticaUserId });
    if (!deleted) throw new RoutineNotFoundError('Rutyna nie istnieje.');
    await assertHabiticaAccount(owner, habiticaUserId);
    return { deleted: true };
}

export { RoutinesIntegrationMissingError, RoutinesUpstreamError };
