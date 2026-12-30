import { taskAssignmentNotificationService } from './taskAssignmentNotification.service.js';
import { taskAssignmentEmailService } from './taskAssignmentEmail.service.js';
import { notificationService } from './notification.service.js';

/** Tell an assigned contact by WhatsApp, by email when they have an address, and on the bell when they have a login. */
export const notifyAssignedContact = async (task, contact, actor = null) => {
  await Promise.all([
    taskAssignmentNotificationService.enqueue(task, contact),
    taskAssignmentEmailService.enqueue(task, contact),
    notificationService.notifyContactLogin(task, contact, actor)
  ]);
};

export default notifyAssignedContact;
