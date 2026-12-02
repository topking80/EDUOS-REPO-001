// The only text email, SMS and push notifications carry (src/notify.js): no
// name, title or body leaves EduOS. Kept apart so the push relay
// (src/push-relay.js) can use it without the server's configuration.
export const EXTERNAL_TEXT = "You have a new EduOS notification. Open the EduOS app to read it.";
