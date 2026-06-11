let activeSpeaker = "";
let leftVoice = 0;
let rightVoice = 0;
let leftVoiceTarget = 0;
let rightVoiceTarget = 0;
let leftWaveColor = [0, 191, 255];
let rightWaveColor = [211, 57, 255];

function resolveVoiceSide(speaker) {
  const s = (speaker || "").toLowerCase();
  // diagnostic
  //console.log('[voice-bg] resolveVoiceSide input:', speaker, '->', s);
  if (s.includes("giuseppe") || s.includes("msg-giuseppe") || s.includes("agente 2")) {
    return "giuseppe";
  }
  if (s.includes("martina") || s.includes("msg-martina") || s.includes("agente 1")) {
    return "martina";
  }
  return "";
}

let activeSpeakerClearTimer = null;
window.setActiveSpeaker = function (speaker) {
  activeSpeaker = resolveVoiceSide(speaker);
  if (activeSpeakerClearTimer) {
    clearTimeout(activeSpeakerClearTimer);
    activeSpeakerClearTimer = null;
  }
};

window.clearActiveSpeaker = function () {
  activeSpeaker = "";
};

// pulse now accumulates to target for smoother repeated impulses
window.pulseSpeakerVoice = function (speaker, intensity) {
  const side = resolveVoiceSide(speaker);
  const amount = Math.min(Math.max(intensity || 0.45, 0), 1);

  if (side === "giuseppe") {
    leftVoiceTarget = Math.min(1, leftVoiceTarget + amount * 0.78);
  } else if (side === "martina") {
    rightVoiceTarget = Math.min(1, rightVoiceTarget + amount * 0.78);
  }
};

let voiceSketch = function (p) {
  p.setup = function () {
    const container = document.getElementById("voice-bg");
    const cnv = p.createCanvas(p.windowWidth, p.windowHeight);
    cnv.parent(container);

    p.noStroke();
    p.pixelDensity(1);
    p.frameRate(60);

    const styles = getComputedStyle(document.documentElement);
    const leftCss = styles.getPropertyValue('--voice-wave-left').trim();
    const rightCss = styles.getPropertyValue('--voice-wave-right').trim();
    const parsedLeft = parseCssColor(leftCss);
    const parsedRight = parseCssColor(rightCss);
    if (parsedLeft) leftWaveColor = parsedLeft;
    if (parsedRight) rightWaveColor = parsedRight;
  };

  function parseCssColor(value) {
    if (!value) return null;
    const trimmed = value.trim();
    if (trimmed.startsWith('#')) return hexToRgb(trimmed);
    const rgbMatch = trimmed.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (rgbMatch) return [parseInt(rgbMatch[1], 10), parseInt(rgbMatch[2], 10), parseInt(rgbMatch[3], 10)];
    return null;
  }

  function hexToRgb(hex) {
    const cleaned = hex.replace('#', '');
    if (cleaned.length === 3) {
      return [
        parseInt(cleaned[0] + cleaned[0], 16),
        parseInt(cleaned[1] + cleaned[1], 16),
        parseInt(cleaned[2] + cleaned[2], 16)
      ];
    }
    if (cleaned.length === 6) {
      return [
        parseInt(cleaned.slice(0, 2), 16),
        parseInt(cleaned.slice(2, 4), 16),
        parseInt(cleaned.slice(4, 6), 16)
      ];
    }
    return null;
  }

  p.draw = function () {
    p.clear();

    const w = p.width;
    const h = p.height;

    leftVoice = p.lerp(leftVoice, leftVoiceTarget, 0.10);
    rightVoice = p.lerp(rightVoice, rightVoiceTarget, 0.10);

    leftVoiceTarget *= 0.965;
    rightVoiceTarget *= 0.965;

    if (activeSpeaker.includes("giuseppe")) leftVoiceTarget = Math.max(leftVoiceTarget, 0.42);
    if (activeSpeaker.includes("martina")) rightVoiceTarget = Math.max(rightVoiceTarget, 0.42);

    // Reference background: almost pure black, with no purple backdrop/halo.
    p.background(0, 0, 0, 255);

    drawSideReferenceWave("left", leftVoice, leftWaveColor);
    drawSideReferenceWave("right", rightVoice, rightWaveColor);
    drawSoftEdgeBloom(w, h, leftVoice, rightVoice);
    drawCenterDarkMask(w, h);
  };

  function drawSideReferenceWave(side, amount, baseColor) {
    const w = p.width;
    const h = p.height;
    const isLeft = side === "left";
    const edgeX = isLeft ? -w * 0.015 : w + w * 0.015;
    const dir = isLeft ? 1 : -1;
    const energy = p.constrain(amount, 0, 1);
    const live = Math.max(0.18, energy);
    const time = p.millis() * 0.001;

    const points = 180;
    const strands = 13;
    const visibleWidth = Math.min(w * 0.19, 250) * (0.86 + live * 0.52);
    const phaseSide = isLeft ? 0 : Math.PI * 0.72;

    p.noFill();
    p.strokeCap(p.ROUND);
    p.strokeJoin(p.ROUND);

    p.drawingContext.save();
    p.drawingContext.globalCompositeOperation = "lighter";

    // Outer blurred glow attached to the edge, not a background gradient.
    for (let g = 0; g < 4; g++) {
      const glowAlpha = (15 + live * 24) * (1 - g * 0.16);
      const glowWeight = 32 - g * 5.2;
      p.stroke(baseColor[0], baseColor[1], baseColor[2], glowAlpha);
      p.strokeWeight(glowWeight);
      drawSingleRibbon(edgeX, dir, visibleWidth * (0.46 + g * 0.08), 0.46 + g * 0.25, points, time, phaseSide + g * 0.34, h, live);
    }

    // Bright waveform strands: vertical body, lateral breathing motion.
    for (let l = 0; l < strands; l++) {
      const layer = l / Math.max(1, strands - 1);
      const offset = (layer - 0.5) * visibleWidth * 0.52;
      const thickness = 0.95 + live * 1.65 + (1 - Math.abs(layer - 0.5) * 2) * 0.65;
      const alpha = (55 + live * 145) * (1 - Math.abs(layer - 0.5) * 0.62);
      const phase = phaseSide + l * 0.42;

      p.stroke(baseColor[0], baseColor[1], baseColor[2], alpha);
      p.strokeWeight(thickness);
      drawSingleRibbon(edgeX + dir * offset, dir, visibleWidth, layer, points, time, phase, h, live);
    }

    // Dense fine ribs like an oscilloscope/sound mesh.
    const ribCount = 44;
    for (let r = 0; r < ribCount; r++) {
      const t = (r + 0.5) / ribCount;
      const y = -h * 0.04 + t * h * 1.08;
      const env = Math.pow(Math.sin(t * Math.PI), 0.9);
      const packet = 0.35 + 0.65 * Math.pow(Math.sin(t * Math.PI * 3.25 + phaseSide + time * 0.34), 2);
      const breathing = 0.82 + 0.18 * Math.sin(time * 1.7 + t * 8.0 + phaseSide);
      const length = visibleWidth * env * packet * breathing;
      const wave = Math.sin(t * 20.0 + phaseSide + time * 1.9) * length * 0.24;
      const startX = edgeX + dir * (6 + Math.sin(t * 13.0 + time * 1.25) * 8);
      const endX = edgeX + dir * (length + wave);
      const midX = (startX + endX) * 0.5 + dir * Math.sin(t * 34.0 - time * 1.45) * length * 0.08;
      const alpha = (12 + live * 50) * env * packet;

      p.stroke(baseColor[0], baseColor[1], baseColor[2], alpha);
      p.strokeWeight(0.75 + live * 0.85);
      p.beginShape();
      p.curveVertex(startX, y);
      p.curveVertex(startX, y);
      p.curveVertex(midX, y + Math.sin(time * 2.0 + r) * h * 0.003);
      p.curveVertex(endX, y + Math.sin(time * 1.4 + r * 0.4) * h * 0.007);
      p.curveVertex(endX, y);
      p.endShape();
    }

    // A bright edge spine, partially off canvas like the reference image.
    for (let spine = 0; spine < 3; spine++) {
      p.stroke(220, 250, 255, 66 + live * 82 - spine * 14);
      p.strokeWeight(4.2 - spine * 0.8);
      p.beginShape();
      for (let i = 0; i <= points; i++) {
        const t = i / points;
        const y = -h * 0.05 + t * h * 1.10;
        const x = edgeX + dir * (5 + Math.sin(t * 21.0 + time * 1.45 + phaseSide) * (5 + live * 10));
        p.curveVertex(x, y);
      }
      p.endShape();
    }

    p.drawingContext.restore();
  }

  function drawSingleRibbon(originX, dir, width, layer, points, time, phase, h, live) {
    p.beginShape();
    for (let i = 0; i <= points; i++) {
      const t = i / points;
      const y = -h * 0.06 + t * h * 1.12;
      const env = Math.pow(Math.sin(t * Math.PI), 0.72);
      const packetA = Math.pow(Math.sin(t * Math.PI * 2.75 + phase * 0.35), 2.0);
      const packetB = Math.pow(Math.sin(t * Math.PI * 5.5 + phase * 0.18 + 0.8), 2.0) * 0.32;
      const packet = 0.18 + packetA * 0.82 + packetB;

      // Only lateral animation: phase moves the x displacement, not y.
      const slow = Math.sin(t * 20.0 + phase + time * 1.55);
      const mid = Math.sin(t * 38.0 + phase * 1.55 - time * 1.15) * 0.38;
      const fine = Math.sin(t * 74.0 + phase * 0.6 + time * 2.05) * 0.12;
      const waveform = slow + mid + fine;
      const breathe = 0.82 + 0.18 * Math.sin(time * 1.1 + phase + layer * 3.2);

      const x = originX + dir * (width * env * packet * (0.34 + layer * 0.38) * breathe + waveform * width * env * 0.13 * (0.6 + live));
      p.curveVertex(x, y);
    }
    p.endShape();
  }

  function drawSoftEdgeBloom(w, h, leftAmount, rightAmount) {
    p.drawingContext.save();
    p.drawingContext.globalCompositeOperation = "lighter";

    const drawBloom = (x, rgb, amount) => {
      const energy = Math.max(0.12, amount);
      const grad = p.drawingContext.createRadialGradient(x, h * 0.5, 0, x, h * 0.5, Math.min(w * 0.20, 260));
      grad.addColorStop(0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${0.18 + energy * 0.16})`);
      grad.addColorStop(0.45, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${0.065 + energy * 0.085})`);
      grad.addColorStop(1, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`);
      p.drawingContext.fillStyle = grad;
      p.drawingContext.fillRect(x < w / 2 ? 0 : w * 0.80, 0, w * 0.20, h);
    };

    drawBloom(0, leftWaveColor, leftAmount);
    drawBloom(w, rightWaveColor, rightAmount);
    p.drawingContext.restore();
  }

  function drawCenterDarkMask(w, h) {
    // Preserve the clean black center from the reference while leaving the edge waves visible.
    p.drawingContext.save();
    const leftFade = p.drawingContext.createLinearGradient(0, 0, w * 0.44, 0);
    leftFade.addColorStop(0, "rgba(0,0,0,0)");
    leftFade.addColorStop(0.55, "rgba(0,0,0,0.16)");
    leftFade.addColorStop(1, "rgba(0,0,0,0.96)");
    p.drawingContext.fillStyle = leftFade;
    p.drawingContext.fillRect(0, 0, w * 0.44, h);

    const rightFade = p.drawingContext.createLinearGradient(w, 0, w * 0.56, 0);
    rightFade.addColorStop(0, "rgba(0,0,0,0)");
    rightFade.addColorStop(0.55, "rgba(0,0,0,0.16)");
    rightFade.addColorStop(1, "rgba(0,0,0,0.96)");
    p.drawingContext.fillStyle = rightFade;
    p.drawingContext.fillRect(w * 0.56, 0, w * 0.44, h);
    p.drawingContext.restore();
  }

  function drawWaveBand(side, amount, baseColor) {
    drawSideReferenceWave(side, amount, baseColor);
  }

  function drawWaveUnderlay(side, amount, baseColor) {
    // Kept as a no-op for backwards compatibility with older debug pages.
  }

  p.windowResized = function () {
    p.resizeCanvas(p.windowWidth, p.windowHeight);
  };
};

new p5(voiceSketch);
