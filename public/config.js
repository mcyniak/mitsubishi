// Konfiguracja strony. Wartości jawne z założenia (strona jest publiczna) – sekrety są tylko na serwerze.
const lokalnie = ['localhost', '127.0.0.1'].includes(location.hostname);

export const KONFIG = {
  // Serwer aplikacji (Cloudflare Worker). Lokalnie: serwer deweloperski (npm start).
  API: lokalnie ? '/api' : 'https://mitsubishi-protokoly.scyzoryk.workers.dev/api',
  // Klient OAuth Google (projekt 460087887322 – ten sam co aplikacja audytowa i Varmero).
  GOOGLE_CLIENT_ID: '460087887322-dcbpakdmkhor2ahf8tlap11ban8ic6gj.apps.googleusercontent.com',
  WERSJA: '1.0.0',
  LOKALNIE: lokalnie
};
