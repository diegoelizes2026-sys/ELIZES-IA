// Service worker mínimo do totem: só permite instalar como app. Não guarda nada em cache
// (agenda, comandas e pagamentos sempre vêm da internet, nunca de uma cópia velha).
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
