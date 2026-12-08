// Where the Yard Sale Helper pricing server lives (it holds the API key and counts scans).
// Empty = no server yet: the app then needs Demo mode or your own key in Settings.
// For local testing you can point the app at another server with:
//   localStorage.setItem("yardsale:server", "http://127.0.0.1:8787")
const DEFAULT_SERVER = "https://yard-sale-helper.yard-sale-helper-server.workers.dev";

export const SERVER_URL = (() => {
  try { return localStorage.getItem("yardsale:server") || DEFAULT_SERVER; } catch { return DEFAULT_SERVER; }
})();
