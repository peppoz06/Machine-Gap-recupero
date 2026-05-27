// -------------------------------------------------
// chat.js — Functions to display messages
// -------------------------------------------------

console.log("chat.js loading...");

// Global dialogue queue state
var dialogueQueue = [];
var currentDialogueIndex = 0;
var isProcessingDialogue = false;

// Process dialogue queue sequentially: show text → play TTS → wait for finish → next
function processDialogueQueue(turns, metricsObj, container, metricsContainer) {
  console.log("🟢 processDialogueQueue started with " + turns.length + " turns");
  
  if (turns.length === 0) {
    console.log("Queue empty - rendering metrics");
    renderMetrics(metricsObj, metricsContainer);
    return;
  }
  
  isProcessingDialogue = true;
  dialogueQueue = turns;
  currentDialogueIndex = 0;
  
  // Process first turn
  processNextTurn(container, metricsContainer, metricsObj);
}

// Process next turn in the dialogue queue
function processNextTurn(container, metricsContainer, metricsObj) {
  console.log("🟡 processNextTurn: index=" + currentDialogueIndex + ", total=" + dialogueQueue.length);
  
  if (currentDialogueIndex >= dialogueQueue.length) {
    console.log("✓ All turns processed");
    isProcessingDialogue = false;
    renderMetrics(metricsObj, metricsContainer);
    return;
  }
  
  var turn = dialogueQueue[currentDialogueIndex];
  currentDialogueIndex++;
  
  console.log("📍 Rendering turn " + currentDialogueIndex + ": " + turn.speaker);
  
  // 1. Create and show the text message
  var div = document.createElement("div");
  div.className = "msg msg-assistant";
  // Create message container with a content span we will reveal progressively
  div.innerHTML = "<strong>" + turn.speaker + ":</strong> <span class=\"msg-content\"></span>";
  div.style.opacity = "1";  // Always visible
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;

  var contentSpan = div.querySelector('.msg-content');

  console.log("✓ Text container created for " + turn.speaker);

  // 2. Typewriter effect + progressive TTS
  runTypewriter(turn.text, contentSpan, 12, function() {
    console.log("✓ Turn complete (typing) for " + turn.speaker);
    // After text is displayed, try to play TTS via speakTurn (backend provider or SpeechSynthesis)
    if (typeof speakTurn === 'function') {
      try {
        speakTurn(turn.speaker, turn.text).then(function() {
          // proceed to next turn after a short delay
          setTimeout(function() { processNextTurn(container, metricsContainer, metricsObj); }, 200);
        }).catch(function() {
          setTimeout(function() { processNextTurn(container, metricsContainer, metricsObj); }, 200);
        });
      } catch (e) {
        console.warn('speakTurn call failed', e);
        setTimeout(function() { processNextTurn(container, metricsContainer, metricsObj); }, 200);
      }
    } else {
      // No TTS available, just continue
      setTimeout(function() { processNextTurn(container, metricsContainer, metricsObj); }, 200);
    }
  });
}

// Queue a turn for TTS and execute callback when finished
// runTypewriter: simple typewriter that reveals text in the target span
function runTypewriter(fullText, contentSpan, intervalMs, onComplete) {
  if (!fullText || fullText.trim().length === 0) {
    contentSpan.textContent = '';
    if (onComplete) onComplete();
    return;
  }

  var idx = 0;
  contentSpan.textContent = '';
  var timer = setInterval(function() {
    contentSpan.textContent += fullText.charAt(idx);
    idx++;
    contentSpan.parentElement.parentElement.scrollTop = contentSpan.parentElement.parentElement.scrollHeight;
    if (idx >= fullText.length) {
      clearInterval(timer);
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
  container.scrollTop = container.scrollHeight;
}
