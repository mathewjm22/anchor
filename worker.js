export default {
  async scheduled(event, env, ctx) {
    // Check current hour in Mountain Time (America/Denver)
    const mstHour = parseInt(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Denver",
        hour: "numeric",
        hour12: false,
      }).format(new Date()),
      10
    );

    // Only ping between 5:00 PM (17) and 11:00 PM (23) — adjust hours as needed
    if (mstHour < 17 || mstHour >= 23) return;

    await fetch("https://ntfy.sh/anchor-jm-948271-pulse", {
      method: "POST",
      headers: {
        Title: "Anchor — 15m Pulse Check",
        Priority: "4",
        Tags: "anchor,brain",
        Click: "https://mathewjm22.github.io/anchor/",
      },
      body: "Tap to log your 5-face check-in. Don't sit alone with a spiral.",
    });
  },
};
