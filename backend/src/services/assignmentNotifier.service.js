import { taskAssignmentNotificationService } from './taskAssignmentNotification.service.js';
import { taskAssignmentEmailService } from './taskAssignmentEmail.service.js';

/** Tell an assigned contact about their task by WhatsApp and, when they have an address, by email. */
export const notifyAssignedContact = async (task, contact) => {
  await Promise.all([
    taskAssignmentNotificationService.enqueue(task, contact),
    taskAssignmentEmailService.enqueue(task, contact)
  ]);
};

export default notifyAssignedContact;
