const axios = require('axios');

async function sendNotification(message) {
    const webhookUrl = process.env.GOOGLE_CHAT_WEBHOOK_URL;
    if (!webhookUrl) {
        console.warn('[Notifier] Webhook URL not set. Skipping notification.');
        return;
    }

    try {
        await axios.post(webhookUrl, {
            text: message
        });
        console.log(`[Notifier] Notification sent to Google Chat: "${message}"`);
    } catch (error) {
        console.error('[Notifier] Failed to send notification:', error.message);
    }
}

module.exports = {
    sendNotification
};
