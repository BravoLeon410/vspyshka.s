self.addEventListener('install', (event) => {
    event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
    event.waitUntil(clients.claim());
});

function appUrl(path = './index.html') {
    return new URL(path, self.registration.scope).href;
}

function notificationOptions(data = {}) {
    return {
        body: String(data.body || ''),
        icon: appUrl('icon-192.png'),
        badge: appUrl('icon-192.png'),
        vibrate: [200, 100, 200],
        data: { url: appUrl('./index.html') }
    };
}

// Background push. This event only runs after a real PushManager subscription exists.
self.addEventListener('push', (event) => {
    event.waitUntil((async () => {
        let data = {};
        try {
            data = event.data ? event.data.json() : {};
        } catch (error) {
            data = { body: event.data ? event.data.text() : '' };
        }

        await self.registration.showNotification(
            String(data.title || 'ВСПЫШКА'),
            notificationOptions(data)
        );
    })());
});

// In-app notifications sent by an open page through postMessage.
self.addEventListener('message', (event) => {
    if (!event.data || event.data.type !== 'SHOW_NOTIFICATION') return;

    const data = event.data;
    event.waitUntil(self.registration.showNotification(
        String(data.title || 'ВСПЫШКА'),
        notificationOptions(data)
    ));
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();

    // Keep notification navigation inside this app's GitHub Pages subpath.
    const targetUrl = appUrl('./index.html');

    event.waitUntil((async () => {
        const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
        const scopeUrl = new URL(self.registration.scope);

        for (const windowClient of windows) {
            try {
                const clientUrl = new URL(windowClient.url);
                if (clientUrl.origin === scopeUrl.origin && clientUrl.href.startsWith(self.registration.scope)) {
                    return windowClient.focus();
                }
            } catch (error) {
                // Ignore malformed client URLs.
            }
        }

        return clients.openWindow(targetUrl);
    })());
});
