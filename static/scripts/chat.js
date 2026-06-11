// -------------------------------------------------
// chat.js — Functions to display messages
// -------------------------------------------------

console.log("chat.js loading...");

// Global dialogue queue state
var dialogueQueue = [];
var isProcessingDialogue = false;
var pendingMetrics = null;
var queueContainer = null;
var queueMetricsContainer = null;
var dialogueCancelled = false;
var dialogueSessionId = 0;
var currentTypewriterTimer = null;
var renderedDialogueTurnCount = 0;

function scrollDialogueToBottom(container) {
  if (!container) return;
  requestAnimationFrame(function () {
    container.scrollTop = container.scrollHeight;
  });
}

function clearQueuedDialogueState() {
  dialogueQueue = [];
  pendingMetrics = null;
  isProcessingDialogue = false;
  queueContainer = null;
  queueMetricsContainer = null;
  if (currentTypewriterTimer) {
    clearInterval(currentTypewriterTimer);
    currentTypewriterTimer = null;
  }
}

window.resetDialogueProcessing = function() {
  dialogueCancelled = false;
  dialogueSessionId += 1;
  renderedDialogueTurnCount = 0;
  clearQueuedDialogueState();
};

window.stopDialogueProcessing = function() {
  dialogueCancelled = true;
  dialogueSessionId += 1;
  clearQueuedDialogueState();
};

function enqueueDialogueTurn(turn, container, metricsContainer) {
  if (dialogueCancelled) {
    return;
  }

  queueContainer = container;
  queueMetricsContainer = metricsContainer;
  dialogueQueue.push(turn);
  processNextQueuedTurn();
}

function setDialogueMetrics(metricsObj) {
  if (dialogueCancelled) {
    return;
  }

  console.log("Metrics received");
  pendingMetrics = metricsObj;

  if (!isProcessingDialogue && dialogueQueue.length === 0) {
    console.log("Queue drained -> render metrics");
    if (queueMetricsContainer) {
      renderMetrics(pendingMetrics, queueMetricsContainer);
    }
    pendingMetrics = null;
    if (typeof showDissolution === "function") {
      showDissolution();
    }
  }
}

// Process queued turns sequentially: show text -> play TTS -> next
function processNextQueuedTurn() {
  if (dialogueCancelled) {
    return;
  }

  if (isProcessingDialogue) {
    return;
  }

  if (dialogueQueue.length === 0) {
    if (pendingMetrics) {
      console.log("Queue drained -> render metrics");
      if (queueMetricsContainer) {
        renderMetrics(pendingMetrics, queueMetricsContainer);
      }
      pendingMetrics = null;
      if (typeof showDissolution === "function") {
        showDissolution();
      }
    }
    return;
  }

  var turn = dialogueQueue.shift();
  isProcessingDialogue = true;
  var sessionId = dialogueSessionId;

  if (window.hideFirstMessageLoader) {
    window.hideFirstMessageLoader();
  }

  console.log("Rendering queued turn", turn.speaker);

  if (!queueContainer) {
    console.warn("Queue container missing, skipping turn render");
    isProcessingDialogue = false;
    processNextQueuedTurn();
    return;
  }
  
  // 1. Create and show the text message
  var div = document.createElement("div");
  var speaker = (turn.speaker || "").toLowerCase();
  var speakerClass;
  renderedDialogueTurnCount += 1;

  if (speaker.indexOf("agente 1") !== -1 || speaker.indexOf("martina") !== -1) {
    speakerClass = "msg-martina";
  } else if (speaker.indexOf("agente 2") !== -1 || speaker.indexOf("giuseppe") !== -1) {
    speakerClass = "msg-giuseppe";
  } else if (typeof turn.exchange === "number") {
    speakerClass = turn.exchange % 2 === 1 ? "msg-giuseppe" : "msg-martina";
  } else {
    // Fallback robusto: alterna lato sinistro/destra in base ai messaggi gia renderizzati,
    // non alla lunghezza della coda, cosi ogni nuova bolla appare come in una chat reale.
    speakerClass = renderedDialogueTurnCount % 2 === 1 ? "msg-giuseppe" : "msg-martina";
  }

  if (window.setActiveSpeaker) {
    window.setActiveSpeaker(speakerClass);
  }
  if (window.pulseSpeakerVoice) {
    window.pulseSpeakerVoice(speakerClass, 0.6);
  }

  div.className = "msg " + speakerClass;
  if ((turn.text || "").length > 180) {
    div.classList.add("is-long");
  }
  div.innerHTML = "<span class=\"msg-content\"></span>";
  queueContainer.appendChild(div);
  scrollDialogueToBottom(queueContainer);

  var contentSpan = div.querySelector('.msg-content');

  console.log("✓ Text container created for " + turn.speaker);

  // 2. Typewriter effect + progressive TTS
  runTypewriter(turn.text, contentSpan, 12, sessionId, speakerClass, function() {
    if (dialogueCancelled || sessionId !== dialogueSessionId) {
      return;
    }

    console.log("✓ Turn complete (typing) for " + turn.speaker);
    // After text is displayed, try to play TTS via speakTurn (backend provider or SpeechSynthesis)
    if (typeof speakTurn === 'function') {
      try {
        speakTurn(turn.speaker, turn.text).then(function() {
          if (dialogueCancelled || sessionId !== dialogueSessionId) {
            return;
          }

          setTimeout(function() {
            if (dialogueCancelled || sessionId !== dialogueSessionId) {
              return;
            }

            isProcessingDialogue = false;
            processNextQueuedTurn();
          }, 200);
        }).catch(function() {
          if (dialogueCancelled || sessionId !== dialogueSessionId) {
            return;
          }

          setTimeout(function() {
            if (dialogueCancelled || sessionId !== dialogueSessionId) {
              return;
            }

            isProcessingDialogue = false;
            processNextQueuedTurn();
          }, 200);
        });
      } catch (e) {
        console.warn('speakTurn call failed', e);
        setTimeout(function() {
          if (dialogueCancelled || sessionId !== dialogueSessionId) {
            return;
          }

          isProcessingDialogue = false;
          processNextQueuedTurn();
        }, 200);
      }
    } else {
      // No TTS available, just continue
      setTimeout(function() {
        if (dialogueCancelled || sessionId !== dialogueSessionId) {
          return;
        }
        if (window.clearActiveSpeaker) {
          window.clearActiveSpeaker();
        }        if (window.clearActiveSpeaker) {
          window.clearActiveSpeaker();
        }
        isProcessingDialogue = false;
        processNextQueuedTurn();
      }, 200);
    }
  });
}

// Queue a turn for TTS and execute callback when finished
// runTypewriter: simple typewriter that reveals text in the target span
function runTypewriter(fullText, contentSpan, intervalMs, sessionId, speaker, onComplete) {
  if (!fullText || fullText.trim().length === 0) {
    contentSpan.textContent = '';
    if (onComplete) onComplete();
    return;
  }

  var idx = 0;
  contentSpan.textContent = '';
  if (currentTypewriterTimer) {
    clearInterval(currentTypewriterTimer);
  }

  currentTypewriterTimer = setInterval(function() {
    if (dialogueCancelled || sessionId !== dialogueSessionId) {
      clearInterval(currentTypewriterTimer);
      currentTypewriterTimer = null;
      return;
    }

    contentSpan.textContent += fullText.charAt(idx);
    idx++;
    if (window.pulseSpeakerVoice && idx % 12 === 0) {
      // use the resolved speaker identity; smaller, less frequent pulses
      window.pulseSpeakerVoice(speaker, 0.35);
    }

    if (idx % 4 === 0) {
      scrollDialogueToBottom(contentSpan.parentElement.parentElement);
    }
    if (idx >= fullText.length) {
      clearInterval(currentTypewriterTimer);
      currentTypewriterTimer = null;
      scrollDialogueToBottom(contentSpan.parentElement.parentElement);
      if (onComplete) onComplete();
    }
  }, intervalMs || 20);
}

// Typewriter effect that streams TTS progressively as text appears
/* Streaming TTS and related helpers removed. Using a simple typewriter instead. */

// Render metrics in a structured way
function renderMetrics(metrics, container) {
  var div = document.createElement("div");
  div.className = "msg msg-assistant";
  div.style.marginTop = "1rem";
  div.style.borderTop = "1px solid #ccc";
  div.style.paddingTop = "1rem";
  div.innerHTML = `
    <strong>Resource Consumption</strong><br>
    Characters: ${metrics.chars}<br>
    Tokens: ${metrics.tokens}<br>
    Energy: ${metrics.energy.toFixed(6)} kWh
  `;
  container.appendChild(div);
  scrollDialogueToBottom(container);
}
