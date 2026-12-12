export default {
  async scheduled(event, env, ctx) {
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
