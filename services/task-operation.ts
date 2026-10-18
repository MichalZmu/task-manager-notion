import { User } from '../models/User.js';
import { TaskOperation } from '../models/TaskOperation.js';
import { habiticaApplyCompletion, HabiticaRequestError, saveTaskEvent } from './habitica.js';

// Durable receipts identify retries without conflating two real scoring operations.
// A crash during an external request is ambiguous: never automatically score it again.
export async function collectCompletion(owner: string, taskId: string, completed: boolean, operationId: string) {
    const existing = await TaskOperation.findOne({ owner, operationId });
    if (existing) {
        if (existing.taskId !== taskId || existing.completed !== completed) throw new HabiticaRequestError('Identyfikator operacji jest już używany.', 409);
        if (existing.state === 'done') return existing.result;
        if (existing.state === 'confirmed') return persist(existing);
        throw new HabiticaRequestError('Nie potwierdzono poprzedniej operacji. Odśwież stan w Habitica; operacja nie będzie automatycznie ponawiana.', 409);
    }
    const account = await User.findById(owner).select('habiticaUserId').lean();
    if (!account?.habiticaUserId || await User.exists({ habiticaUserId: account.habiticaUserId, _id: { $ne: owner } }))
        throw new HabiticaRequestError('Integracja nie jest skonfigurowana jednoznacznie. Sprawdź ustawienia.', 409);
    let operation;
    try { operation = await TaskOperation.create({ owner, taskId, completed, operationId }); }
    catch (error: any) {
        if (error?.code === 11000) throw new HabiticaRequestError('Trwa inna operacja tego zadania. Odśwież stan.', 409);
        throw error;
    }
    try {
        const { result, change } = await habiticaApplyCompletion(owner, taskId, completed);
        operation.result = result;
        operation.event = change ? {
            owner, operationId, habiticaUserId: change.habiticaUserId, habiticaId: taskId,
            text: change.task.text, type: change.task.type, direction: completed ? 'up' : 'down', timestamp: change.timestamp,
        } : null;
        operation.state = 'confirmed';
        await operation.save();
        return persist(operation);
    } catch (error) {
        // No retry can establish whether a timed-out external scoring happened.
        await TaskOperation.updateOne({ _id: operation._id, state: 'pending' }, { $set: { state: 'uncertain', active: false } });
        throw error;
    }
}
async function persist(operation: any) {
    if (operation.event) await saveTaskEvent(operation.event);
    await TaskOperation.updateOne({ _id: operation._id }, { $set: { state: 'done', active: false } });
    return operation.result;
}
