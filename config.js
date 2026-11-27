// Ronix Dev Board settings.
// syncUrl: address of the Cloudflare Worker that shares the ticks between everyone in real time,
// for example "https://ronix-dev-board.yourname.workers.dev". Leave it empty and ticks stay on this device only.
window.RONIX_BOARD = {
  syncUrl: "",
  pollMs: 2500,     // how often the board asks for new ticks
  liveMs: 30000,    // how often live player counts refresh
  proxy: "roproxy.com"  // Roblox API mirror that browsers are allowed to call
};
