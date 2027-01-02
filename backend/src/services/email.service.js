import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

let transporter = null;
let transportConnected = false;
let activeTransportType = null; // 'smtp-app-password' | 'oauth2' | null

/**
 * Priority 1 — Gmail App Password (SMTP_USER + SMTP_PASS, not a placeholder).
 * Priority 2 — Google OAuth2 (fallback if App Password not set or fails).
 *
 * Verification is always non-fatal: a failed verify() logs an error and marks
 * transportConnected = false, but never throws or crashes the server.
 */
const initEmailTransporter = () => {
  if (env.EMAIL.isSmtpAppPasswordConfigured) {
    // ── Priority 1: Gmail App Password via standard SMTP ─────────────────────
    transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: env.EMAIL.user,
        pass: env.EMAIL.pass
      }
    });
    activeTransportType = 'smtp-app-password';
    logger.info('[EMAIL] Transport initialised via Gmail SMTP App Password.');
  } else if (env.EMAIL.isOAuthConfigured) {
    // ── Priority 2: Google OAuth2 ─────────────────────────────────────────────
    transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        type: 'OAuth2',
        user: env.EMAIL.emailUser,
        clientId: env.EMAIL.oauthClientId,
        clientSecret: env.EMAIL.oauthClientSecret,
        refreshToken: env.EMAIL.oauthRefreshToken
      }
    });
    activeTransportType = 'oauth2';
    logger.info('[EMAIL] Transport initialised via Google OAuth2.');
  } else {
    logger.warn('[EMAIL] No valid email credentials found. Email delivery is disabled.');
    return;
  }

  // Verify the connection without crashing the server on failure
  transporter.verify()
    .then(() => {
      transportConnected = true;
      logger.info(`[EMAIL] Email server ready to send messages (${activeTransportType}).`);
    })
    .catch((err) => {
      transportConnected = false;
      logger.error(`[EMAIL] Email transport verification failed (${activeTransportType}): ${err.message}`);
      logger.warn('[EMAIL] Email delivery is disabled until credentials are corrected and the server restarted.');
    });
};

initEmailTransporter();


/**
 * Base email layout wrapper with professional PixxTechnologiees branding
 */
const wrapInEmailLayout = (title, contentHtml) => `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 24px; color: #0f172a; }
    .email-container { max-width: 580px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; }
    .email-header { background: #0f172a; padding: 20px 24px; color: #ffffff; font-size: 18px; font-weight: 700; }
    .email-header span { color: #38bdf8; }
    .email-body { padding: 24px; line-height: 1.6; }
    .task-badge { display: inline-block; background: #e0f2fe; color: #0284c7; padding: 2px 8px; border-radius: 4px; font-weight: 700; font-size: 12px; margin-bottom: 8px; }
    .btn { display: inline-block; background: #2563eb; color: #ffffff !important; padding: 10px 20px; border-radius: 6px; text-decoration: none; font-weight: 600; margin-top: 16px; }
    .email-footer { background: #f1f5f9; padding: 16px 24px; font-size: 12px; color: #64748b; border-top: 1px solid #e2e8f0; text-align: center; }
  </style>
</head>
<body>
  <div class="email-container">
    <div class="email-header">
      Task Manager <span style="font-size: 13px; font-weight: normal; opacity: 0.85; display: block; margin-top: 2px;">by PixxTechnologies</span>
    </div>
    <div class="email-body">
      ${contentHtml}
    </div>
    <div class="email-footer">
      This is an automated operational notification from Task Manager by PixxTechnologies.<br>
      You can manage your notification preferences in your account settings.
    </div>
  </div>
</body>
</html>
`;

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);

const placeholderEmailDomains = new Set([
  'pixxtechnologiees.com',
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'invalid',
  'localhost'
]);

const isPlaceholderEmail = (email) => {
  if (typeof email !== 'string') return true;
  const normalized = email.trim().toLowerCase();
  const separator = normalized.lastIndexOf('@');
  if (separator <= 0 || separator === normalized.length - 1) return true;

  const localPart = normalized.slice(0, separator);
  const domain = normalized.slice(separator + 1);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) return true;
  return placeholderEmailDomains.has(domain) ||
    /\.(example|test|invalid|localhost)$/.test(domain) ||
    /^(test|dummy|placeholder|example)([+._-]|$)/.test(localPart);
};

export const resolveEmailRecipient = (to) => {
  const recipient = typeof to === 'string' ? to.trim() : '';
  const fallbackRecipient = env.EMAIL.emailUser.trim();
  const recipientNeedsFallback = isPlaceholderEmail(recipient);

  if (!recipientNeedsFallback) return recipient;
  if (!fallbackRecipient || isPlaceholderEmail(fallbackRecipient)) {
    throw new Error('Email recipient is missing or a placeholder, and EMAIL_USER is not a valid fallback address.');
  }

  logger.info('[EMAIL_RECIPIENT_FALLBACK] Redirecting placeholder or invalid task recipient to EMAIL_USER.');
  return fallbackRecipient;
};

export const sendTaskNotificationEmail = async ({ to, subject, htmlContent, textContent }) => {
  if (process.env.NODE_ENV === 'test') {
    logger.info('[EMAIL_TEST_MODE] Delivery suppressed in test environment.');
    return { success: true, messageId: '<test-email-suppressed>' };
  }
  if (!emailService.isConfigured()) {
    logger.info(`[EMAIL_SUPPRESSED] Email transport unconfigured. Email not sent to ${to}: "${subject}"`);
    return { success: false, reason: 'unconfigured' };
  }

  const recipient = resolveEmailRecipient(to);
  logger.info(`[EMAIL_ATTEMPT] Sending email to ${recipient}: "${subject}"`);
  try {
    const info = await transporter.sendMail({
      from: env.EMAIL.from,
      to: recipient,
      subject,
      html: htmlContent,
      text: textContent
    });

    logger.info(`[EMAIL_SENT] Email delivered to ${recipient}.`, { messageId: info.messageId });
    return { success: true, messageId: info.messageId };
  } catch (error) {
    logger.error(`[EMAIL_FAILED] Email delivery to ${recipient} failed: ${error.message}`);
    throw error;
  }
};

const accountMail = ({ subject, lines, button, url, note }) => ({
  subject,
  text: [...lines, `${button}: ${url}`, note].join('\n\n'),
  html: wrapInEmailLayout(
    escapeHtml(subject),
    `${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}
      <a href="${escapeHtml(url)}" class="btn">${escapeHtml(button)}</a>
      <p>${escapeHtml(note)}</p>`
  )
});

const taskAlert = ({ subject, heading, line, quote, taskKey, actionUrl }) => {
  const cleanSubject = subject.replace(/[\r\n]+/g, ' ');
  return {
    subject: cleanSubject,
    text: [line, ...(quote ? [`"${quote}"`] : []), `Task: ${taskKey}`, ...(actionUrl ? [`Open task: ${actionUrl}`] : [])].join('\n\n'),
    html: wrapInEmailLayout(
      escapeHtml(cleanSubject),
      `
        <span class="task-badge">${escapeHtml(taskKey)}</span>
        <h2 style="margin-top: 4px; margin-bottom: 12px; font-size: 20px;">${escapeHtml(heading)}</h2>
        <p>${escapeHtml(line)}</p>
        ${quote ? `<blockquote style="margin: 16px 0; padding: 12px 16px; background: #f8fafc; border-left: 3px solid #94a3b8; color: #334155; white-space: pre-line;">${escapeHtml(quote)}</blockquote>` : ''}
        ${actionUrl ? `<a href="${escapeHtml(actionUrl)}" class="btn">Open task</a>` : ''}
        `
    )
  };
};

export const emailService = {
  /**
   * Check if email transport is ready
   */
  isConfigured: () => Boolean(transporter && env.EMAIL.isConfigured),

  /**
   * Return status for Settings diagnostics / health endpoint
   */
  getEmailStatus: () => ({
    configured: emailService.isConfigured(),
    connected: transportConnected,
    status: transportConnected
      ? 'CONNECTED'
      : emailService.isConfigured()
        ? 'CONFIGURED'
        : 'UNCONFIGURED',
    provider: activeTransportType,
    transport: activeTransportType === 'smtp-app-password'
      ? 'Gmail App Password (SMTP)'
      : activeTransportType === 'oauth2'
        ? 'Google OAuth2'
        : null,
    host: 'smtp.gmail.com',
    from: env.EMAIL.from
  }),

  sendTaskEmail: ({ to, subject, htmlContent }) =>
    sendTaskNotificationEmail({ to, subject, htmlContent }),
  sendTaskNotificationEmail: ({ to, subject, htmlContent }) =>
    sendTaskNotificationEmail({ to, subject, htmlContent }),

  /**
   * Send an email or cleanly log suppression if unconfigured
   */
  sendEmail: ({ to, subject, html, text }) =>
    sendTaskNotificationEmail({ to, subject, htmlContent: html, textContent: text }),

  /**
   * Templates
   */
  templates: {
    taskCreated: ({ taskTitle, taskKey, projectName, creatorName, priority, dueDate, actionUrl }) => {
      const safeTitle = escapeHtml(taskTitle);
      const safeTaskKey = escapeHtml(taskKey);
      const safeProjectName = escapeHtml(projectName);
      const safeCreatorName = escapeHtml(creatorName || 'A team member');
      const safePriority = escapeHtml(priority || 'Medium');
      const safeDueDate = escapeHtml(dueDate || 'None');
      const safeActionUrl = escapeHtml(actionUrl);
      const subject = `[New Task] ${taskKey}: ${taskTitle}`;
      const text = `A new task was created: ${taskKey} - "${taskTitle}" in project "${projectName}" by ${creatorName}. Priority: ${priority}. Due Date: ${dueDate || 'Not set'}. View task: ${actionUrl}`;
      const html = wrapInEmailLayout(
        escapeHtml(subject),
        `
        <span class="task-badge">${safeTaskKey}</span>
        <h2 style="margin-top: 4px; margin-bottom: 12px; font-size: 20px;">New Task Created</h2>
        <p><strong>${safeCreatorName}</strong> created a new deliverable:</p>
        <div style="background: #f8fafc; border-left: 4px solid #2563eb; padding: 12px 16px; margin: 16px 0; border-radius: 4px;">
          <h3 style="margin: 0 0 6px 0; font-size: 16px;">${safeTitle}</h3>
          <p style="margin: 0; font-size: 14px; color: #475569;">
            <strong>Board:</strong> ${safeProjectName}<br>
            <strong>Priority:</strong> ${safePriority}<br>
            <strong>Due Date:</strong> ${safeDueDate}
          </p>
        </div>
        <a href="${safeActionUrl}" class="btn">View Task Details</a>
        `
      );
      return { subject, text, html };
    },

    taskAssigned: ({ taskTitle, taskKey, projectName, groupName, assignerName, dueDate, priority, actionUrl }) => {
      const safeTaskTitle = escapeHtml(taskTitle);
      const safeTaskKey = escapeHtml(taskKey);
      const safeProjectName = escapeHtml(projectName);
      const safeGroupName = groupName ? escapeHtml(groupName) : '';
      const safeAssignerName = escapeHtml(assignerName);
      const safePriority = escapeHtml(priority);
      const safeDueDate = escapeHtml(dueDate || 'None');
      const safeActionUrl = escapeHtml(actionUrl);
      const subject = `[Task Assigned] ${taskKey}: ${taskTitle}`;
      const text = `You have been assigned to task ${taskKey}: "${taskTitle}" in project "${projectName}"${groupName ? `, group "${groupName}"` : ''} by ${assignerName}. Priority: ${priority}. Due Date: ${dueDate || 'Not set'}. View task: ${actionUrl}`;
      const html = wrapInEmailLayout(
        escapeHtml(subject),
        `
        <span class="task-badge">${safeTaskKey}</span>
        <h2 style="margin-top: 4px; margin-bottom: 12px; font-size: 20px;">You've been assigned to a new task</h2>
        <p><strong>${safeAssignerName}</strong> has assigned you to the following deliverable:</p>
        <div style="background: #f8fafc; border-left: 4px solid #2563eb; padding: 12px 16px; margin: 16px 0; border-radius: 4px;">
          <h3 style="margin: 0 0 6px 0; font-size: 16px;">${safeTaskTitle}</h3>
          <p style="margin: 0; font-size: 14px; color: #475569;">
            <strong>Board:</strong> ${safeProjectName}<br>
            ${safeGroupName ? `<strong>Group:</strong> ${safeGroupName}<br>` : ''}
            <strong>Priority:</strong> ${safePriority}<br>
            <strong>Due Date:</strong> ${safeDueDate}
          </p>
        </div>
        <a href="${safeActionUrl}" class="btn">View Task Details</a>
        `
      );
      return { subject, text, html };
    },

    contactTaskAssigned: ({ contactName, taskTitle, taskKey, description, projectName, assignedBy, priority, dueDate, attachments = [] }) => {
      const oneLine = (value) => String(value || '').replace(/[\r\n]+/g, ' ');
      const details = [
        ['Assigned by', assignedBy],
        ['Project', projectName],
        ['Priority', priority],
        ['Due date', dueDate || 'No deadline']
      ].filter(([, value]) => value);
      const files = attachments.filter(({ url }) => /^https:\/\//i.test(url || ''));
      const subject = `[New Task] ${taskKey}: ${oneLine(taskTitle)}`;
      const text = [
        `Hello ${contactName},`,
        '',
        'You have been assigned a new task.',
        '',
        `Task: ${taskTitle} (${taskKey})`,
        ...details.map(([label, value]) => `${label}: ${value}`),
        ...(description ? ['', description] : []),
        ...(files.length ? ['', 'Files:', ...files.map(({ url }) => url)] : [])
      ].join('\n');
      const html = wrapInEmailLayout(
        escapeHtml(subject),
        `
        <span class="task-badge">${escapeHtml(taskKey)}</span>
        <h2 style="margin-top: 4px; margin-bottom: 12px; font-size: 20px;">You have a new task</h2>
        <p>Hello ${escapeHtml(contactName)},</p>
        <div style="background: #f8fafc; border-left: 4px solid #2563eb; padding: 12px 16px; margin: 16px 0; border-radius: 4px;">
          <h3 style="margin: 0 0 6px 0; font-size: 16px;">${escapeHtml(taskTitle)}</h3>
          <p style="margin: 0; font-size: 14px; color: #475569;">
            ${details.map(([label, value]) => `<strong>${label}:</strong> ${escapeHtml(value)}`).join('<br>')}
          </p>
        </div>
        ${description ? `<p style="white-space: pre-wrap;">${escapeHtml(description)}</p>` : ''}
        ${files.length ? `<p><strong>Files:</strong><br>${files.map(({ url, fileName }) => `<a href="${escapeHtml(url)}">${escapeHtml(fileName || 'Attachment')}</a>`).join('<br>')}</p>` : ''}
        `
      );
      return { subject, text, html };
    },

    whatsappDraftReceived: ({ draftTitle, groupName, senderName, senderPhone, priority, dueDate, rawMessage, actionUrl }) => {
      const safeTitle = escapeHtml(draftTitle || 'New WhatsApp Task Draft');
      const safeGroupName = escapeHtml(groupName || 'WhatsApp Group');
      const safeSenderName = escapeHtml(senderName || senderPhone || 'A team member');
      const safeSenderPhone = escapeHtml(senderPhone || '');
      const safePriority = escapeHtml(priority || 'Medium');
      const safeDueDate = escapeHtml(dueDate || 'Not specified');
      const safeRawMessage = escapeHtml(rawMessage || '');
      const safeActionUrl = escapeHtml(actionUrl);
      const subject = `[WhatsApp Draft] Awaiting Review: ${draftTitle ? draftTitle.replace(/[\r\n]+/g, ' ') : 'New Task Detected'}`;
      const text = `A new task draft was extracted from WhatsApp group "${groupName}" by ${senderName} (${senderPhone}). Title: "${draftTitle}". Priority: ${priority}. Due Date: ${dueDate || 'Not set'}. Review draft: ${actionUrl}`;
      const html = wrapInEmailLayout(
        escapeHtml(subject),
        `
        <span class="task-badge" style="background: #fef3c7; color: #b45309;">WhatsApp Draft &bull; Awaiting Review</span>
        <h2 style="margin-top: 4px; margin-bottom: 12px; font-size: 20px;">New WhatsApp Task Detected</h2>
        <p>A new actionable task instruction was received from <strong>${safeSenderName}</strong>${safeSenderPhone ? ` (${safeSenderPhone})` : ''} in <strong>${safeGroupName}</strong>:</p>
        <div style="background: #f8fafc; border-left: 4px solid #f59e0b; padding: 12px 16px; margin: 16px 0; border-radius: 4px;">
          <h3 style="margin: 0 0 6px 0; font-size: 16px; color: #0f172a;">${safeTitle}</h3>
          <p style="margin: 0 0 8px 0; font-size: 14px; color: #475569;">
            <strong>Group:</strong> ${safeGroupName}<br>
            <strong>Priority:</strong> ${safePriority}<br>
            <strong>Due Date:</strong> ${safeDueDate}
          </p>
          <div style="font-size: 13px; color: #475569; background: #ffffff; padding: 10px 14px; border-radius: 4px; border: 1px dashed #cbd5e1; margin-top: 8px;">
            <strong>Original WhatsApp message:</strong><br>
            <em>"${safeRawMessage}"</em>
          </div>
        </div>
        <a href="${safeActionUrl}" class="btn" style="background: #2563eb;">Review & Approve Task</a>
        `
      );
      return { subject, text, html };
    },

    whatsappTaskCreated: ({ taskTitle, taskKey, projectName, senderPhone, senderName, groupName, priority, dueDate, taskPreviewUrl, actionUrl }) => {
      const safeTitle = escapeHtml(taskTitle);
      const safeTaskKey = escapeHtml(taskKey);
      const safeProjectName = escapeHtml(projectName);
      const safeSenderPhone = escapeHtml(senderPhone);
      const safeSenderName = escapeHtml(senderName || senderPhone);
      const safeGroupName = escapeHtml(groupName || 'Backlog / Unsorted');
      const safeActionUrl = escapeHtml(actionUrl);
      const safePreviewUrl = taskPreviewUrl ? escapeHtml(taskPreviewUrl) : '';
      const subject = `[WhatsApp Intake] ${taskKey}: ${taskTitle.replace(/[\r\n]+/g, ' ')}`;
      const text = `A new task was created from a WhatsApp message from ${senderName ? `${senderName} (${senderPhone})` : senderPhone} in project "${projectName}" under ${groupName || 'Backlog / Unsorted'}. Priority: ${priority || 'Medium'}. Due Date: ${dueDate || 'None'}.${taskPreviewUrl ? ` Image: ${taskPreviewUrl}` : ''} View task: ${actionUrl}`;
      const html = wrapInEmailLayout(
        escapeHtml(subject),
        `
        <span class="task-badge">${safeTaskKey}</span>
        <h2 style="margin-top: 4px; margin-bottom: 12px; font-size: 20px;">New task from WhatsApp</h2>
        <p>A WhatsApp message from <strong>${safeSenderName}</strong> (${safeSenderPhone}) created this task:</p>
        <div style="background: #f8fafc; border-left: 4px solid #2563eb; padding: 12px 16px; margin: 16px 0; border-radius: 4px;">
          <h3 style="margin: 0 0 6px 0; font-size: 16px;">${safeTitle}</h3>
          <p style="margin: 0; font-size: 14px; color: #475569;"><strong>Board:</strong> ${safeProjectName}<br><strong>Group:</strong> ${safeGroupName}<br><strong>Priority:</strong> ${escapeHtml(priority || 'Medium')}<br><strong>Due Date:</strong> ${escapeHtml(dueDate || 'None')}</p>
        </div>
        ${safePreviewUrl ? `<img src="${safePreviewUrl}" alt="WhatsApp task attachment" style="display:block;max-width:100%;max-height:320px;border-radius:6px;margin:16px 0;">` : ''}
        <a href="${safeActionUrl}" class="btn">View Task Details</a>
        `
      );
      return { subject, text, html };
    },

    invitation: ({ name, inviterName, url }) => accountMail({
      subject: `${name}: your login for Task Manager`,
      lines: [`Hello ${name},`, `${inviterName} made a login for you. Choose your password to see your tasks and update them.`],
      button: 'Choose password', url, note: 'This link works once, for 7 days.'
    }),

    passwordLink: ({ name, url, days }) => accountMail({
      subject: `${name}: choose a new password`,
      lines: [`Hello ${name},`, 'Use this link to choose a new password for Task Manager.'],
      button: 'Choose password', url, note: `This link works once, for ${days ? `${days} days` : '1 hour'}. If you did not ask for it, you can ignore this email.`
    }),

    statusChanged: ({ taskTitle, taskKey, projectName, changerName, previousStatus, newStatus, actionUrl }) => taskAlert({
      subject: `[Status Update] ${taskKey}: Moved to ${newStatus}`,
      heading: 'Task status changed',
      line: `${changerName} moved "${taskTitle}" (${projectName}) from "${previousStatus}" to "${newStatus}".`,
      taskKey,
      actionUrl
    }),

    dueDateChanged: ({ taskTitle, taskKey, changerName, dueDate, actionUrl }) => taskAlert({
      subject: `[Due Date] ${taskKey}: ${taskTitle}`,
      heading: 'Due date changed',
      line: `${changerName} ${dueDate ? `moved the due date of "${taskTitle}" to ${dueDate}` : `removed the due date of "${taskTitle}"`}.`,
      taskKey,
      actionUrl
    }),

    commentAdded: ({ taskTitle, taskKey, commenterName, commentSnippet, actionUrl }) => taskAlert({
      subject: `[New Comment] ${taskKey}: ${taskTitle}`,
      heading: 'New comment',
      line: `${commenterName} commented on "${taskTitle}":`,
      quote: commentSnippet,
      taskKey,
      actionUrl
    }),

    /** Contacts have no login, so without actionUrl the email carries no link. */
    mentioned: ({ taskTitle, taskKey, commenterName, commentSnippet, actionUrl }) => taskAlert({
      subject: `[Mention] ${commenterName} mentioned you on ${taskKey}`,
      heading: 'You were mentioned',
      line: `${commenterName} mentioned you on "${taskTitle}":`,
      quote: commentSnippet,
      taskKey,
      actionUrl
    }),

    updateReminder: ({ taskTitle, taskKey, authorName, snippet, actionUrl }) => taskAlert({
      subject: `[Reminder] ${taskKey}: ${taskTitle}`,
      heading: 'Your reminder',
      line: `You asked to be reminded of this update by ${authorName} on "${taskTitle}":`,
      quote: snippet,
      taskKey,
      actionUrl
    }),

    contactDueReminder: ({ contactName, taskTitle, taskKey, projectName, dueDate, isOverdue }) => {
      const title = String(taskTitle || '').replace(/[\r\n]+/g, ' ');
      const subject = `${isOverdue ? '[Overdue]' : '[Reminder]'} ${taskKey}: ${title}`;
      const heading = isOverdue ? 'Your task is overdue' : 'Your task is due soon';
      const when = `${isOverdue ? 'Was due on' : 'Due date'}: ${dueDate}`;
      const closing = 'If it is finished or you need more time, please tell your manager.';
      const text = [
        `Hello ${contactName},`, '', `${heading}.`, '', `Task: ${title} (${taskKey})`,
        ...(projectName ? [`Project: ${projectName}`] : []), when, '', closing
      ].join('\n');
      const color = isOverdue ? '#dc2626' : '#d97706';
      const html = wrapInEmailLayout(
        escapeHtml(subject),
        `
        <span class="task-badge">${escapeHtml(taskKey)}</span>
        <h2 style="margin-top: 4px; margin-bottom: 12px; font-size: 20px; color: ${color};">${heading}</h2>
        <p>Hello ${escapeHtml(contactName)},</p>
        <div style="background: #f8fafc; border-left: 4px solid ${color}; padding: 12px 16px; margin: 16px 0; border-radius: 4px;">
          <h3 style="margin: 0 0 6px 0; font-size: 16px;">${escapeHtml(title)}</h3>
          <p style="margin: 0; font-size: 14px; color: #475569;">${projectName ? `Project: ${escapeHtml(projectName)}<br>` : ''}${escapeHtml(when)}</p>
        </div>
        <p>${closing}</p>
        `
      );
      return { subject, text, html };
    },

    /** One email with every date that is coming up; contacts have no login, so theirs has no links. */
    dateAlerts: ({ name, rows, appUrl }) => {
      const when = (days) => (days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`);
      const clean = (value) => String(value || '').replace(/[\r\n]+/g, ' ');
      const [first] = rows;
      const subject = rows.length === 1
        ? `[Reminder] ${clean(first.column)} ${when(first.daysLeft)}: ${clean(first.title)}`
        : `[Reminder] ${rows.length} dates are coming up`;
      const text = [
        `Hello ${name || ''},`, '', 'These dates are coming up:', '',
        ...rows.map((row) => `- ${clean(row.title)}: ${row.column}, ${row.date} (${when(row.daysLeft)})${row.board ? `, ${row.board}` : ''}${row.url ? ` ${row.url}` : ''}`),
        ...(appUrl ? ['', appUrl] : [])
      ].join('\n');
      const cell = 'padding: 10px 8px; border-bottom: 1px solid #e2e8f0; text-align: left; vertical-align: top; font-size: 14px;';
      const html = wrapInEmailLayout(
        escapeHtml(subject),
        `
        <h2 style="margin-top: 4px; margin-bottom: 12px; font-size: 20px; color: #d97706;">Dates coming up</h2>
        <p>Hello ${escapeHtml(name || '')},</p>
        <table style="width: 100%; border-collapse: collapse;">
          ${rows.map((row) => `<tr>
            <td style="${cell}">${row.url ? `<a href="${row.url}">${escapeHtml(row.title)}</a>` : escapeHtml(row.title)}<br><span style="color: #64748b; font-size: 13px;">${escapeHtml(row.board)}</span></td>
            <td style="${cell}">${escapeHtml(row.column)}</td>
            <td style="${cell} color: ${row.daysLeft <= 7 ? '#dc2626' : '#0f172a'};">${escapeHtml(row.date)}<br><span style="font-size: 13px;">${when(row.daysLeft)}</span></td>
          </tr>`).join('')}
        </table>
        <p>After a renewal, put the new date on the board and the reminders follow it.</p>
        ${appUrl ? `<a href="${appUrl}" class="btn">Open Task Manager</a>` : ''}
        `
      );
      return { subject, text, html };
    },

    dueReminder: ({ taskTitle, taskKey, projectName, dueDate, isOverdue, actionUrl }) => {
      const prefix = isOverdue ? '[OVERDUE ALERT]' : '[DUE DATE REMINDER]';
      const subject = `${prefix} ${taskKey}: ${String(taskTitle || '').replace(/[\r\n]+/g, ' ')}`;
      const text = `Task ${taskKey}: "${taskTitle}" in project "${projectName}" is ${isOverdue ? 'OVERDUE' : 'due soon'} (${dueDate}). View task: ${actionUrl}`;
      const html = wrapInEmailLayout(
        escapeHtml(subject),
        `
        <span class="task-badge" style="background: ${isOverdue ? '#fee2e2' : '#fef3c7'}; color: ${isOverdue ? '#dc2626' : '#d97706'};">
          ${isOverdue ? 'ACTION REQUIRED: OVERDUE' : 'UPCOMING DEADLINE'}
        </span>
        <h2 style="margin-top: 4px; margin-bottom: 12px; font-size: 20px; color: ${isOverdue ? '#dc2626' : '#d97706'};">
          ${isOverdue ? 'Deliverable is Overdue' : 'Upcoming Task Deadline'}
        </h2>
        <p>This is a reminder that task <strong>${escapeHtml(taskKey)}: ${escapeHtml(taskTitle)}</strong> in project <em>${escapeHtml(projectName)}</em> is scheduled for <strong>${dueDate}</strong>.</p>
        <a href="${actionUrl}" class="btn" style="background: ${isOverdue ? '#dc2626' : '#2563eb'};">Review Deliverable</a>
        `
      );
      return { subject, text, html };
    }
  }
};

export const sendTaskEmail = ({ to, subject, htmlContent }) =>
  sendTaskNotificationEmail({ to, subject, htmlContent });

export default emailService;
