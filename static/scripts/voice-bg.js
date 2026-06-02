let activeSpeaker = "";
let leftVoice = 0;
let rightVoice = 0;
let leftVoiceTarget = 0;
let rightVoiceTarget = 0;
let leftWaveColor = [190, 150, 95];
let rightWaveColor = [145, 62, 218];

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
    leftVoiceTarget = Math.min(1, leftVoiceTarget + amount * 0.6);
  } else if (side === "martina") {
    rightVoiceTarget = Math.min(1, rightVoiceTarget + amount * 0.6);
  }
};

let voiceSketch = function (p) {
  let __dbgFrame = 0;
  p.setup = function () {
    const container = document.getElementById("voice-bg");
    const cnv = p.createCanvas(p.windowWidth, p.windowHeight);
    cnv.parent(container);

    p.noStroke();
    p.pixelDensity(1);
    // limit frame rate to reduce CPU/GPU churn on slower machines
    p.frameRate(20);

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
    if (trimmed.startsWith('#')) {
      return hexToRgb(trimmed);
    }
    const rgbMatch = trimmed.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (rgbMatch) {
      return [parseInt(rgbMatch[1], 10), parseInt(rgbMatch[2], 10), parseInt(rgbMatch[3], 10)];
    }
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

    // smoother interpolation towards targets
    leftVoice = p.lerp(leftVoice, leftVoiceTarget, 0.12);
    rightVoice = p.lerp(rightVoice, rightVoiceTarget, 0.12);

    // slower decay for more graceful fade-out
    leftVoiceTarget *= 0.97;
    rightVoiceTarget *= 0.97;

    if (activeSpeaker.includes("giuseppe")) {
      leftVoiceTarget = Math.max(leftVoiceTarget, 0.35);
    }

    if (activeSpeaker.includes("martina")) {
      rightVoiceTarget = Math.max(rightVoiceTarget, 0.35);
    }

    p.background(18, 18, 18, 255);

    __dbgFrame++;

    drawWaveUnderlay("left", leftVoice, leftWaveColor);
    drawWaveUnderlay("right", rightVoice, rightWaveColor);
    drawWaveBand("left", leftVoice, leftWaveColor);
    drawWaveBand("right", rightVoice, rightWaveColor);
    drawCenterVignette(w, h);
  };

  function drawWaveBand(side, amount, baseColor) {
    const isLeft = side === "left";
    const w = p.width;
    const h = p.height;

    const baseX = isLeft ? -w * 0.08 : w * 1.08;
    const direction = isLeft ? 1 : -1;

    const layers = 3;
    const points = 24;

    // compute a single noise row per frame to avoid heavy per-layer noise calls
    const noiseRow = new Array(points + 1);
    for (let ni = 0; ni <= points; ni++) {
      noiseRow[ni] = p.noise(ni * 0.045, p.frameCount * 0.004);
    }

    for (let l = layers; l >= 0; l--) {
      const layerT = l / layers;
      const alpha = (24 + amount * 82) * (1 - layerT * 0.55);
      const amp = w * (0.04 + amount * 0.1) * (1 + layerT * 1.3);
      const thickness = w * (0.12 + layerT * 0.055);
      const speed = p.frameCount * (0.006 + amount * 0.018);
      const freq = 2.0 + layerT * 1.3;

      p.fill(baseColor[0], baseColor[1], baseColor[2], alpha);
      p.beginShape();

      if (isLeft) {
        p.vertex(0, 0);
      } else {
        p.vertex(w, 0);
      }

      for (let i = 0; i <= points; i++) {
        const y = (i / points) * h;
        // reuse base noise and modulate slightly per-layer using a cheap sin term
        const baseN = noiseRow[i];
        const layerOffset = Math.sin(l * 0.37 + i * 0.02) * 0.08;
        const n = baseN + layerOffset;
        const wave =
          Math.sin((i / points) * Math.PI * freq + speed + l * 0.55) * amp +
          (n - 0.5) * amp * 0.9;

        const x = baseX + direction * (thickness + wave);
        p.vertex(x, y);
      }

      if (isLeft) {
        p.vertex(0, h);
      } else {
        p.vertex(w, h);
      }

      p.endShape(p.CLOSE);
    }
  }

  function drawWaveUnderlay(side, amount, baseColor) {
    if (side !== "left") {
      return;
    }

    const w = p.width;
    const h = p.height;
    const spread = p.lerp(w * 0.30, w * 0.50, amount);
    const alpha = p.constrain(0.14 + amount * 0.40, 0.0, 0.55);

    p.drawingContext.save();

    const gradient = p.drawingContext.createLinearGradient(0, 0, spread, 0);
    gradient.addColorStop(0, `rgba(${baseColor[0]}, ${baseColor[1]}, ${baseColor[2]}, ${alpha})`);
    gradient.addColorStop(0.32, `rgba(${baseColor[0]}, ${baseColor[1]}, ${baseColor[2]}, ${alpha * 0.28})`);
    gradient.addColorStop(0.58, `rgba(${baseColor[0]}, ${baseColor[1]}, ${baseColor[2]}, ${alpha * 0.10})`);
    gradient.addColorStop(1, "rgba(18, 18, 18, 0)");

    p.drawingContext.fillStyle = gradient;
    p.drawingContext.fillRect(0, 0, spread, h);
    p.drawingContext.restore();
  }

  function drawCenterVignette(w, h) {
    p.drawingContext.save();

    const gradient = p.drawingContext.createRadialGradient(
      w / 2,
      h / 2,
      w * 0.12,
      w / 2,
      h / 2,
      w * 0.58
    );

    gradient.addColorStop(0, "rgba(18,18,18,0.05)");
    gradient.addColorStop(0.55, "rgba(18,18,18,0.15)");
    gradient.addColorStop(1, "rgba(18,18,18,0.65)");

    p.drawingContext.fillStyle = gradient;
    p.drawingContext.fillRect(0, 0, w, h);

    p.drawingContext.restore();
  }

  p.windowResized = function () {
    p.resizeCanvas(p.windowWidth, p.windowHeight);
  };
};

new p5(voiceSketch);
