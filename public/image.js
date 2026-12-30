/* Draws the shareable post-game results image (1080x1350, fits Instagram, WhatsApp, Discord). */
(() => {
  "use strict";
  const W = 1080;
  const H = 1350;
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

  function wrap(ctx, text, maxWidth, maxLines) {
    const words = String(text || "").split(/\s+/);
    const lines = [];
    let line = "";
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = w;
        if (lines.length === maxLines) break;
      } else line = test;
    }
    if (lines.length < maxLines && line) lines.push(line);
    if (lines.length === maxLines && words.join(" ") !== lines.join(" ")) {
      let last = lines[maxLines - 1];
      while (ctx.measureText(`${last}…`).width > maxWidth && last.length) last = last.slice(0, -1);
      lines[maxLines - 1] = `${last}…`;
    }
    return lines;
  }

  function fit(ctx, text, maxWidth) {
    let t = String(text);
    if (ctx.measureText(t).width <= maxWidth) return t;
    while (t.length && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
    return `${t}…`;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function draw(S, host) {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const ctx = c.getContext("2d");
    const name = (pid) => S.players.find((p) => p.id === pid)?.name ?? "?";
    const v = S.verdict;

    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, "#2c2550");
    g.addColorStop(1, "#14121f");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    const pad = 60;
    ctx.textBaseline = "top";

    // Logo + round
    ctx.font = `800 44px ${FONT}`;
    ctx.fillStyle = "#f4f2ff";
    ctx.fillText("Cap", pad, 50);
    const capW = ctx.measureText("Cap").width;
    ctx.fillStyle = "#ffcc33";
    ctx.fillText("Draft", pad + capW, 50);
    ctx.font = `600 28px ${FONT}`;
    ctx.fillStyle = "#a6a0c4";
    ctx.textAlign = "right";
    ctx.fillText(`Round ${S.round} · ${S.settings.budget} tokens`, W - pad, 62);
    ctx.textAlign = "left";

    // Prompt
    ctx.font = `700 40px ${FONT}`;
    ctx.fillStyle = "#f4f2ff";
    let y = 130;
    for (const line of wrap(ctx, S.settings.prompt, W - pad * 2, 2)) {
      ctx.fillText(line, pad, y);
      y += 50;
    }

    // Winner banner
    y += 16;
    roundRect(ctx, pad, y, W - pad * 2, 190, 28);
    ctx.fillStyle = "#ffcc33";
    ctx.fill();
    ctx.fillStyle = "#1b1600";
    ctx.font = `600 26px ${FONT}`;
    ctx.fillText(v.source === "ai" ? "THE AI JUDGE CROWNS" : "THE JUDGE CROWNS", pad + 32, y + 26);
    ctx.font = `900 62px ${FONT}`;
    ctx.fillText(fit(ctx, `🏆 ${name(v.winnerId)}`, W - pad * 2 - 64), pad + 32, y + 60);
    ctx.font = `600 28px ${FONT}`;
    ctx.fillText(fit(ctx, v.headline, W - pad * 2 - 64), pad + 32, y + 138);
    y += 220;

    // Team grid
    const ranked = v.teams.filter((t) => S.teams[t.playerId]);
    const n = ranked.length;
    const cols = n <= 2 ? n : n <= 6 ? 2 : 3;
    const rows = Math.ceil(n / cols);
    const gap = 20;
    const footer = 175;
    const gridH = H - y - footer;
    const cw = (W - pad * 2 - gap * (cols - 1)) / cols;
    const ch = Math.min(420, (gridH - gap * (rows - 1)) / rows);
    const scale = Math.max(0.5, Math.min(1, ch / 330, cw / 440));

    ranked.forEach((r, i) => {
      const cx = pad + (i % cols) * (cw + gap);
      const cy = y + Math.floor(i / cols) * (ch + gap);
      roundRect(ctx, cx, cy, cw, ch, 22);
      ctx.fillStyle = "#2a2640";
      ctx.fill();
      if (r.playerId === v.winnerId) {
        ctx.lineWidth = 5;
        ctx.strokeStyle = "#ffcc33";
        ctx.stroke();
      }
      const ip = 22 * scale + 6;
      ctx.font = `800 ${Math.round(34 * scale)}px ${FONT}`;
      ctx.fillStyle = "#f4f2ff";
      const scoreText = `${r.score}/10`;
      ctx.textAlign = "right";
      ctx.fillStyle = "#ffcc33";
      ctx.fillText(scoreText, cx + cw - ip, cy + ip);
      const sw = ctx.measureText(scoreText).width;
      ctx.textAlign = "left";
      ctx.fillStyle = "#f4f2ff";
      ctx.fillText(fit(ctx, `${i === 0 ? "🏆 " : ""}${name(r.playerId)}`, cw - ip * 2 - sw - 10), cx + ip, cy + ip);

      const picks = S.teams[r.playerId].picks.map((iid) => S.board.find((b) => b.id === iid));
      const lh = Math.round(36 * scale);
      const top = cy + ip + 52 * scale;
      const roastH = 2 * 28 * scale + 14;
      const showRoast = r.roast && top + picks.length * lh + roastH <= cy + ch - ip;
      ctx.font = `500 ${Math.round(27 * scale)}px ${FONT}`;
      let py = top;
      picks.forEach((it, k) => {
        if (py + lh > cy + ch - ip + 4) return;
        const lastRoom = py + 2 * lh > cy + ch - ip + 4 && k < picks.length - 1;
        ctx.textAlign = "left";
        ctx.fillStyle = lastRoom ? "#a6a0c4" : "#f4f2ff";
        if (lastRoom) {
          ctx.fillText(`+${picks.length - k} more`, cx + ip, py);
          py = Infinity;
          return;
        }
        ctx.fillText(fit(ctx, it.name, cw - ip * 2 - 50 * scale), cx + ip, py);
        ctx.textAlign = "right";
        ctx.fillStyle = "#ffcc33";
        ctx.fillText(String(it.price), cx + cw - ip, py);
        py += lh;
      });
      ctx.textAlign = "left";
      if (showRoast) {
        ctx.font = `italic 500 ${Math.round(23 * scale)}px ${FONT}`;
        ctx.fillStyle = "#a6a0c4";
        const lines = wrap(ctx, r.roast, cw - ip * 2, 2);
        let ry = cy + ch - ip - lines.length * 28 * scale;
        for (const l of lines) {
          ctx.fillText(l, cx + ip, ry);
          ry += 28 * scale;
        }
      }
    });

    // Footer
    ctx.font = `500 26px ${FONT}`;
    ctx.fillStyle = "#a6a0c4";
    const rat = wrap(ctx, v.rationale, W - pad * 2, 2);
    let fy = H - footer + 28;
    for (const l of rat) {
      ctx.fillText(l, pad, fy);
      fy += 34;
    }
    ctx.font = `700 26px ${FONT}`;
    ctx.fillStyle = "#ffcc33";
    ctx.textAlign = "right";
    ctx.fillText(`Play free at ${host}`, W - pad, H - 50);
    ctx.textAlign = "left";
    ctx.fillStyle = "#6f6990";
    ctx.fillText(v.source === "ai" ? "Judged by AI" : "Stand-in judge", pad, H - 50);
    return c;
  }

  window.CapDraftImage = { draw };
})();
